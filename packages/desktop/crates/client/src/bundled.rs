//! Bundled Vibest CLI discovery, version comparison, installation classification, and local install/update lifecycle.
//!
//! A published `Vibest.app` carries `Contents/Resources/vibest/` with `install.sh`, `SHA256SUMS`, the platform CLI
//! archive (`vibest-darwin-arm64.tar.gz`), and `version`. First start runs `install.sh --from` and `vibest server start`
//! with no network. Update does the same over a Vibest that came from `install.sh`, with a `vibest server stop` in
//! between (running agents stay in herdr-core). Any other one is updated by `vibest upgrade`, which knows how npm, pnpm
//! and bun do it: [`update_steps`].

use std::cmp::Ordering;
use std::ffi::OsString;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering as AtomicOrdering};

/// Where the bundled CLI release lives inside the app bundle.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BundledVibest {
    pub dir: PathBuf,
    pub version: String,
}

impl BundledVibest {
    /// Looks for `Contents/Resources/vibest/` beside the running executable.
    pub fn discover() -> Option<Self> {
        let archive = archive_name()?;
        let exe = std::env::current_exe().ok()?;
        let dir = exe.parent()?.parent()?.join("Resources").join("vibest");
        Self::from_dir(&dir, archive, vibest_api::APP_VERSION)
    }

    /// Reads a bundled CLI directory if it holds `install.sh`, `SHA256SUMS`, and `archive`.
    pub fn from_dir(dir: &Path, archive: &str, fallback_version: &str) -> Option<Self> {
        if !dir.join("install.sh").is_file() || !dir.join("SHA256SUMS").is_file() || !dir.join(archive).is_file() {
            return None;
        }
        let version = std::fs::read_to_string(dir.join("version"))
            .ok()
            .map(|text| text.trim().to_string())
            .filter(|text| !text.is_empty())
            .unwrap_or_else(|| fallback_version.to_string());
        Some(Self {
            dir: dir.to_path_buf(),
            version,
        })
    }
}

/// The CLI archive name expected by `install.sh` on this host.
pub fn archive_name() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Some("vibest-darwin-arm64.tar.gz"),
        ("macos", "x86_64") => Some("vibest-darwin-x64.tar.gz"),
        ("linux", "x86_64") => Some("vibest-linux-x64.tar.gz"),
        ("linux", "aarch64") => Some("vibest-linux-arm64.tar.gz"),
        _ => None,
    }
}

/// How the Vibest CLI on this Mac was installed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InstallKind {
    /// Installed via `install.sh` under `~/.local/share/vibest/versions/<version>/bin/vibest`.
    InstallSh,
    /// Installed via npm, pnpm, bun, or a development checkout: the app never installs a second copy beside it.
    Other,
}

/// Looks up `vibest` through the person's login shell. Uses `/bin/sh -c '...'` with single quotes and no escapes so
/// zsh, bash, sh and fish all pass the argument verbatim while exporting their configured `PATH` (including
/// `fish_add_path`). Prints `vibest-bin[<path>]` on stderr (empty brackets when absent) so a shell error or early exit
/// stays distinct from `vibest` not being installed.
pub const FIND_VIBEST_CMD: &str = r#"/bin/sh -c 'printf "vibest-bin[%s]" "$(command -v vibest 2>/dev/null)" >&2'"#;

/// What was found about Vibest installed on this Mac.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalVibest {
    pub binary: PathBuf,
    pub kind: InstallKind,
    pub version: Option<String>,
}

/// Result of probing whether Vibest is already installed on this Mac. Keeps "could not look" (`Unknown`) apart from
/// "surely not there" (`Missing`), so a failing or unsupported shell never causes a second copy to be installed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Probe {
    Installed(LocalVibest),
    Missing,
    Unknown,
}

/// Result of looking up the `vibest` binary via the login shell and `$HOME/.local/bin/vibest`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FindBinary {
    Found(PathBuf),
    Missing,
    Unknown,
}

/// One command of an update.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Step {
    /// A program and its arguments.
    Program(Vec<OsString>),
    /// A line for the person's login shell, whose `PATH` has `vibest`, node and the package managers.
    Shell(String),
}

/// Host operations for checking, installing, and updating Vibest on this Mac. Injected in tests so unit tests never
/// touch the host filesystem or spawn processes.
pub trait VibestHost: Send + Sync {
    /// The version of Vibest carried inside the app bundle, if any.
    fn bundled_version(&self) -> Option<&str>;
    /// Whether Vibest is installed on this Mac, how it was installed, and its version.
    fn probe_installed(&self) -> Probe;
    /// Installs the bundled CLI via `install.sh --from` and starts `vibestd`.
    fn install_and_start(&self) -> Result<(), String>;
    /// Brings Vibest to the version of the app the way it was installed, never to an older one, and restarts `vibestd`
    /// without interrupting running agents. An error is one short sentence.
    fn update_and_restart(&self) -> Result<(), String>;
}

/// Real host implementation used by the live desktop client.
pub struct SystemHost {
    bundled: Option<BundledVibest>,
    /// Runs a line in the person's login shell and answers all that it wrote as errors.
    shell: fn(&str) -> Result<String, String>,
}

impl SystemHost {
    pub fn new(bundled: Option<BundledVibest>, shell: fn(&str) -> Result<String, String>) -> Self {
        Self { bundled, shell }
    }

    fn local_bin(&self) -> Result<PathBuf, String> {
        let home = std::env::var("HOME").map_err(|_| "HOME is not set.".to_string())?;
        Ok(PathBuf::from(home).join(".local").join("bin").join("vibest"))
    }

    fn find_binary(&self) -> FindBinary {
        let local = self.local_bin().ok();
        parse_find_binary((self.shell)(FIND_VIBEST_CMD), local.as_deref())
    }

    fn run(&self, steps: &[Step]) -> Result<(), String> {
        let home = std::env::var("HOME").unwrap_or_default();
        let path = path_with_local_bin(&std::env::var("PATH").unwrap_or_default(), &home);
        steps.iter().try_for_each(|step| match step {
            Step::Program(argv) => run_logged(Command::new(&argv[0]).args(&argv[1..]).env("PATH", &path)),
            Step::Shell(line) => (self.shell)(line).map(drop),
        })
    }
}

impl VibestHost for SystemHost {
    fn bundled_version(&self) -> Option<&str> {
        self.bundled.as_ref().map(|bundled| bundled.version.as_str())
    }

    fn probe_installed(&self) -> Probe {
        match self.find_binary() {
            FindBinary::Found(binary) => Probe::Installed(LocalVibest {
                kind: install_kind_of_path(&binary),
                version: probe_binary_version(&binary),
                binary,
            }),
            FindBinary::Missing => Probe::Missing,
            FindBinary::Unknown => Probe::Unknown,
        }
    }

    fn install_and_start(&self) -> Result<(), String> {
        let bundled = self
            .bundled
            .as_ref()
            .ok_or_else(|| "This app does not carry a bundled Vibest.".to_string())?;
        self.run(&[install_step(&bundled.dir), server_step(&self.local_bin()?, "start")])
    }

    fn update_and_restart(&self) -> Result<(), String> {
        let steps = update_steps(self.bundled.as_ref(), &self.probe_installed(), &self.local_bin()?);
        self.run(&steps).map_err(|said| short_reason(&said))
    }
}

fn install_step(bundle: &Path) -> Step {
    let script = bundle.join("install.sh");
    Step::Program(vec!["/bin/sh".into(), script.into(), "--from".into(), bundle.into()])
}

fn server_step(vibest: &Path, verb: &str) -> Step {
    Step::Program(vec![vibest.into(), "server".into(), verb.into()])
}

/// What Update runs, one after the other. A Vibest of `install.sh` gets the one in the bundle, unless it is as new
/// already and only `vibestd` is behind. Every other one, and that of an app without a bundle, is updated by
/// `vibest upgrade`: it finds the installer that owns it, installs nothing older, and with no terminal to ask on leaves
/// the agents as they are. It does not start a `vibestd` that was stopped.
pub fn update_steps(bundled: Option<&BundledVibest>, installed: &Probe, local_bin: &Path) -> Vec<Step> {
    if let Some(bundled) = bundled
        && let Probe::Installed(LocalVibest {
            binary,
            kind: InstallKind::InstallSh,
            version: Some(version),
        }) = installed
    {
        return match is_older(version, &bundled.version) {
            true => vec![
                install_step(&bundled.dir),
                server_step(local_bin, "stop"),
                server_step(local_bin, "start"),
            ],
            false => vec![server_step(binary, "stop"), server_step(binary, "start")],
        };
    }
    let version = bundled.map_or(vibest_api::APP_VERSION, |bundled| &bundled.version);
    vec![
        Step::Shell(format!("vibest upgrade --to {version}")),
        Step::Shell("vibest server start".into()),
    ]
}

/// Why a command failed, in one short sentence out of all that it wrote. `vibest upgrade` puts what npm, pnpm or bun
/// wrote on lines of its own, of which npm's first ones are only codes and paths.
pub fn short_reason(said: &str) -> String {
    let lines: Vec<&str> = said.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    let tagged = lines.iter().position(|line| line.starts_with("UpgradeFailed: "));
    let (first, rest) = match tagged {
        Some(at) => (lines[at], &lines[at + 1..]),
        None => (lines.last().copied().unwrap_or_default(), &lines[lines.len()..]),
    };
    let of_installer = rest
        .iter()
        .take_while(|line| !line.starts_with("(exit "))
        .find_map(|line| {
            let npm = line.strip_prefix("npm error ").or(line.strip_prefix("npm ERR! "));
            let says_why = match npm {
                Some(words) => !["code ", "syscall ", "errno ", "path ", "dest "]
                    .iter()
                    .any(|detail| words.starts_with(detail)),
                None => line.contains("ERR_") || line.to_lowercase().contains("error"),
            };
            says_why.then_some(npm.unwrap_or(line))
        });
    let line = of_installer.unwrap_or(first);
    let words = line.split_once(": ").filter(|(tag, _)| !tag.contains(' '));
    let words = words.map_or(line, |(_, words)| words);
    let sentence = words.split(". ").next().unwrap_or_default();
    sentence.trim_end_matches(['.', ':']).to_string()
}

/// Parses the output of [`FIND_VIBEST_CMD`] and checks the `$HOME/.local/bin/vibest` fallback.
/// Returns [`FindBinary::Missing`] only when the shell ran the probe cleanly (printing the `vibest-bin[]` marker) and
/// the fallback binary is also absent.
pub fn parse_find_binary(shell_result: Result<String, String>, local_bin: Option<&Path>) -> FindBinary {
    let fallback = || local_bin.filter(|p| p.is_file()).map(Path::to_path_buf);
    match shell_result {
        Ok(said) => match extract_marker(&said, "vibest-bin[", ']') {
            Some(path) if !path.is_empty() => FindBinary::Found(PathBuf::from(path)),
            Some(_) => fallback().map_or(FindBinary::Missing, FindBinary::Found),
            None => fallback().map_or(FindBinary::Unknown, FindBinary::Found),
        },
        Err(_) => fallback().map_or(FindBinary::Unknown, FindBinary::Found),
    }
}

/// Ensures `$HOME/.local/bin` is on `PATH` without duplicating an existing entry.
pub fn path_with_local_bin(path: &str, home: &str) -> String {
    if home.is_empty() {
        return path.to_string();
    }
    let local_bin = PathBuf::from(home).join(".local").join("bin");
    let mut dirs: Vec<PathBuf> = std::env::split_paths(path)
        .filter(|d| !d.as_os_str().is_empty())
        .collect();
    if !dirs.iter().any(|dir| dir == &local_bin) {
        dirs.push(local_bin);
    }
    std::env::join_paths(dirs)
        .ok()
        .and_then(|joined| joined.into_string().ok())
        .unwrap_or_else(|| format!("{path}:{home}/.local/bin"))
}

/// Classifies a `vibest` binary path (following symlinks when present on disk), matching `go/update/method.go`.
pub fn install_kind_of_path(path: &Path) -> InstallKind {
    let raw = path.to_string_lossy();
    let canonical = std::fs::canonicalize(path).ok();
    let resolved = canonical.as_deref().map(|p| p.to_string_lossy());
    if is_npm_package_path(&raw) || resolved.as_deref().is_some_and(is_npm_package_path) {
        return InstallKind::Other;
    }
    if is_curl_version_path(&raw) || resolved.as_deref().is_some_and(is_curl_version_path) {
        return InstallKind::InstallSh;
    }
    InstallKind::Other
}

fn is_npm_package_path(path: &str) -> bool {
    if path.contains("/.pnpm/@vibest+cli") {
        return true;
    }
    const MARKER: &str = "/node_modules/@vibest/cli";
    let Some(pos) = path.find(MARKER) else {
        return false;
    };
    let rest = &path[pos + MARKER.len()..];
    rest.is_empty() || rest.starts_with('-') || rest.starts_with('/')
}

fn is_curl_version_path(path: &str) -> bool {
    let Some(without_bin) = path.strip_suffix("/bin/vibest") else {
        return false;
    };
    let Some((share, version)) = without_bin.rsplit_once("/versions/") else {
        return false;
    };
    !share.is_empty() && !version.is_empty() && !version.contains('/')
}

/// Extracts `vibest v<version>` printed by `vibest --version`.
pub fn parse_version_output(stdout: &str) -> Option<String> {
    let first = stdout.lines().next()?.trim();
    let version = first.strip_prefix("vibest v")?;
    parse_semver(version)?;
    Some(version.to_string())
}

/// Whether `installed` is strictly older than `target` in semver order. Returns `false` if either is not a valid
/// semver (for example `"test"` in fixtures).
pub fn is_older(installed: &str, target: &str) -> bool {
    match (parse_semver(installed), parse_semver(target)) {
        (Some(left), Some(right)) => left.cmp(&right) == Ordering::Less,
        _ => false,
    }
}

#[derive(Debug, PartialEq, Eq)]
struct Semver<'a> {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Option<&'a str>,
}

impl Ord for Semver<'_> {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (self.prerelease, other.prerelease) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(left), Some(right)) => compare_prerelease(left, right),
            })
    }
}

impl PartialOrd for Semver<'_> {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn parse_semver(input: &str) -> Option<Semver<'_>> {
    let without_build = input.split('+').next()?;
    let (core, prerelease) = match without_build.split_once('-') {
        Some((core, pre)) if !pre.is_empty() => (core, Some(pre)),
        Some(_) => return None,
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parse_numeric_part(parts.next()?)?;
    let minor = parse_numeric_part(parts.next()?)?;
    let patch = parse_numeric_part(parts.next()?)?;
    if parts.next().is_some() {
        return None;
    }
    if let Some(pre) = prerelease
        && pre.split('.').any(str::is_empty)
    {
        return None;
    }
    Some(Semver {
        major,
        minor,
        patch,
        prerelease,
    })
}

fn parse_numeric_part(part: &str) -> Option<u64> {
    if part.is_empty() || (part.len() > 1 && part.starts_with('0')) || !part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    part.parse().ok()
}

fn compare_prerelease(left: &str, right: &str) -> Ordering {
    let mut a = left.split('.');
    let mut b = right.split('.');
    loop {
        match (a.next(), b.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(la), Some(rb)) => {
                let ord = match (parse_prerelease_num(la), parse_prerelease_num(rb)) {
                    (Some(x), Some(y)) => x.cmp(&y),
                    (Some(_), None) => Ordering::Less,
                    (None, Some(_)) => Ordering::Greater,
                    (None, None) => la.cmp(rb),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

fn parse_prerelease_num(part: &str) -> Option<u64> {
    if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    part.parse().ok()
}

fn extract_marker<'a>(text: &'a str, prefix: &str, suffix: char) -> Option<&'a str> {
    let (_, rest) = text.rsplit_once(prefix)?;
    let (value, _) = rest.split_once(suffix)?;
    Some(value)
}

fn probe_binary_version(binary: &Path) -> Option<String> {
    let output = Command::new(binary)
        .arg("--version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    parse_version_output(&String::from_utf8_lossy(&output.stdout))
}

/// Runs a command with stdout/stderr directed to a temporary log file rather than a pipe so background daemons
/// (`vibest server start`) cannot keep the caller waiting on an inherited pipe descriptor.
fn run_logged(command: &mut Command) -> Result<(), String> {
    static RUNS: AtomicU32 = AtomicU32::new(0);
    let n = RUNS.fetch_add(1, AtomicOrdering::Relaxed);
    let log_path = std::env::temp_dir().join(format!("vibest-desktop-bundle-{}-{n}.log", std::process::id()));
    let log = File::create(&log_path).map_err(|error| error.to_string())?;
    let err_log = log.try_clone().map_err(|error| error.to_string())?;
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(err_log))
        .status();
    let wrote = std::fs::read_to_string(&log_path).unwrap_or_default();
    std::fs::remove_file(&log_path).ok();
    let status = status.map_err(|error| error.to_string())?;
    if status.success() {
        return Ok(());
    }
    let lines: Vec<&str> = wrote.lines().filter(|line| !line.trim().is_empty()).collect();
    if lines.is_empty() {
        return Err(format!("exited with {status}"));
    }
    Err(lines[lines.len().saturating_sub(3)..].join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const INSTALL_SH: &str = "/Users/alice/.local/share/vibest/versions/0.0.9/bin/vibest";
    const NPM: &str = "/opt/homebrew/lib/node_modules/@vibest/cli/bin/vibest";
    const PNPM: &str = "/Users/alice/Library/pnpm/global/5/.pnpm/@vibest+cli@0.0.9/node_modules/@vibest/cli/bin/vibest";
    const BUN: &str = "/Users/alice/.bun/install/global/node_modules/@vibest/cli/bin/vibest";

    #[test]
    fn compares_semver_versions_including_betas() {
        assert!(is_older("0.0.9", "0.0.10"));
        assert!(is_older("0.0.10-beta.2", "0.0.10-beta.10"));
        assert!(is_older("0.0.10-beta.10", "0.0.10"));
        assert!(!is_older("0.0.10", "0.0.10"));
        assert!(!is_older("0.0.11", "0.0.10"));
        assert!(!is_older("0.0.10", "0.0.10-beta.10"));
        assert!(!is_older("test", "0.0.10"));
        assert!(!is_older("", "0.0.10"));
    }

    #[test]
    fn parses_vibest_version_line() {
        assert_eq!(parse_version_output("vibest v0.0.10\n"), Some("0.0.10".into()));
        assert_eq!(
            parse_version_output("vibest v0.0.10-beta.2\n"),
            Some("0.0.10-beta.2".into())
        );
        assert_eq!(parse_version_output("vibest test"), None);
    }

    #[test]
    fn distinguishes_install_sh_from_package_managers_and_dev_checkouts() {
        let kind = |path: &str| install_kind_of_path(Path::new(path));
        assert_eq!(kind(INSTALL_SH), InstallKind::InstallSh);
        for other in [NPM, PNPM, BUN, "/work/vibest/packages/cli/dist/bin/vibest"] {
            assert_eq!(kind(other), InstallKind::Other, "{other}");
        }
    }

    #[test]
    fn discovers_bundle_only_when_all_three_files_exist() {
        let dir = std::env::temp_dir().join(format!("vibest-bundled-test-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("install.sh"), "#!/bin/sh\n").unwrap();
        std::fs::write(dir.join("vibest-darwin-arm64.tar.gz"), b"tar").unwrap();
        assert_eq!(
            BundledVibest::from_dir(&dir, "vibest-darwin-arm64.tar.gz", "0.0.10"),
            None
        );

        std::fs::write(dir.join("SHA256SUMS"), "abc  vibest-darwin-arm64.tar.gz\n").unwrap();
        assert_eq!(
            BundledVibest::from_dir(&dir, "vibest-darwin-arm64.tar.gz", "0.0.10"),
            Some(BundledVibest {
                dir: dir.clone(),
                version: "0.0.10".into(),
            })
        );

        std::fs::write(dir.join("version"), "0.0.11\n").unwrap();
        assert_eq!(
            BundledVibest::from_dir(&dir, "vibest-darwin-arm64.tar.gz", "0.0.10")
                .unwrap()
                .version,
            "0.0.11"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn appends_local_bin_to_path_once() {
        assert_eq!(
            path_with_local_bin("/usr/bin:/bin", "/Users/alice"),
            "/usr/bin:/bin:/Users/alice/.local/bin"
        );
        assert_eq!(
            path_with_local_bin("/Users/alice/.local/bin:/usr/bin", "/Users/alice"),
            "/Users/alice/.local/bin:/usr/bin"
        );
    }

    fn installed(path: &str, version: &str) -> Probe {
        Probe::Installed(LocalVibest {
            binary: path.into(),
            kind: install_kind_of_path(Path::new(path)),
            version: parse_semver(version).map(|_| version.into()),
        })
    }

    /// What Update runs, a program as one line.
    fn runs(bundled: Option<&str>, installed: &Probe) -> Vec<String> {
        let bundled = bundled.map(|version| BundledVibest {
            dir: "/app/vibest".into(),
            version: version.into(),
        });
        let steps = update_steps(bundled.as_ref(), installed, Path::new("/home/.local/bin/vibest"));
        let lines = steps.into_iter().map(|step| match step {
            Step::Program(argv) => argv.join(" ".as_ref()).into_string().unwrap(),
            Step::Shell(line) => format!("$SHELL: {line}"),
        });
        lines.collect()
    }

    #[test]
    fn update_puts_the_bundle_over_an_older_vibest_of_install_sh() {
        assert_eq!(
            runs(Some("0.0.10"), &installed(INSTALL_SH, "0.0.9")),
            [
                "/bin/sh /app/vibest/install.sh --from /app/vibest",
                "/home/.local/bin/vibest server stop",
                "/home/.local/bin/vibest server start",
            ]
        );
    }

    #[test]
    fn update_only_restarts_when_the_installed_vibest_is_as_new_as_the_app() {
        for version in ["0.0.10", "0.0.11"] {
            let restart = ["stop", "start"].map(|verb| format!("{INSTALL_SH} server {verb}"));
            assert_eq!(runs(Some("0.0.10"), &installed(INSTALL_SH, version)), restart);
        }
    }

    #[test]
    fn update_leaves_other_installs_and_an_app_without_a_bundle_to_vibest_upgrade() {
        let upgrade = |version: &str| {
            [
                format!("$SHELL: vibest upgrade --to {version}"),
                "$SHELL: vibest server start".into(),
            ]
        };
        for path in [NPM, PNPM, BUN] {
            assert_eq!(
                runs(Some("0.0.10"), &installed(path, "0.0.9")),
                upgrade("0.0.10"),
                "{path}"
            );
        }
        assert_eq!(
            runs(None, &installed(INSTALL_SH, "0.0.1")),
            upgrade(vibest_api::APP_VERSION)
        );
        assert_eq!(runs(Some("0.0.10"), &Probe::Unknown), upgrade("0.0.10"));
    }

    #[test]
    fn a_failure_is_told_in_one_sentence() {
        let upgrade = |wrote: &str| {
            format!(
                "zsh: a word of a startup file\nUpgradeFailed: The command npm install -g @vibest/cli@0.0.12 failed:\n{wrote}\n(exit 1)\n. The vibest at {NPM} reports 0.0.11, and vibestd was not stopped. Once that is fixed, run vibest upgrade again\n"
            )
        };
        let npm = "npm error code EACCES\nnpm error syscall mkdir\nnpm error path /usr/local/lib\nnpm error errno -13\nnpm error Error: EACCES: permission denied, mkdir '/usr/local/lib'\nnpm error     at async mkdir";
        for (said, reason) in [
            (upgrade(npm), "EACCES: permission denied, mkdir '/usr/local/lib'"),
            (
                upgrade("npm error code ENOTFOUND\nnpm error syscall getaddrinfo\nnpm error errno ENOTFOUND\nnpm error network request to https://registry.npmjs.org/@vibest%2fcli failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org"),
                "network request to https://registry.npmjs.org/@vibest%2fcli failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org",
            ),
            (
                upgrade("bun add v1.3.4\nerror: @vibest/cli@0.0.12 failed to resolve"),
                "@vibest/cli@0.0.12 failed to resolve",
            ),
            (
                "UpgradeFailed: The new vibest 0.0.12 cannot take over: it could not be fetched (404 Not Found). Nothing was installed: vibest 0.0.11 stays".into(),
                "The new vibest 0.0.12 cannot take over: it could not be fetched (404 Not Found)",
            ),
            (
                "vibest: could not replace /home/.local/bin/vibest; it is unchanged\n".into(),
                "could not replace /home/.local/bin/vibest; it is unchanged",
            ),
            (String::new(), ""),
        ] {
            assert_eq!(short_reason(&said), reason);
        }
    }

    #[test]
    fn find_binary_keeps_shell_failure_apart_from_missing() {
        let missing_local = Path::new("/nonexistent/vibest-test-local-bin");
        assert_eq!(
            parse_find_binary(Err("fish: syntax error".into()), Some(missing_local)),
            FindBinary::Unknown
        );
        assert_eq!(
            parse_find_binary(Ok("Welcome to fish\n".into()), Some(missing_local)),
            FindBinary::Unknown
        );
        assert_eq!(
            parse_find_binary(Ok("Welcome\nvibest-bin[]".into()), Some(missing_local)),
            FindBinary::Missing
        );
        assert_eq!(
            parse_find_binary(
                Ok("Welcome\nvibest-bin[/opt/homebrew/bin/vibest]".into()),
                Some(missing_local)
            ),
            FindBinary::Found(PathBuf::from("/opt/homebrew/bin/vibest"))
        );
        // The probe command must avoid POSIX-only assignments, `&&`, and backslashes inside single quotes so fish,
        // zsh, bash and sh all run it verbatim.
        assert!(FIND_VIBEST_CMD.starts_with("/bin/sh -c '"));
        assert!(!FIND_VIBEST_CMD.contains("&&"));
        assert!(!FIND_VIBEST_CMD.contains('\\'));
    }
}

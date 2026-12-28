//! Bundled Vibest CLI discovery, version comparison, installation classification, and local install/update lifecycle.
//!
//! A published `Vibest.app` carries `Contents/Resources/vibest/` with `install.sh`, `SHA256SUMS`, the platform CLI
//! archive (`vibest-darwin-arm64.tar.gz`), and `version`. First start runs `install.sh --from` and `vibest server start`
//! with no network; Update runs `install.sh --from`, `vibest server stop` (leaving running agents in herdr-core), and
//! `vibest server start` — only when the existing installation came from `install.sh`.

use std::cmp::Ordering;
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

/// What clicking Update should do for an `install.sh` installation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdatePlan {
    /// Install the bundled version via `install.sh --from`, then stop and start `vibestd`.
    InstallAndRestart,
    /// The installed CLI is already as new as or newer than the bundle: install nothing, only stop and start `vibestd`
    /// with the installed binary so the running service catches up without downgrading.
    RestartOnly,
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
    /// Updates an `install.sh` installation (or restarts with it when already as new as or newer than the bundle)
    /// without interrupting running agents.
    fn update_and_restart(&self) -> Result<(), String>;
}

/// Real host implementation used by the live desktop client.
pub struct SystemHost {
    bundled: Option<BundledVibest>,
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

    fn probe_with_binary(&self) -> (Probe, Option<PathBuf>) {
        match self.find_binary() {
            FindBinary::Found(binary) => {
                let kind = install_kind_of_path(&binary);
                let version = probe_binary_version(&binary);
                (Probe::Installed(LocalVibest { kind, version }), Some(binary))
            }
            FindBinary::Missing => (Probe::Missing, None),
            FindBinary::Unknown => (Probe::Unknown, None),
        }
    }

    fn run_install_sh(&self, bundled: &BundledVibest) -> Result<(), String> {
        let mut command = Command::new("/bin/sh");
        command
            .arg(bundled.dir.join("install.sh"))
            .arg("--from")
            .arg(&bundled.dir);
        run_logged(&mut command)
    }

    fn run_vibest(&self, binary: &Path, args: &[&str]) -> Result<(), String> {
        let home = std::env::var("HOME").unwrap_or_default();
        let path = path_with_local_bin(&std::env::var("PATH").unwrap_or_default(), &home);
        let mut command = Command::new(binary);
        command.args(args).env("PATH", path);
        run_logged(&mut command)
    }
}

impl VibestHost for SystemHost {
    fn bundled_version(&self) -> Option<&str> {
        self.bundled.as_ref().map(|bundled| bundled.version.as_str())
    }

    fn probe_installed(&self) -> Probe {
        self.probe_with_binary().0
    }

    fn install_and_start(&self) -> Result<(), String> {
        let bundled = self
            .bundled
            .as_ref()
            .ok_or_else(|| "This app does not carry a bundled Vibest.".to_string())?;
        self.run_install_sh(bundled)?;
        let bin = self.local_bin()?;
        self.run_vibest(&bin, &["server", "start"])
    }

    fn update_and_restart(&self) -> Result<(), String> {
        let bundled = self
            .bundled
            .as_ref()
            .ok_or_else(|| "This app does not carry a bundled Vibest.".to_string())?;
        let (probe, binary) = self.probe_with_binary();
        match plan_update(&bundled.version, &probe)? {
            UpdatePlan::InstallAndRestart => {
                self.run_install_sh(bundled)?;
                let bin = self.local_bin()?;
                self.run_vibest(&bin, &["server", "stop"])?;
                self.run_vibest(&bin, &["server", "start"])
            }
            UpdatePlan::RestartOnly => {
                let bin = match binary {
                    Some(bin) => bin,
                    None => self.local_bin()?,
                };
                self.run_vibest(&bin, &["server", "stop"])?;
                self.run_vibest(&bin, &["server", "start"])
            }
        }
    }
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

/// Whether the app may offer the one-click Update button when the running `vibestd` is older than the app.
/// Checks both the running service command (when reported) and the installed CLI on disk.
pub fn can_update_vibest(bundled: Option<&str>, running_command: Option<&[String]>, installed: &Probe) -> bool {
    if bundled.is_none() {
        return false;
    }
    if let Some(argv) = running_command
        && !argv.is_empty()
        && install_kind_of_command(argv) != InstallKind::InstallSh
    {
        return false;
    }
    matches!(
        installed,
        Probe::Installed(LocalVibest {
            kind: InstallKind::InstallSh,
            version: Some(_),
        })
    )
}

/// Decides whether Update should install from the bundle or only restart `vibestd` using the already-installed binary.
pub fn plan_update(bundled_version: &str, installed: &Probe) -> Result<UpdatePlan, String> {
    match installed {
        Probe::Installed(LocalVibest {
            kind: InstallKind::InstallSh,
            version: Some(installed_version),
        }) => {
            if is_older(installed_version, bundled_version) {
                Ok(UpdatePlan::InstallAndRestart)
            } else {
                Ok(UpdatePlan::RestartOnly)
            }
        }
        Probe::Installed(LocalVibest {
            kind: InstallKind::InstallSh,
            version: None,
        }) => Err("Could not read the version of the installed Vibest.".into()),
        Probe::Installed(LocalVibest {
            kind: InstallKind::Other,
            ..
        }) => Err("Vibest was not installed by install.sh; run `vibest upgrade` in a terminal.".into()),
        Probe::Missing => Err("Vibest is not installed; restart the app to set it up.".into()),
        Probe::Unknown => Err("Could not check the Vibest installation on this Mac.".into()),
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

/// Classifies a `ServerInfo.command` argv the same way `go/update/method.go` does.
pub fn install_kind_of_command(command: &[String]) -> InstallKind {
    if command.len() != 1 {
        return InstallKind::Other;
    }
    install_kind_of_path(Path::new(&command[0]))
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
        assert_eq!(
            install_kind_of_command(&["/Users/alice/.local/share/vibest/versions/0.0.9/bin/vibest".into()]),
            InstallKind::InstallSh
        );
        assert_eq!(
            install_kind_of_command(&["/opt/homebrew/lib/node_modules/@vibest/cli/bin/vibest".into()]),
            InstallKind::Other
        );
        assert_eq!(
            install_kind_of_command(&[
                "/Users/alice/Library/pnpm/global/5/.pnpm/@vibest+cli@0.0.9/node_modules/@vibest/cli/bin/vibest".into()
            ]),
            InstallKind::Other
        );
        assert_eq!(
            install_kind_of_command(&["/Users/alice/.bun/install/global/node_modules/@vibest/cli/bin/vibest".into()]),
            InstallKind::Other
        );
        assert_eq!(
            install_kind_of_command(&["bun".into(), "/work/vibest/packages/cli/src/index.ts".into()]),
            InstallKind::Other
        );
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

    #[test]
    fn update_restarts_without_installing_when_installed_is_as_new_or_newer_than_bundle() {
        let running_install_sh = vec!["/Users/alice/.local/share/vibest/versions/0.0.9/bin/vibest".into()];
        let running_npm = vec!["/opt/homebrew/lib/node_modules/@vibest/cli/bin/vibest".into()];

        let installed_newer = Probe::Installed(LocalVibest {
            kind: InstallKind::InstallSh,
            version: Some("0.0.11".into()),
        });
        assert!(can_update_vibest(
            Some("0.0.10"),
            Some(&running_install_sh),
            &installed_newer
        ));
        assert_eq!(plan_update("0.0.10", &installed_newer), Ok(UpdatePlan::RestartOnly));

        let installed_same = Probe::Installed(LocalVibest {
            kind: InstallKind::InstallSh,
            version: Some("0.0.10".into()),
        });
        assert!(can_update_vibest(
            Some("0.0.10"),
            Some(&running_install_sh),
            &installed_same
        ));
        assert_eq!(plan_update("0.0.10", &installed_same), Ok(UpdatePlan::RestartOnly));

        let installed_older = Probe::Installed(LocalVibest {
            kind: InstallKind::InstallSh,
            version: Some("0.0.9".into()),
        });
        assert!(can_update_vibest(
            Some("0.0.10"),
            Some(&running_install_sh),
            &installed_older
        ));
        assert_eq!(
            plan_update("0.0.10", &installed_older),
            Ok(UpdatePlan::InstallAndRestart)
        );

        // An npm running service or npm installed CLI never offers the install.sh Update button.
        assert!(!can_update_vibest(Some("0.0.10"), Some(&running_npm), &installed_newer));
        let installed_npm = Probe::Installed(LocalVibest {
            kind: InstallKind::Other,
            version: Some("0.0.11".into()),
        });
        assert!(!can_update_vibest(
            Some("0.0.10"),
            Some(&running_install_sh),
            &installed_npm
        ));
        assert!(plan_update("0.0.10", &installed_npm).is_err());
        assert!(!can_update_vibest(
            Some("0.0.10"),
            Some(&running_install_sh),
            &Probe::Unknown
        ));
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

use std::env;
use std::ffi::{OsStr, OsString};
use std::fmt;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

use vibest_connect::ConnectError;

pub const VERSION: &str = env!("VIBEST_VERSION");

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    Version,
    HarnessHook(Vec<String>),
    Connect,
    ExecCli,
}

#[derive(Debug)]
pub enum CliExecError {
    CurrentExe(io::Error),
    NotFound { searched: Vec<PathBuf> },
    ExecFailed { path: PathBuf, source: io::Error },
}

impl fmt::Display for CliExecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::CurrentExe(error) => {
                write!(f, "vibest: could not locate current executable: {error}")
            }
            Self::NotFound { searched } => {
                let paths = searched
                    .iter()
                    .map(|path| path.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ");
                write!(
                    f,
                    "vibest: could not find vibest-cli (searched: {paths}); reinstall vibest or run pnpm build"
                )
            }
            Self::ExecFailed { path, source } => {
                write!(f, "vibest: failed to exec {}: {source}", path.display())
            }
        }
    }
}

impl std::error::Error for CliExecError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::CurrentExe(error) | Self::ExecFailed { source: error, .. } => Some(error),
            Self::NotFound { .. } => None,
        }
    }
}

pub fn version_line() -> String {
    format!("vibest v{VERSION}\n")
}

fn is_passthrough_flag(arg: &OsStr) -> bool {
    let Some(text) = arg.to_str() else {
        return false;
    };
    matches!(text, "-h" | "--help" | "--wizard" | "--completions")
        || text.starts_with("--completions=")
}

pub fn classify(args: &[OsString]) -> Route {
    if args.iter().any(|arg| is_passthrough_flag(arg)) {
        return Route::ExecCli;
    }

    if args.len() == 1 {
        if let Some(arg) = args[0].to_str() {
            match arg {
                "--version" | "-v" => return Route::Version,
                "connect" => return Route::Connect,
                _ => {}
            }
        }
        return Route::ExecCli;
    }

    if args.len() >= 2
        && args[0].to_str() == Some("harness")
        && args[1].to_str() == Some("hook")
        && let Some(tail) = args[2..]
            .iter()
            .map(|arg| arg.to_str().map(str::to_owned))
            .collect::<Option<Vec<_>>>()
    {
        return Route::HarnessHook(tail);
    }

    Route::ExecCli
}

pub fn canonical_current_exe() -> Result<PathBuf, CliExecError> {
    let raw = env::current_exe().map_err(CliExecError::CurrentExe)?;
    Ok(fs::canonicalize(&raw).unwrap_or(raw))
}

pub fn resolve_cli_exec_from(
    self_exe: &Path,
    override_exec: Option<&OsStr>,
) -> Result<PathBuf, CliExecError> {
    if let Some(explicit) = override_exec.filter(|value| !value.is_empty()) {
        let candidate = PathBuf::from(explicit);
        if candidate.is_file() {
            return Ok(candidate);
        }
        return Err(CliExecError::NotFound {
            searched: vec![candidate],
        });
    }

    let mut searched = Vec::with_capacity(2);
    if let Some(exe_dir) = self_exe.parent() {
        if let Some(pkg_root) = exe_dir.parent() {
            let packaged = pkg_root.join("libexec").join("vibest-cli");
            if packaged.is_file() {
                return Ok(packaged);
            }
            searched.push(packaged);
        }
        let sibling = exe_dir.join("vibest-cli");
        if sibling.is_file() {
            return Ok(sibling);
        }
        searched.push(sibling);
    }

    Err(CliExecError::NotFound { searched })
}

pub fn exec_cli(args: &[OsString]) -> ExitCode {
    let self_exe = match canonical_current_exe() {
        Ok(path) => path,
        Err(error) => {
            let _ = writeln!(io::stderr(), "{error}");
            return ExitCode::from(127);
        }
    };

    let override_exec = env::var_os("VIBEST_CLI_EXEC");
    let target = match resolve_cli_exec_from(&self_exe, override_exec.as_deref()) {
        Ok(path) => path,
        Err(error) => {
            let _ = writeln!(io::stderr(), "{error}");
            return ExitCode::from(127);
        }
    };

    let mut command = Command::new(&target);
    command.args(args);
    if env::var_os("VIBEST_CLI").is_none_or(|value| value.is_empty()) {
        command.env("VIBEST_CLI", &self_exe);
    }

    exec_command(command, &target)
}

#[cfg(unix)]
fn exec_command(mut command: Command, target: &Path) -> ExitCode {
    use std::os::unix::process::CommandExt;

    let error = command.exec();
    let code = if error.kind() == io::ErrorKind::NotFound {
        127
    } else {
        126
    };
    let _ = writeln!(
        io::stderr(),
        "{}",
        CliExecError::ExecFailed {
            path: target.to_path_buf(),
            source: error,
        }
    );
    ExitCode::from(code)
}

#[cfg(not(unix))]
fn exec_command(mut command: Command, target: &Path) -> ExitCode {
    match command.status() {
        Ok(status) => ExitCode::from(status.code().unwrap_or(1) as u8),
        Err(error) => {
            let code = if error.kind() == io::ErrorKind::NotFound {
                127
            } else {
                126
            };
            let _ = writeln!(
                io::stderr(),
                "{}",
                CliExecError::ExecFailed {
                    path: target.to_path_buf(),
                    source: error,
                }
            );
            ExitCode::from(code)
        }
    }
}

pub fn run(args: &[OsString]) -> ExitCode {
    match classify(args) {
        Route::Version => {
            let _ = io::stdout().write_all(version_line().as_bytes());
            ExitCode::SUCCESS
        }
        Route::HarnessHook(tail) => ExitCode::from(vibest_harness_hook::run_from_stdio(&tail)),
        Route::Connect => match vibest_connect::run_from_stdio() {
            Ok(()) => ExitCode::SUCCESS,
            Err(ConnectError::DaemonUnavailable(_)) => exec_cli(args),
            Err(error) => {
                let _ = writeln!(io::stderr(), "{error}");
                ExitCode::FAILURE
            }
        },
        Route::ExecCli => exec_cli(args),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = PathBuf::from(format!("/tmp/vb-unit-{}-{label}-{id}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn os_args(items: &[&str]) -> Vec<OsString> {
        items.iter().map(OsString::from).collect()
    }

    fn extract_json_string_field<'a>(json: &'a str, field: &str) -> Option<&'a str> {
        let needle = format!("\"{field}\"");
        let mut rest = json;
        while let Some(pos) = rest.find(&needle) {
            rest = &rest[pos + needle.len()..];
            let Some(after_colon) = rest.trim_start().strip_prefix(':') else {
                continue;
            };
            let Some(after_quote) = after_colon.trim_start().strip_prefix('"') else {
                continue;
            };
            if let Some(end) = after_quote.find('"') {
                return Some(&after_quote[..end]);
            }
        }
        None
    }

    #[test]
    fn version_matches_cli_package_json() {
        let package_json = include_str!("../../../packages/cli/package.json");
        let parsed = extract_json_string_field(package_json, "version")
            .expect("expected version field in packages/cli/package.json");
        assert_eq!(VERSION, parsed);
        assert_eq!(version_line(), format!("vibest v{parsed}\n"));
    }

    #[test]
    fn protocol_matches_schema_version_ts() {
        let ts_version = include_str!("../../../packages/schema/src/version.ts");
        let parsed = ts_version
            .lines()
            .find_map(|line| line.trim().strip_prefix("export const PROTOCOL ="))
            .expect("expected export const PROTOCOL in packages/schema/src/version.ts")
            .trim()
            .trim_end_matches(';')
            .parse::<u32>()
            .expect("parse PROTOCOL integer");
        assert_eq!(vibest_sock::PROTOCOL, parsed);
    }

    #[test]
    fn classify_dispatches_fast_paths_and_guardrails() {
        assert_eq!(classify(&os_args(&["--version"])), Route::Version);
        assert_eq!(classify(&os_args(&["-v"])), Route::Version);
        assert_eq!(classify(&os_args(&["connect"])), Route::Connect);
        assert_eq!(
            classify(&os_args(&[
                "harness",
                "hook",
                "/api/hook/ready",
                "vibest-harness: pi"
            ])),
            Route::HarnessHook(vec![
                "/api/hook/ready".to_string(),
                "vibest-harness: pi".to_string(),
            ])
        );

        for passthrough in [
            &[][..],
            &["-h"],
            &["--help"],
            &["--wizard"],
            &["--completions", "zsh"],
            &["--completions=fish"],
            &["--version", "--extra"],
            &["connect", "--help"],
            &["connect", "-h"],
            &["connect", "--extra"],
            &["harness", "hook", "--help"],
            &["harness", "hook", "-h"],
            &["harness", "hook", "/api/hook/ready", "--wizard"],
            &["ls"],
            &["status"],
            &["--unknown-flag"],
        ] {
            assert_eq!(
                classify(&os_args(passthrough)),
                Route::ExecCli,
                "expected ExecCli for {passthrough:?}"
            );
        }
    }

    #[test]
    fn resolve_cli_exec_follows_search_order() {
        let dir = TempDir::new("resolve");
        let bin_dir = dir.0.join("bin");
        let libexec_dir = dir.0.join("libexec");
        fs::create_dir_all(&bin_dir).expect("mkdir bin");
        fs::create_dir_all(&libexec_dir).expect("mkdir libexec");

        let self_exe = bin_dir.join("vibest");
        let packaged = libexec_dir.join("vibest-cli");
        let sibling = bin_dir.join("vibest-cli");
        let explicit = dir.0.join("custom-cli");
        fs::write(&self_exe, b"bin").expect("write bin");
        fs::write(&sibling, b"sibling").expect("write sibling");
        fs::write(&explicit, b"explicit").expect("write explicit");

        assert_eq!(
            resolve_cli_exec_from(&self_exe, Some(explicit.as_os_str())).expect("explicit"),
            explicit
        );
        assert_eq!(
            resolve_cli_exec_from(&self_exe, None).expect("sibling fallback"),
            sibling
        );

        fs::write(&packaged, b"packaged").expect("write packaged");
        assert_eq!(
            resolve_cli_exec_from(&self_exe, None).expect("packaged preferred"),
            packaged
        );

        let missing = dir.0.join("missing-cli");
        assert!(matches!(
            resolve_cli_exec_from(&self_exe, Some(missing.as_os_str())),
            Err(CliExecError::NotFound { .. })
        ));
    }
}

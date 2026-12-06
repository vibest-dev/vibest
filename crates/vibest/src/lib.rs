pub mod ask;
pub mod caller;
pub mod cli;
pub mod commands;
pub mod completions;
pub mod endpoint;
pub mod grammar;
pub mod rpc;

use std::env;
use std::ffi::{OsStr, OsString};
use std::fmt;
use std::io::{self, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command as ProcessCommand, ExitCode};

use vibest_connect::ConnectError;

pub const VERSION: &str = env!("VIBEST_VERSION");

#[derive(Debug)]
pub enum VibestdExecError {
    CurrentExe(io::Error),
    NotFound { message: String },
    ExecFailed { path: PathBuf, source: io::Error },
}

impl fmt::Display for VibestdExecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::CurrentExe(error) => {
                write!(f, "vibest: could not locate current executable: {error}")
            }
            Self::NotFound { message } => write!(f, "vibest: {message}"),
            Self::ExecFailed { path, source } => {
                write!(f, "vibest: failed to exec {}: {source}", path.display())
            }
        }
    }
}

impl std::error::Error for VibestdExecError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::CurrentExe(error) | Self::ExecFailed { source: error, .. } => Some(error),
            Self::NotFound { .. } => None,
        }
    }
}

pub fn canonical_current_exe() -> Result<PathBuf, VibestdExecError> {
    vibest_api::server::canonical_current_exe().map_err(VibestdExecError::CurrentExe)
}

pub fn resolve_vibestd_exec_from(
    self_exe: &Path,
    override_exec: Option<&OsStr>,
) -> Result<PathBuf, VibestdExecError> {
    vibest_api::server::resolve_vibestd_exec_from(self_exe, override_exec)
        .map_err(|message| VibestdExecError::NotFound { message })
}

fn build_vibestd_command() -> Result<(ProcessCommand, PathBuf), VibestdExecError> {
    let self_exe = canonical_current_exe()?;
    let override_exec = vibest_api::vibestd_exec_override();
    let target = resolve_vibestd_exec_from(&self_exe, override_exec.as_deref())?;

    let mut command = ProcessCommand::new(&target);
    command.arg0(&self_exe);
    if env::var_os("VIBEST_CLI").is_none_or(|value| value.is_empty()) {
        command.env("VIBEST_CLI", &self_exe);
    }
    Ok((command, target))
}

fn exit_code_from_io_error(error: &io::Error) -> u8 {
    if error.kind() == io::ErrorKind::NotFound {
        127
    } else {
        126
    }
}

pub fn write_stdout(text: &str) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    match stdout
        .write_all(text.as_bytes())
        .and_then(|()| stdout.flush())
    {
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => Ok(()),
        result => result,
    }
}

pub fn write_stdout_line_pipe_aware(text: &str) -> io::Result<bool> {
    let mut stdout = io::stdout().lock();
    match stdout
        .write_all(text.as_bytes())
        .and_then(|()| stdout.write_all(b"\n"))
        .and_then(|()| stdout.flush())
    {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => Ok(false),
        Err(error) => Err(error),
    }
}

pub fn write_stdout_line(text: &str) {
    let _ = write_stdout_line_pipe_aware(text);
}

pub fn write_stderr(text: &str) {
    let mut stderr = io::stderr().lock();
    let _ = stderr
        .write_all(text.as_bytes())
        .and_then(|()| stderr.flush());
}

pub fn write_stderr_line(text: &str) {
    let mut stderr = io::stderr().lock();
    let _ = stderr
        .write_all(text.as_bytes())
        .and_then(|()| stderr.write_all(b"\n"))
        .and_then(|()| stderr.flush());
}

fn report_exec_error(error: VibestdExecError, code: u8) -> ExitCode {
    write_stderr_line(&error.to_string());
    ExitCode::from(code)
}

fn report_spawn_error(target: PathBuf, error: io::Error) -> ExitCode {
    let code = exit_code_from_io_error(&error);
    report_exec_error(
        VibestdExecError::ExecFailed {
            path: target,
            source: error,
        },
        code,
    )
}

pub fn exec_vibestd() -> ExitCode {
    let (mut command, target) = match build_vibestd_command() {
        Ok(pair) => pair,
        Err(error) => return report_exec_error(error, 127),
    };
    let error = command.exec();
    report_spawn_error(target, error)
}

pub fn run_connect() -> ExitCode {
    if let Some(refused) = caller::require_user("connect") {
        return refused;
    }
    match vibest_connect::run_from_stdio() {
        Ok(()) => ExitCode::SUCCESS,
        Err(ConnectError::ServerUnavailable(_)) => {
            let started = rpc::block_on(async {
                let options = vibest_api::ServerOptions::from_env()?;
                vibest_api::ensure_server(&options).await
            });
            if let Err(error) = started {
                write_stderr_line(&error.to_string());
                return ExitCode::FAILURE;
            }
            match vibest_connect::run_from_stdio() {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    write_stderr_line(&error.to_string());
                    ExitCode::FAILURE
                }
            }
        }
        Err(error) => {
            write_stderr_line(&error.to_string());
            ExitCode::FAILURE
        }
    }
}

pub fn run(args: &[OsString]) -> ExitCode {
    let Some(words) = args
        .iter()
        .map(|arg| arg.to_str())
        .collect::<Option<Vec<&str>>>()
    else {
        write_stderr_line("vibest: arguments must be valid UTF-8");
        return ExitCode::from(2);
    };
    match words.as_slice() {
        ["daemon", "--foreground"] => exec_vibestd(),
        ["connect"] => run_connect(),
        ["harness", "hook", tail @ ..] if !cli::builtin_flag(tail) => {
            let tail: Vec<String> = tail.iter().map(|word| (*word).to_string()).collect();
            ExitCode::from(vibest_harness_hook::run_from_stdio(&tail))
        }
        _ => cli::run(&words),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_matches_cli_package_json() {
        let package_json = include_str!("../../../packages/cli/package.json");
        let parsed = package_json
            .lines()
            .find_map(|line| line.trim().strip_prefix("\"version\":"))
            .and_then(|rest| {
                rest.trim()
                    .trim_end_matches(',')
                    .strip_prefix('"')?
                    .strip_suffix('"')
            })
            .expect("expected version field in packages/cli/package.json");
        assert_eq!(VERSION, parsed);
    }
}

pub(crate) mod replace;
pub(crate) mod restart_agents;

use std::ffi::OsString;
use std::future::Future;
use std::io::{self, IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use vibest_api::{
    ApiError, DaemonOptions, canonical_current_exe, ensure_daemon, log_path_in, socket_path_in,
};
use vibest_api_types::PingResult;
use vibest_update::{UpdateError, probe_binary_version, run_import_check, shell_quote};

use crate::VERSION;
use crate::caller::check_user_only;
use crate::commands::daemon::replace::{
    DaemonTarget, ReplaceOutcome, ReplaceTiming, left_message, replace_daemon,
};
use crate::commands::daemon::restart_agents::{RestartCaller, restart_agents};
use crate::parse::Values;
use crate::rpc::{DispatchOutcome, write_stderr_line, write_stdout_line};

const VERSION_PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const IMPORT_CHECK_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DaemonCommand {
    Start,
    Restart,
}

pub fn from_values(sub: Option<&str>, values: &Values) -> Option<DaemonCommand> {
    match sub {
        None => {
            if values.flag_bool("foreground") {
                None
            } else {
                Some(DaemonCommand::Start)
            }
        }
        Some("restart") => Some(DaemonCommand::Restart),
        Some("import-check") => None,
        Some(_) => None,
    }
}

pub fn run(command: &DaemonCommand) -> DispatchOutcome {
    match command {
        DaemonCommand::Start => run_start(),
        DaemonCommand::Restart => run_restart(),
    }
}

pub(crate) fn block_on<F: Future>(future: F) -> F::Output {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("build tokio current-thread runtime");
    let output = runtime.block_on(future);
    runtime.shutdown_background();
    output
}

fn run_start() -> DispatchOutcome {
    if let Err(message) = check_user_only("daemon") {
        write_stderr_line(&message);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let outcome = block_on(async {
        let options = DaemonOptions::from_env()?;
        let socket = options.socket_path.clone();
        ensure_daemon(&options).await?;
        Ok::<PathBuf, ApiError>(socket)
    });

    match outcome {
        Ok(socket) => {
            write_stdout_line(&format!("vibestd is running on {}", socket.display()));
            DispatchOutcome::Exit(ExitCode::SUCCESS)
        }
        Err(error) => {
            write_stderr_line(&error.to_string());
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

fn run_restart() -> DispatchOutcome {
    if let Err(message) = check_user_only("daemon restart") {
        write_stderr_line(&message);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let command = match self_command() {
        Ok(cmd) => cmd,
        Err(message) => {
            write_stderr_line(&message);
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
    };

    let target = DaemonTarget {
        version: VERSION.to_string(),
        command,
    };

    let result = block_on(async {
        if let Err(err) = replace_daemon(&target, ReplaceTiming::default()).await {
            if err.outcome == ReplaceOutcome::Declined {
                write_stdout_line(&format!("{}.", left_message(ReplaceOutcome::Declined)));
                return Ok(());
            }
            return Err(format!("ReplaceFailed: {}", err.message));
        }

        restart_agents(
            VERSION,
            false,
            RestartCaller::DaemonRestart,
            std::process::id(),
        )
        .await
    });

    match result {
        Ok(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        Err(message) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

pub(crate) fn self_command() -> Result<Vec<String>, String> {
    let exe = canonical_current_exe()
        .map_err(|error| format!("vibest: could not locate current executable: {error}"))?;
    Ok(vec![exe.to_string_lossy().into_owned()])
}

pub(crate) fn quoted_argv(argv: &[String]) -> String {
    argv.iter()
        .map(|arg| shell_quote(arg))
        .collect::<Vec<_>>()
        .join(" ")
}

pub(crate) fn ping_pid(ping: &PingResult) -> Option<u64> {
    ping.pid
        .filter(|value| value.is_finite() && *value >= 1.0)
        .map(|value| value as u64)
}

pub(crate) fn ping_protocol(ping: &PingResult) -> Option<u32> {
    ping.protocol
        .filter(|value| value.is_finite() && *value >= 0.0 && value.fract() == 0.0)
        .map(|value| value as u32)
}

pub(crate) fn described(ping: &PingResult) -> String {
    let version = if ping.version.is_empty() {
        "unknown"
    } else {
        ping.version.as_str()
    };
    let pid = ping_pid(ping)
        .map(|value| value.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    let command = ping
        .command
        .as_deref()
        .map(quoted_argv)
        .unwrap_or_else(|| "command unknown".to_string());
    format!("vibestd {version} (pid {pid}, {command})")
}

pub(crate) fn stop_by_hand(socket: &Path, pid: Option<u64>) -> String {
    let pid_text = pid
        .map(|value| value.to_string())
        .unwrap_or_else(|| "<pid>".to_string());
    let unverified = if pid.is_none() {
        " (its PID is in vibestd.pid next to the socket, not verified)"
    } else {
        ""
    };
    format!(
        "To replace it, check that `ps -p {pid_text} -o command=` shows an vibest daemon --foreground{unverified}, stop it yourself with `kill -TERM {pid_text}`, wait until `vibest status` shows it not running on {}, then run: vibest daemon",
        socket.display()
    )
}

pub(crate) fn replace_anyway(socket: &Path, pid: Option<u64>, next: &str) -> String {
    let pid_text = pid
        .map(|value| value.to_string())
        .unwrap_or_else(|| "<pid in vibestd.pid>".to_string());
    format!(
        "To go on anyway: stop vibestd with `kill -TERM {pid_text}`, wait until `vibest status` shows it not running on {}, do what is said above, then run: {next}",
        socket.display()
    )
}

pub(crate) async fn probe_version_display(argv: &[String]) -> String {
    match probe_binary_version(argv, VERSION_PROBE_TIMEOUT).await {
        Ok(version) => version,
        Err(UpdateError::ProbeFailed(reason)) => format!("unreadable ({reason})"),
        Err(err) => format!("unreadable ({err})"),
    }
}

pub(crate) async fn import_check_error(
    argv: &[String],
    home: &Path,
    version: &str,
) -> Option<String> {
    match run_import_check(argv, home, version, IMPORT_CHECK_TIMEOUT).await {
        Ok(()) => None,
        Err(UpdateError::ImportCheckFailed { detail, .. }) => Some(detail),
        Err(err) => Some(err.to_string()),
    }
}

pub(crate) fn daemon_options_for_target(
    home: &Path,
    target_command: &[String],
) -> Result<DaemonOptions, ApiError> {
    let socket = socket_path_in(home);
    let self_exe = canonical_current_exe().ok();
    let is_self = target_command.len() == 1
        && self_exe
            .as_ref()
            .is_some_and(|exe| exe.to_string_lossy() == target_command[0]);

    if is_self {
        let mut options = DaemonOptions::from_env()?;
        options.vibest_home = home.to_path_buf();
        options.socket_path = socket;
        options.log_path = log_path_in(home);
        return Ok(options);
    }

    let Some((program, rest)) = target_command.split_first() else {
        return Err(ApiError::DaemonUnavailable {
            socket,
            message: "empty daemon command".to_string(),
        });
    };

    let mut args: Vec<OsString> = rest.iter().map(OsString::from).collect();
    args.push(OsString::from("daemon"));
    args.push(OsString::from("--foreground"));

    let mut options = DaemonOptions::for_command(home, program, program, args);
    if target_command.len() == 1 {
        options
            .env
            .push((OsString::from("VIBEST_CLI"), OsString::from(program)));
    }
    Ok(options)
}

pub(crate) fn is_interactive() -> bool {
    io::stdin().is_terminal() && io::stdout().is_terminal()
}

pub fn parse_yes_no_answer(line: Option<&str>, default_yes: bool) -> bool {
    let Some(raw) = line else {
        return false;
    };
    let trimmed = raw.trim();
    if default_yes && trimmed.is_empty() {
        return true;
    }
    trimmed.eq_ignore_ascii_case("y") || trimmed.eq_ignore_ascii_case("yes")
}

async fn ask_line(question: &str, timeout: Duration) -> Option<String> {
    {
        let mut stdout = io::stdout().lock();
        let _ = stdout
            .write_all(question.as_bytes())
            .and_then(|()| stdout.flush());
    }

    let read_task = tokio::task::spawn_blocking(|| {
        let mut stdin = io::stdin().lock();
        let mut bytes = Vec::new();
        let mut buf = [0u8; 1];
        loop {
            match stdin.read(&mut buf) {
                Ok(0) => {
                    if bytes.is_empty() {
                        return None;
                    }
                    break;
                }
                Ok(_) => {
                    if buf[0] == b'\n' {
                        break;
                    }
                    bytes.push(buf[0]);
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => return None,
            }
        }
        if bytes.last() == Some(&b'\r') {
            bytes.pop();
        }
        Some(String::from_utf8_lossy(&bytes).into_owned())
    });

    tokio::time::timeout(timeout, read_task)
        .await
        .ok()
        .and_then(Result::ok)
        .flatten()
}

pub(crate) async fn ask_yes_no(question: &str, timeout: Duration, default_yes: bool) -> bool {
    let answer = ask_line(question, timeout).await;
    parse_yes_no_answer(answer.as_deref(), default_yes)
}

pub(crate) mod replace;
pub(crate) mod restart_agents;
pub mod status;

use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use vibest_api::types::{
    DebugHeapDumpRequest, DebugHeapDumpResponse, PingResult, capabilities, endpoints,
};
use vibest_api::{
    ApiError, CallerHeaders, Client, ServerOptions, ensure_server, log_path_in, socket_path_in,
    vibest_home,
};
use vibest_update::{UpdateError, probe_binary_version, shell_quote};

use crate::VERSION;
use crate::caller::check_user_only;
use crate::commands::server::replace::{
    ReplaceOutcome, STOP_OBSERVE_TIMEOUT, STOP_REPLY_TIMEOUT, ServerTarget, left_message,
    replace_server, send_stop_request, wait_for_old_stop,
};
use crate::commands::server::restart_agents::{RestartCaller, restart_agents};
use crate::rpc::{ping_has_capability, write_stderr_line, write_stdout_line};

const VERSION_PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const HEAP_DUMP_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq, clap::Subcommand)]
pub enum ServerCommand {
    #[command(about = "Start vibestd in the background. Exits 0 when it is already running")]
    Start,
    #[command(
        about = "Stop vibestd. Agents keep running in their terminals. May refuse while work is still finishing. Exits 0 when it is not running"
    )]
    Stop,
    #[command(
        about = "Whether vibestd is running, with its pid, version, socket and log file. Does not start vibestd"
    )]
    Status,
    #[command(
        about = "Replace the running vibestd with this vibest, after you confirm. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations"
    )]
    Restart,
    #[command(
        about = "Write vibestd's JavaScript heap snapshot to a new file and print its path",
        long_about = "Write vibestd's JavaScript heap snapshot in V8's format (open it in Chrome DevTools: Memory, Load) to a new file and print its absolute path. Without FILE it goes to $VIBEST_HOME/heap/vibestd-<UTC time>.heapsnapshot. It never overwrites a file.\n\nThe file holds everything in vibestd's memory, secrets included: it is created owner-only (0600) and must not be shared unredacted. Do not run it while agents are working: vibestd answers nothing while the snapshot is taken (about 2 to 4 seconds and 1.3 GB of extra memory for a 100 MB heap; 5 to 12 seconds and 2.5 to 3 GB for 250 MB), and meanwhile agents' tool calls are refused, a turn can be marked lost or not started and its reply not collected, a message being delivered can fail, and this machine's links to other machines can drop and reconnect. The files are large and nothing deletes them: delete them yourself when done. Only the user runs it."
    )]
    HeapDump {
        #[arg(
            value_name = "FILE",
            help = "Where to write the snapshot; a relative path is from the current directory. It must not exist yet"
        )]
        file: Option<PathBuf>,
    },
}

pub fn run(command: &ServerCommand) -> ExitCode {
    match command {
        ServerCommand::Start => run_start(),
        ServerCommand::Stop => run_stop(),
        ServerCommand::Status => status::run(),
        ServerCommand::Restart => run_restart(),
        ServerCommand::HeapDump { file } => run_heap_dump(file.as_deref()),
    }
}

pub(crate) use crate::rpc::block_on;

fn run_start() -> ExitCode {
    if let Err(message) = check_user_only("server start") {
        write_stderr_line(&message);
        return ExitCode::FAILURE;
    }

    let outcome = block_on(async {
        let options = ServerOptions::from_env()?;
        let socket = options.socket_path.clone();
        ensure_server(&options).await?;
        Ok::<PathBuf, ApiError>(socket)
    });

    match outcome {
        Ok(socket) => {
            write_stdout_line(&format!("vibestd is running on {}", socket.display()));
            ExitCode::SUCCESS
        }
        Err(error) => {
            write_stderr_line(&error.to_string());
            ExitCode::FAILURE
        }
    }
}

fn run_stop() -> ExitCode {
    if let Err(message) = check_user_only("server stop") {
        write_stderr_line(&message);
        return ExitCode::FAILURE;
    }

    let result = block_on(async {
        let socket = socket_path_in(&vibest_home());
        let client = Client::unix(&socket).map_err(|error| error.to_string())?;
        let Ok(ping) = client.ping().await else {
            write_stdout_line(&format!("vibestd is not running on {}", socket.display()));
            return Ok(());
        };
        let Some(instance) = ping.instance.clone() else {
            return Err(format!(
                "{} cannot be asked to stop by this vibest. {}",
                described(&ping),
                stop_by_hand(&socket, ping_pid(&ping))
            ));
        };
        if let Some(note) = send_stop_request(&client, &instance, STOP_REPLY_TIMEOUT)
            .await
            .map_err(|failed| format!("vibestd not stopped: {}", failed.message))?
        {
            write_stdout_line(&note);
        }
        if wait_for_old_stop(&client, &instance, STOP_OBSERVE_TIMEOUT)
            .await
            .is_none()
        {
            return Err(format!(
                "vibestd instance {instance} still answers on {} after it was asked to stop; see vibest server status",
                socket.display()
            ));
        }
        write_stdout_line(&format!("vibestd stopped on {}", socket.display()));
        Ok(())
    });

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

fn run_heap_dump(file: Option<&Path>) -> ExitCode {
    if let Err(message) = check_user_only("server heap-dump") {
        write_stderr_line(&message);
        return ExitCode::FAILURE;
    }

    let result = block_on(async {
        let cwd = env::current_dir().map_err(|error| format!("current directory: {error}"))?;
        let path = file
            .map(|file| {
                std::path::absolute(file)
                    .map(|path| path.to_string_lossy().into_owned())
                    .map_err(|error| format!("{}: {error}", file.display()))
            })
            .transpose()?;
        let socket = socket_path_in(&vibest_home());
        let client = Client::unix(&socket).map_err(|error| error.to_string())?;
        let Ok(ping) = client.ping().await else {
            return Err(format!("vibestd is not running on {}", socket.display()));
        };
        if !ping_has_capability(&ping, capabilities::HEAP_DUMP) {
            return Err(format!(
                "{} cannot write a heap snapshot; run vibest server restart to replace it with this vibest",
                described(&ping)
            ));
        }
        let reply = client
            .with_headers(CallerHeaders::cli(cwd.to_string_lossy().into_owned()))
            .with_timeout(HEAP_DUMP_TIMEOUT)
            .post_json::<DebugHeapDumpRequest, DebugHeapDumpResponse>(
                endpoints::DEBUG_HEAP_DUMP.path,
                &DebugHeapDumpRequest { path },
            )
            .await
            .map_err(|error| error.to_string())?;
        write_stdout_line(&reply.path);
        Ok(())
    });

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

fn run_restart() -> ExitCode {
    if let Err(message) = check_user_only("server restart") {
        write_stderr_line(&message);
        return ExitCode::FAILURE;
    }

    let command = match self_command() {
        Ok(cmd) => cmd,
        Err(message) => {
            write_stderr_line(&message);
            return ExitCode::FAILURE;
        }
    };

    let target = ServerTarget {
        version: VERSION.to_string(),
        command,
    };

    let result = block_on(async {
        let home = vibest_home();
        let old_command = match Client::unix(socket_path_in(&home)) {
            Ok(client) => client.ping().await.ok().and_then(|ping| ping.command),
            Err(_) => None,
        };
        if let Err(err) = replace_server(&target, &target.command, true).await {
            if err.outcome == ReplaceOutcome::Declined {
                write_stdout_line(&format!("{}.", left_message(ReplaceOutcome::Declined)));
                return Ok(());
            }
            let next = match (err.outcome, old_command) {
                (ReplaceOutcome::NotStarted, Some(old)) if old != target.command => {
                    format!(
                        ". To run the old one again: {} server start",
                        quoted_argv(&old)
                    )
                }
                (ReplaceOutcome::NotStarted, _) => format!(
                    ". See {}/vibestd.log; once that is fixed: vibest server start",
                    home.display()
                ),
                _ => String::new(),
            };
            return Err(format!("ReplaceFailed: {}{next}", err.message));
        }

        restart_agents(
            VERSION,
            false,
            RestartCaller::ServerRestart,
            std::process::id(),
        )
        .await
    });

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

pub(crate) fn self_command() -> Result<Vec<String>, String> {
    let exe = crate::canonical_current_exe().map_err(|error| error.to_string())?;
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
        "To replace it, check that `ps -p {pid_text} -o command=` shows vibestd run by vibest (`…/bin/vibest` or `…/libexec/vibestd`, with `daemon --foreground` for an older vibest){unverified}, stop it yourself with `kill -TERM {pid_text}`, wait until `vibest server status` shows it not running on {}, then run: vibest server start",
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

pub(crate) fn server_options_for_target(
    home: &Path,
    target_command: &[String],
    started_from: &[String],
) -> Result<ServerOptions, ApiError> {
    let socket = socket_path_in(home);

    if target_command.len() == 1 && target_command == started_from {
        let mut options = ServerOptions::for_executable(PathBuf::from(&target_command[0]))?;
        options.vibest_home = home.to_path_buf();
        options.socket_path = socket;
        options.log_path = log_path_in(home);
        return Ok(options);
    }

    let Some((program, rest)) = target_command.split_first() else {
        return Err(ApiError::ServerUnavailable {
            socket,
            message: "empty vibestd command".to_string(),
            exited: false,
        });
    };

    let mut args: Vec<OsString> = rest.iter().map(OsString::from).collect();
    args.push(OsString::from("daemon"));
    args.push(OsString::from("--foreground"));

    let mut options = ServerOptions::for_command(home, program, program, args);
    if target_command.len() == 1 {
        options
            .env
            .push((OsString::from("VIBEST_CLI"), OsString::from(program)));
    }
    Ok(options)
}

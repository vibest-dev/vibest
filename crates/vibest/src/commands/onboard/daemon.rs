use std::env;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use vibest_api::{
    CallerHeaders, Client, DaemonOptions, canonical_current_exe, ensure_daemon, socket_path_in,
    vibest_home,
};
use vibest_api_types::{PROTOCOL, PingResult};
use vibest_update::shell_quote;

use crate::caller::check_user_only;
use crate::rpc::{DispatchOutcome, write_stderr_line};

pub fn launch_failed(message: impl Into<String>) -> String {
    format!("LaunchFailed: {}", message.into())
}

pub fn block_on<T, F>(future: F) -> Result<T, String>
where
    F: Future<Output = Result<T, String>>,
{
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| launch_failed(format!("failed to start async runtime: {error}")))?;
    runtime.block_on(future)
}

fn format_incompatible_daemon(socket: &Path, ping: &PingResult) -> String {
    let daemon_protocol = ping.protocol.map(|value| value as i64);
    let daemon_version = if ping.version.is_empty() {
        "unknown"
    } else {
        ping.version.as_str()
    };
    let got = match daemon_protocol {
        None => "no protocol".to_string(),
        Some(proto) => format!("protocol {proto}"),
    };
    let self_cmd = canonical_current_exe()
        .ok()
        .map(|path| shell_quote(&path.to_string_lossy()))
        .unwrap_or_else(|| "vibest".to_string());
    let self_desc = format!("vibest {} ({self_cmd})", crate::VERSION);
    let pid_value = ping.pid.map(|pid| (pid as i64).to_string());
    let pid_text = pid_value.as_deref().unwrap_or("unknown");
    let pid_arg = pid_value.as_deref().unwrap_or("<pid>");
    let pid_note = if pid_value.is_none() {
        " (its PID is in vibestd.pid next to the socket, not verified)"
    } else {
        ""
    };
    let cmd_text = ping
        .command
        .as_ref()
        .map(|argv| {
            argv.iter()
                .map(|arg| shell_quote(arg))
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_else(|| "command unknown".to_string());
    let described = format!("vibestd {daemon_version} (pid {pid_text}, {cmd_text})");
    let by_hand = format!(
        "check that `ps -p {pid_arg} -o command=` shows an vibest daemon --foreground{pid_note}, stop it yourself with `kill -TERM {pid_arg}`, wait until `vibest status` shows it not running on {}, then run: vibest daemon",
        socket.display()
    );

    let detail = if daemon_protocol.is_some_and(|proto| proto > i64::from(PROTOCOL)) {
        format!(
            "{self_desc} speaks protocol {PROTOCOL}, older than {described} on {}, which speaks {got}. Run vibest update (again, if this was vibest update): the newest vibest finishes the update and restarts the agents still on the old integration. To keep vibest {} instead (`vibest daemon restart` cannot, as vibestd refuses this older protocol): {by_hand}.",
            socket.display(),
            crate::VERSION
        )
    } else {
        format!(
            "vibestd is older ({daemon_version}); run vibest update. {described} on {} speaks {got}; {self_desc} speaks protocol {PROTOCOL}. If `vibest daemon restart` cannot replace it: {by_hand}. A package-version difference alone does not require a restart.",
            socket.display()
        )
    };
    format!("IncompatibleDaemon: {detail}")
}

pub fn check_protocol(socket: &Path, ping: &PingResult) -> Result<(), String> {
    if ping.protocol == Some(f64::from(PROTOCOL)) {
        return Ok(());
    }
    Err(format_incompatible_daemon(socket, ping))
}

pub async fn connect_daemon_at(
    socket: &Path,
    headers: CallerHeaders,
    start_on_unreachable: bool,
) -> Result<(Client, PingResult), String> {
    let ping_client = Client::unix(socket).map_err(|error| error.to_string())?;
    let ping = match ping_client.ping().await {
        Ok(ping) => ping,
        Err(error) if start_on_unreachable && error.is_connect_error() => {
            let options = DaemonOptions::from_env().map_err(|err| err.to_string())?;
            ensure_daemon(&options)
                .await
                .map_err(|err| err.to_string())?
        }
        Err(error) => return Err(error.to_string()),
    };
    check_protocol(socket, &ping)?;
    Ok((ping_client.with_headers(headers), ping))
}

pub async fn connect_daemon(headers: CallerHeaders) -> Result<(Client, PingResult), String> {
    let socket = socket_path_in(&vibest_home());
    connect_daemon_at(&socket, headers, true).await
}

pub fn run_user_daemon<T, F, Fut>(command: &str, action: F) -> Result<T, String>
where
    F: FnOnce(Client, PingResult, PathBuf) -> Fut,
    Fut: Future<Output = Result<T, String>>,
{
    check_user_only(command)?;
    let cwd = env::current_dir()
        .map_err(|error| launch_failed(format!("could not read current directory: {error}")))?;
    let cwd_str = cwd
        .to_str()
        .ok_or_else(|| launch_failed("current directory is not valid UTF-8"))?;
    let headers = CallerHeaders::cli(cwd_str);
    block_on(async move {
        let (client, ping) = connect_daemon(headers).await?;
        action(client, ping, cwd).await
    })
}

pub fn run_user_command<F, Fut>(command: &str, action: F) -> DispatchOutcome
where
    F: FnOnce(Client, PingResult, PathBuf) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    match run_user_daemon(command, action) {
        Ok(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        Err(message) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

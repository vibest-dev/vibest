use std::env;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use vibest_api::{CallerHeaders, Client, socket_path_in, vibest_home};
use vibest_api_types::{PROTOCOL, PingResult};

use crate::caller::check_user_only;
use crate::rpc::{ensure_server_async, format_incompatible_server, write_stderr_line};

pub fn launch_failed(message: impl Into<String>) -> String {
    format!("LaunchFailed: {}", message.into())
}

pub use crate::rpc::block_on;

pub fn check_protocol(socket: &Path, ping: &PingResult) -> Result<(), String> {
    if ping.protocol == Some(f64::from(PROTOCOL)) {
        return Ok(());
    }
    Err(format_incompatible_server(socket, ping))
}

pub async fn connect_server_at(
    socket: &Path,
    headers: CallerHeaders,
    start_on_unreachable: bool,
) -> Result<(Client, PingResult), String> {
    let ping = ensure_server_async(socket, !start_on_unreachable)
        .await
        .map_err(|error| error.0)?;
    let client = Client::unix_with_headers(socket, headers).map_err(|error| error.to_string())?;
    Ok((client, ping))
}

pub async fn connect_server(headers: CallerHeaders) -> Result<(Client, PingResult), String> {
    let socket = socket_path_in(&vibest_home());
    connect_server_at(&socket, headers, true).await
}

pub fn run_user_server<T, F, Fut>(command: &str, action: F) -> Result<T, String>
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
        let (client, ping) = connect_server(headers).await?;
        action(client, ping, cwd).await
    })
}

pub fn run_user_command<F, Fut>(command: &str, action: F) -> ExitCode
where
    F: FnOnce(Client, PingResult, PathBuf) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    match run_user_server(command, action) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

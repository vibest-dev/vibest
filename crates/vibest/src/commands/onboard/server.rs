use std::env;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use vibest_api::{
    CallerHeaders, Client, ServerOptions, ensure_server, socket_path_in, vibest_home,
};
use vibest_api_types::{PROTOCOL, PingResult};

use crate::caller::check_user_only;
use crate::rpc::{format_incompatible_server, write_stderr_line};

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
    let ping_client = Client::unix(socket).map_err(|error| error.to_string())?;
    let ping = match ping_client.ping().await {
        Ok(ping) => ping,
        Err(error) if start_on_unreachable && error.is_connect_error() => {
            let options = ServerOptions::from_env().map_err(|err| err.to_string())?;
            ensure_server(&options)
                .await
                .map_err(|err| err.to_string())?
        }
        Err(error) => return Err(error.to_string()),
    };
    check_protocol(socket, &ping)?;
    Ok((ping_client.with_headers(headers), ping))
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

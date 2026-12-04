use std::future::Future;
use std::path::Path;
use std::process::ExitCode;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{Map, Value};
use uuid::Uuid;
use vibest_api::{
    ApiError, CallerHeaders, Client, Method, SERVER_POLL_INTERVAL, SERVER_START_TIMEOUT,
    ServerOptions, socket_path_in, start_server, vibest_home,
};
use vibest_api_types::{PROTOCOL, PingResult, capabilities};

use crate::VERSION;
use crate::caller::CallerContext;
use crate::commands::server::{
    described, ping_pid, ping_protocol, quoted_argv, self_command, stop_by_hand,
};
pub use crate::{write_stderr_line, write_stdout_line};

const PING_PROBE_TIMEOUT: Duration = Duration::from_secs(1);
const MISMATCH_ACTION: &str = "vibest update";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerConnectError(pub String);

#[derive(Debug)]
pub enum RequestedFailure {
    Api(ApiError),
    Validation(String),
}

pub fn block_on<F: Future>(future: F) -> F::Output {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("build tokio current-thread runtime");
    let output = runtime.block_on(future);
    runtime.shutdown_background();
    output
}

pub fn write_json_line(value: &Value) -> Option<()> {
    let encoded = serde_json::to_string(value).ok()?;
    write_stdout_line(&encoded);
    Some(())
}

pub fn write_serialized_json<T: Serialize>(value: &T) -> ExitCode {
    let Ok(encoded) = serde_json::to_string(value) else {
        write_stderr_line("InvalidResponse: failed to encode output");
        return ExitCode::FAILURE;
    };
    write_stdout_line(&encoded);
    ExitCode::SUCCESS
}

pub fn expect_object(value: Value) -> Option<Value> {
    value.is_object().then_some(value)
}

pub fn expect_array(value: Value) -> Option<Value> {
    value.is_array().then_some(value)
}

pub fn server_unreachable_for_agent(socket: &Path) -> String {
    format!(
        "ServerUnavailable: vibestd is unreachable on {} (not running, or this process may not connect to its socket); ask the user to check it, or to run: vibest server start",
        socket.display()
    )
}

pub fn ping_has_capability(ping: &PingResult, capability: &str) -> bool {
    ping.capabilities
        .as_ref()
        .and_then(|caps| caps.get(capability))
        .copied()
        .unwrap_or(false)
}

pub fn ping_matches_protocol(ping: &PingResult) -> bool {
    ping.protocol == Some(f64::from(PROTOCOL))
}

pub fn format_incompatible_server(socket: &Path, ping: &PingResult) -> String {
    let server_protocol = ping_protocol(ping);
    let got = match server_protocol {
        Some(proto) => format!("protocol {proto}"),
        None => "no protocol".to_string(),
    };
    let client_cmd = self_command().unwrap_or_else(|_| vec!["vibest".to_string()]);
    let self_desc = format!("vibest {VERSION} ({})", quoted_argv(&client_cmd));
    let raw_by_hand = stop_by_hand(socket, ping_pid(ping));
    let by_hand = raw_by_hand
        .strip_prefix("To replace it, ")
        .unwrap_or(&raw_by_hand);
    let server_ver = if ping.version.is_empty() {
        "unknown"
    } else {
        ping.version.as_str()
    };
    let server_desc = described(ping);

    let detail = if server_protocol.is_some_and(|proto| proto > PROTOCOL) {
        format!(
            "{self_desc} speaks protocol {PROTOCOL}, older than {server_desc} on {}, which speaks {got}. Run {MISMATCH_ACTION} (again, if this was {MISMATCH_ACTION}): the newest vibest finishes the update and restarts the agents still on the old integration. To keep vibest {VERSION} instead (`vibest server restart` cannot, as vibestd refuses this older protocol): {by_hand}.",
            socket.display()
        )
    } else {
        let server_proto = server_protocol.unwrap_or(0);
        let mismatch = if PROTOCOL > server_proto {
            format!("vibestd is older ({server_ver}); run {MISMATCH_ACTION}")
        } else {
            format!(
                "this agent runs vibest {VERSION} (protocol {PROTOCOL}), vibestd runs {server_ver} (protocol {server_proto}); run {MISMATCH_ACTION} to restart this agent on it"
            )
        };
        format!(
            "{mismatch}. {server_desc} on {} speaks {got}; {self_desc} speaks protocol {PROTOCOL}. If `vibest server restart` cannot replace it: {by_hand}. A package-version difference alone does not require a restart.",
            socket.display()
        )
    };

    format!("IncompatibleServer: {detail}")
}

fn probe_ping_result(socket: &Path) -> Option<PingResult> {
    let value = probe(
        socket,
        "/api/daemon/ping",
        CallerHeaders::protocol_only(),
        PING_PROBE_TIMEOUT,
    )?;
    serde_json::from_value(value).ok()
}

fn incompatible_server_from_body(socket: &Path, body: Option<&Map<String, Value>>) -> String {
    let fallback_version = body
        .and_then(|obj| obj.get("version"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let fallback_protocol = body
        .and_then(|obj| obj.get("protocol"))
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok());
    let ping = probe_ping_result(socket).unwrap_or(PingResult {
        capabilities: None,
        command: None,
        instance: None,
        machine_kind: None,
        pid: None,
        protocol: fallback_protocol.map(f64::from),
        runtimes: None,
        started_at: None,
        update: None,
        version: fallback_version.to_string(),
    });
    format_incompatible_server(socket, &ping)
}

pub async fn ensure_server_async(
    socket: &Path,
    is_agent: bool,
) -> Result<PingResult, ServerConnectError> {
    let probe_client =
        Client::unix(socket).map_err(|error| ServerConnectError(error.to_string()))?;
    match probe_client.ping().await {
        Ok(ping) if ping_matches_protocol(&ping) => return Ok(ping),
        Ok(ping) => {
            return Err(ServerConnectError(format_incompatible_server(
                socket, &ping,
            )));
        }
        Err(error) if error.status().is_some() => {
            return Err(ServerConnectError(error.to_string()));
        }
        Err(_) => {}
    }

    if is_agent {
        return Err(ServerConnectError(server_unreachable_for_agent(socket)));
    }

    let options =
        ServerOptions::from_env().map_err(|error| ServerConnectError(error.to_string()))?;
    let ping = start_server(&options)
        .await
        .map_err(|error| ServerConnectError(error.to_string()))?;
    if ping_matches_protocol(&ping) {
        Ok(ping)
    } else {
        Err(ServerConnectError(format_incompatible_server(
            socket, &ping,
        )))
    }
}

pub async fn connect_api_async(
    caller: &CallerContext,
) -> Result<(Client, PingResult), ServerConnectError> {
    let socket = socket_path_in(&vibest_home());
    let ping = ensure_server_async(&socket, caller.session_id.is_some()).await?;
    let client = Client::unix_with_headers(&socket, caller.to_api_headers())
        .map_err(|error| ServerConnectError(error.to_string()))?;
    Ok((client, ping))
}

pub async fn await_server_ping_async(client: &Client) -> Option<PingResult> {
    let deadline = Instant::now() + SERVER_START_TIMEOUT;
    loop {
        if let Ok(ping) = client.ping().await {
            return Some(ping);
        }
        let now = Instant::now();
        if now >= deadline {
            return None;
        }
        let remaining = deadline.saturating_duration_since(now);
        tokio::time::sleep(SERVER_POLL_INTERVAL.min(remaining)).await;
    }
}

pub async fn with_requested_on_client_async<T, F, Fut>(
    client: Client,
    ping: PingResult,
    mut f: F,
) -> Result<T, ExitCode>
where
    F: FnMut(Client, PingResult, Option<String>) -> Fut,
    Fut: Future<Output = Result<T, RequestedFailure>>,
{
    let request_id = Uuid::new_v4().to_string();
    let known = ping_has_capability(&ping, capabilities::REQUESTS);

    let first = f(client.clone(), ping, known.then(|| request_id.clone())).await;
    let final_result = match first {
        Ok(value) => Ok(value),
        Err(RequestedFailure::Validation(message)) => Err(RequestedFailure::Validation(message)),
        Err(RequestedFailure::Api(first_error))
            if known && matches!(first_error, ApiError::Http(_)) && !first_error.is_timeout() =>
        {
            let Some(retry_ping) = await_server_ping_async(&client).await else {
                return Err(dispatch_api_error(first_error));
            };
            if !ping_matches_protocol(&retry_ping) {
                let socket = socket_path_in(&vibest_home());
                write_stderr_line(&format_incompatible_server(&socket, &retry_ping));
                return Err(ExitCode::FAILURE);
            }
            if !ping_has_capability(&retry_ping, capabilities::REQUESTS) {
                return Err(dispatch_api_error(first_error));
            }
            f(client, retry_ping, Some(request_id)).await
        }
        Err(other) => Err(other),
    };

    final_result.map_err(|failure| match failure {
        RequestedFailure::Validation(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
        RequestedFailure::Api(error) => dispatch_api_error(error),
    })
}

pub async fn with_requested_async<T, F, Fut>(caller: &CallerContext, f: F) -> Result<T, ExitCode>
where
    F: FnMut(Client, PingResult, Option<String>) -> Fut,
    Fut: Future<Output = Result<T, RequestedFailure>>,
{
    let (client, ping) = connect_api_async(caller)
        .await
        .map_err(dispatch_connect_error)?;
    with_requested_on_client_async(client, ping, f).await
}

pub fn dispatch_connect_error(error: ServerConnectError) -> ExitCode {
    write_stderr_line(&error.0);
    ExitCode::FAILURE
}

pub fn api_error_line(error: ApiError) -> String {
    if !error.is_protocol_rejected() {
        return error.to_string();
    }
    let socket = socket_path_in(&vibest_home());
    let body = match &error {
        ApiError::Tagged(tagged) => Some(&tagged.body),
        _ => None,
    };
    incompatible_server_from_body(&socket, body)
}

pub fn dispatch_api_error(error: ApiError) -> ExitCode {
    write_stderr_line(&api_error_line(error));
    ExitCode::FAILURE
}

pub fn request_json(method: Method, route: &str, body: Option<&Value>) -> Result<Value, String> {
    let caller = CallerContext::from_env()
        .ok_or_else(|| "IoError: could not determine current directory".to_string())?;
    block_on(async {
        let (client, _) = connect_api_async(&caller).await.map_err(|error| error.0)?;
        let value = client
            .call(method, route, &[], body)
            .await
            .map_err(api_error_line)?;
        Ok(value.unwrap_or_default())
    })
}

pub fn execute_json<F>(method: Method, route: &str, body: Option<&Value>, handle: F) -> ExitCode
where
    F: FnOnce(Value) -> Option<()>,
{
    match request_json(method, route, body).map(handle) {
        Ok(Some(())) => ExitCode::SUCCESS,
        Ok(None) => {
            write_stderr_line("InvalidResponse: unexpected response payload");
            ExitCode::FAILURE
        }
        Err(line) => {
            write_stderr_line(&line);
            ExitCode::FAILURE
        }
    }
}

pub fn execute_get_json_line<F>(route: &str, transform: F) -> ExitCode
where
    F: FnOnce(Value) -> Option<Value>,
{
    execute_json(Method::GET, route, None, |value| {
        write_json_line(&transform(value)?)
    })
}

pub fn probe(
    socket: &Path,
    route: &str,
    headers: CallerHeaders,
    timeout: Duration,
) -> Option<Value> {
    let socket = socket.to_path_buf();
    let route = route.to_string();
    thread::spawn(move || {
        block_on(async move {
            Client::unix_with_headers(&socket, headers)
                .ok()?
                .with_timeout(timeout)
                .call(Method::GET, &route, &[], None)
                .await
                .ok()?
        })
    })
    .join()
    .ok()?
}

#[derive(Debug)]
pub enum BridgeError {
    Api(ApiError),
    Custom(String),
}

impl From<ApiError> for BridgeError {
    fn from(error: ApiError) -> Self {
        Self::Api(error)
    }
}

pub fn print_json<T: Serialize>(value: &T) -> Result<ExitCode, BridgeError> {
    let encoded = serde_json::to_string(value)
        .map_err(|error| BridgeError::Custom(format!("InvalidResponse: {error}")))?;
    write_stdout_line(&encoded);
    Ok(ExitCode::SUCCESS)
}

pub fn write_transformed_json<F>(value: Value, transform: F) -> Result<ExitCode, BridgeError>
where
    F: FnOnce(Value) -> Option<Value>,
{
    let transformed = transform(value).ok_or_else(|| {
        BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
    })?;
    print_json(&transformed)
}

pub fn run_vibest<F, Fut>(action: F) -> ExitCode
where
    F: FnOnce(Client, PingResult) -> Fut,
    Fut: Future<Output = Result<ExitCode, BridgeError>>,
{
    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };
    run_vibest_with_headers(caller.to_api_headers(), caller.session_id.is_none(), action)
}

pub fn run_vibest_with_headers<F, Fut>(
    headers: CallerHeaders,
    allow_start: bool,
    action: F,
) -> ExitCode
where
    F: FnOnce(Client, PingResult) -> Fut,
    Fut: Future<Output = Result<ExitCode, BridgeError>>,
{
    let socket = socket_path_in(&vibest_home());
    let result = block_on(async move {
        let ping = ensure_server_async(&socket, !allow_start)
            .await
            .map_err(|error| BridgeError::Custom(error.0))?;
        let client = Client::unix_with_headers(&socket, headers)?;
        action(client, ping).await
    });
    match result {
        Ok(code) => code,
        Err(BridgeError::Custom(message)) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
        Err(BridgeError::Api(error)) => dispatch_api_error(error),
    }
}

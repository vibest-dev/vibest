use std::future::Future;
use std::path::Path;
use std::process::ExitCode;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{Map, Value};
use uuid::Uuid;
use vibest_api::types::{PROTOCOL, PingResult, capabilities};
use vibest_api::{
    ApiError, CallerHeaders, Client, DEFAULT_TIMEOUT, Method, SERVER_POLL_INTERVAL,
    SERVER_START_TIMEOUT, ServerOptions, socket_path_in, start_server, vibest_home,
};
use vibest_sock::{Method as SockMethod, RequestError, Response as SockResponse, set_header};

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
    let response = vibest_sock::get(socket, "/api/daemon/ping", &[], PING_PROBE_TIMEOUT).ok()?;
    if !response.is_success() {
        return None;
    }
    serde_json::from_slice::<PingResult>(&response.body).ok()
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
        generation: None,
        remote: None,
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
    if let Ok(ping) = probe_client.ping().await {
        return if ping_matches_protocol(&ping) {
            Ok(ping)
        } else {
            Err(ServerConnectError(format_incompatible_server(
                socket, &ping,
            )))
        };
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

fn transport_failure(error: &(dyn std::error::Error + 'static)) -> String {
    let mut source = error.source();
    while let Some(cause) = source {
        if let Some(io) = cause.downcast_ref::<std::io::Error>() {
            let code = match io.kind() {
                std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::UnexpectedEof => {
                    "ECONNRESET"
                }
                std::io::ErrorKind::ConnectionAborted => "ECONNABORTED",
                std::io::ErrorKind::BrokenPipe => "EPIPE",
                std::io::ErrorKind::PermissionDenied => "EACCES",
                std::io::ErrorKind::InvalidInput => "EINVAL",
                _ => "EIO",
            };
            return format!("{code}: {io}");
        }
        source = cause.source();
    }
    "ECONNRESET: socket hang up".to_string()
}

pub fn api_error_line(error: ApiError) -> String {
    let socket = socket_path_in(&vibest_home());
    if error.is_connect_error() {
        return format!(
            "ServerUnavailable: vibestd did not answer on {}",
            socket.display()
        );
    }
    match &error {
        ApiError::Http(http) if http.is_timeout() => {
            return "Timeout: request timed out".to_string();
        }
        ApiError::Http(http) => return transport_failure(http),
        _ if !error.is_protocol_rejected() => return error.to_string(),
        _ => {}
    }
    let body = match &error {
        ApiError::Tagged(tagged) => Some(&tagged.body),
        _ => None,
    };
    incompatible_server_from_body(&socket, body)
}

pub const MALFORMED_RESPONSE: &str = "InvalidResponse: malformed JSON response";

fn http_status_line(status: u16, body: &str) -> String {
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|value| value.get("message")?.as_str().map(str::to_owned))
        .filter(|message| !message.is_empty());
    match (message, body.trim()) {
        (Some(message), _) => format!("HTTP {status}: {message}"),
        (None, "") => format!("HTTP {status}"),
        (None, text) => format!("HTTP {status}: {text}"),
    }
}

pub fn raw_error_line(error: ApiError) -> String {
    match error {
        ApiError::Decode { .. } => MALFORMED_RESPONSE.to_string(),
        ApiError::Status {
            status, ref body, ..
        } if !error.is_protocol_rejected() => http_status_line(status, body),
        other => api_error_line(other),
    }
}

pub fn dispatch_api_error(error: ApiError) -> ExitCode {
    write_stderr_line(&api_error_line(error));
    ExitCode::FAILURE
}

fn sock_method(method: &Method) -> SockMethod {
    match method.as_str() {
        "POST" => SockMethod::Post,
        "PUT" => SockMethod::Put,
        "PATCH" => SockMethod::Patch,
        "DELETE" => SockMethod::Delete,
        _ => SockMethod::Get,
    }
}

fn send_socket_request(
    socket: &Path,
    caller: &CallerContext,
    method: &Method,
    route: &str,
    body: Option<&[u8]>,
) -> Result<SockResponse, RequestError> {
    let mut headers = caller.to_headers();
    if body.is_some() {
        set_header(
            &mut headers,
            "content-type".to_string(),
            "application/json".to_string(),
        );
    }
    vibest_sock::request(
        socket,
        sock_method(method),
        route,
        &headers,
        body.unwrap_or_default(),
        DEFAULT_TIMEOUT,
    )
}

fn request_error_line(error: RequestError, socket: &Path) -> String {
    match error {
        RequestError::Unreachable { .. } => format!(
            "ServerUnavailable: vibestd did not answer on {}",
            socket.display()
        ),
        RequestError::Timeout => "Timeout: request timed out".to_string(),
        RequestError::Io { code, message } => format!("{code}: {message}"),
        RequestError::InvalidResponse(detail) => format!("InvalidResponse: {detail}"),
    }
}

fn answered(sent: Result<SockResponse, RequestError>, socket: &Path) -> Result<Vec<u8>, String> {
    let response = sent.map_err(|error| request_error_line(error, socket))?;
    if response.is_success() {
        return Ok(response.body);
    }
    Err(raw_error_line(ApiError::from_error_response(
        response.status,
        &response.body,
    )))
}

pub fn socket_request(
    caller: &CallerContext,
    method: &Method,
    route: &str,
) -> Result<SockResponse, RequestError> {
    send_socket_request(&socket_path_in(&vibest_home()), caller, method, route, None)
}

pub fn request_at(caller: &CallerContext, method: Method, route: &str) -> Result<Vec<u8>, String> {
    let socket = socket_path_in(&vibest_home());
    answered(
        send_socket_request(&socket, caller, &method, route, None),
        &socket,
    )
}

async fn answer_autostart(
    caller: &CallerContext,
    method: Method,
    route: &str,
    body: Option<&Value>,
) -> Result<Vec<u8>, String> {
    let payload = body
        .map(serde_json::to_vec)
        .transpose()
        .map_err(|error| format!("InvalidRequest: {error}"))?;
    let socket = socket_path_in(&vibest_home());
    let send = || send_socket_request(&socket, caller, &method, route, payload.as_deref());
    let sent = match send() {
        Err(RequestError::Unreachable { .. }) => {
            ensure_server_async(&socket, caller.session_id.is_some())
                .await
                .map_err(|error| error.0)?;
            send()
        }
        sent => sent,
    };
    answered(sent, &socket)
}

pub async fn call_autostart(
    caller: &CallerContext,
    method: Method,
    route: &str,
    body: Option<&Value>,
) -> Result<Option<Value>, String> {
    let bytes = answer_autostart(caller, method, route, body).await?;
    if bytes.is_empty() {
        return Ok(None);
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| MALFORMED_RESPONSE.to_string())
}

pub async fn call_ignoring_answer(
    caller: &CallerContext,
    method: Method,
    route: &str,
    body: Option<&Value>,
) -> Result<(), String> {
    answer_autostart(caller, method, route, body)
        .await
        .map(|_| ())
}

fn request_answer(
    method: Method,
    route: &str,
    body: Option<&Value>,
) -> Result<Option<Value>, String> {
    let caller = CallerContext::from_env()
        .ok_or_else(|| "IoError: could not determine current directory".to_string())?;
    block_on(call_autostart(&caller, method, route, body))
}

pub fn request_json(method: Method, route: &str, body: Option<&Value>) -> Result<Value, String> {
    request_answer(method, route, body).map(Option::unwrap_or_default)
}

pub fn execute_json<F>(method: Method, route: &str, body: Option<&Value>, handle: F) -> ExitCode
where
    F: FnOnce(Value) -> Option<()>,
{
    let answer = request_answer(method, route, body)
        .and_then(|value| value.ok_or_else(|| MALFORMED_RESPONSE.to_string()));
    match answer.map(handle) {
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
    let result = block_on(async move {
        let socket = socket_path_in(&vibest_home());
        let probe = Client::unix(&socket)?;
        let ping = match probe.ping().await {
            Ok(ping) => ping,
            Err(_) if !allow_start => {
                return Err(BridgeError::Api(ApiError::ServerUnavailable {
                    message: format!(
                        "vibestd is unreachable on {} (not running, or this process may not connect to its socket); ask the user to check it, or to run: vibest server start",
                        socket.display()
                    ),
                    socket,
                    exited: false,
                }));
            }
            Err(_) => vibest_api::ensure_server(&ServerOptions::from_env()?).await?,
        };
        if !ping_matches_protocol(&ping) {
            return Err(BridgeError::Custom(format_incompatible_server(
                &socket, &ping,
            )));
        }
        action(probe.with_headers(headers), ping).await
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_response_reports_incompatible_server_on_426_and_409_protocol_rejected() {
        let missing_sock = Path::new("/tmp/vibest-nonexistent-protocol-test.sock");
        let r426 = incompatible_server_from_body(
            missing_sock,
            serde_json::from_str::<Value>(
                r#"{"protocol":1,"version":"0.0.1","message":"upgrade"}"#,
            )
            .ok()
            .as_ref()
            .and_then(Value::as_object),
        );
        let stderr_line = r426;
        assert!(stderr_line.starts_with("IncompatibleServer: "));
        assert!(stderr_line.contains("0.0.1"));
        assert!(stderr_line.contains("vibest update"));

        let r409 = incompatible_server_from_body(missing_sock, serde_json::from_str::<Value>(r#"{"_tag":"ProtocolRejected","protocol":999,"version":"9.9.9","message":"mismatch","action":"vibest update","method":"session.send","callerProtocol":"20"}"#).ok().as_ref().and_then(Value::as_object));
        let stderr_line = r409;
        assert!(stderr_line.starts_with("IncompatibleServer: "));
        assert!(stderr_line.contains("9.9.9"));
        assert!(stderr_line.contains("protocol 999"));
        assert!(stderr_line.contains("vibest update"));
    }

    #[test]
    fn classify_response_formats_direct_and_computed_tagged_errors() {
        let cases = [
            (
                404,
                r#"{"_tag":"NoSuchSession","id":"ses_1","message":"no session ses_1"}"#,
                "NoSuchSession: no session ses_1",
            ),
            (
                422,
                r#"{"_tag":"NotInRepository","path":"/tmp/plain"}"#,
                "NotInRepository: /tmp/plain is not inside a git repository",
            ),
            (
                409,
                r#"{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}"#,
                "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id",
            ),
            (
                404,
                r#"{"_tag":"UnknownMachine","machine":"box","machines":[],"message":"unknown machine \"box\"; none is added (vibest machine add)"}"#,
                "UnknownMachine: unknown machine \"box\"; none is added (vibest machine add)",
            ),
            (
                404,
                r#"{"_tag":"UnknownMachine","machine":"box","machines":["mini","studio"],"message":"unknown machine \"box\"; machines: mini, studio"}"#,
                "UnknownMachine: unknown machine \"box\"; machines: mini, studio",
            ),
            (
                404,
                r#"{"_tag":"NoSuchIssue","ref":"I-9"}"#,
                "NoSuchIssue: no issue I-9 in this project",
            ),
            (
                409,
                r#"{"_tag":"AmbiguousIssue","prefix":"iss_a","matches":["iss_a1","iss_a2"]}"#,
                "AmbiguousIssue: iss_a matches iss_a1, iss_a2; retry with more characters of the issue id",
            ),
            (
                404,
                r#"{"_tag":"NoSuchAttention","ref":"att_1"}"#,
                "NoSuchAttention: no attention item att_1 in this project",
            ),
            (
                409,
                r#"{"_tag":"AmbiguousAttention","prefix":"att_a","matches":["att_a1","att_a2"]}"#,
                "AmbiguousAttention: att_a matches att_a1, att_a2; retry with more characters of the attention id",
            ),
            (
                404,
                r#"{"_tag":"NoSuchProject","project":"/tmp/missing"}"#,
                "NoSuchProject: no project /tmp/missing on this machine",
            ),
            (
                503,
                r#"{"_tag":"DaemonStopping","method":"session.send"}"#,
                "DaemonStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest server status)",
            ),
            (
                422,
                r#"{"_tag":"NoCallingSession"}"#,
                "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal",
            ),
        ];
        for (status, body, expected) in cases {
            assert_eq!(
                raw_error_line(ApiError::from_error_response(status, body.as_bytes())),
                expected
            );
        }
    }

    #[test]
    fn classify_response_formats_unknown_tags_and_http_errors() {
        for (status, body, expected) in [
            (400, r#"{"_tag":"FutureError","code":123}"#, "FutureError"),
            (
                500,
                r#"{"message":"internal boom"}"#,
                "HTTP 500: internal boom",
            ),
            (502, "bad gateway\n", "HTTP 502: bad gateway"),
            (500, "", "HTTP 500"),
        ] {
            assert_eq!(
                raw_error_line(ApiError::from_error_response(status, body.as_bytes())),
                expected
            );
        }
    }
}

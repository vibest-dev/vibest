use std::future::Future;
use std::path::Path;
use std::process::ExitCode;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{Map, Value};
use uuid::Uuid;
pub use vibest_api::error::format_tagged_error_message;
use vibest_api::{
    ApiError, Client, DAEMON_POLL_INTERVAL, DAEMON_START_TIMEOUT, DaemonOptions, start_daemon,
};
use vibest_api_types::{PROTOCOL, PingResult, capabilities};
use vibest_sock::{
    Method, RequestError, Response, get, request, set_header, socket_path_in, vibest_home,
};

use crate::VERSION;
use crate::caller::CallerContext;
use crate::commands::daemon::{
    described, ping_pid, ping_protocol, quoted_argv, self_command, stop_by_hand,
};
pub use crate::{write_stderr_line, write_stdout_line};

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);
const PING_PROBE_TIMEOUT: Duration = Duration::from_secs(1);
const MISMATCH_ACTION: &str = "vibest update";

#[derive(Debug)]
pub enum DispatchOutcome {
    Exit(ExitCode),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RpcOutcome {
    Success(Response),
    ApiFailure { stderr_line: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DaemonConnectError(pub String);

#[derive(Debug)]
pub enum RequestedFailure {
    Api(ApiError),
    Validation(String),
}

pub fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("build tokio current-thread runtime")
        .block_on(future)
}

pub fn write_json_line(value: &Value) -> Option<()> {
    let encoded = serde_json::to_string(value).ok()?;
    write_stdout_line(&encoded);
    Some(())
}

pub fn write_serialized_json<T: Serialize>(value: &T) -> DispatchOutcome {
    let Ok(encoded) = serde_json::to_string(value) else {
        write_stderr_line("InvalidResponse: failed to encode output");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    write_stdout_line(&encoded);
    DispatchOutcome::Exit(ExitCode::SUCCESS)
}

pub fn expect_object(value: Value) -> Option<Value> {
    value.is_object().then_some(value)
}

pub fn expect_array(value: Value) -> Option<Value> {
    value.is_array().then_some(value)
}

pub fn daemon_unreachable_for_agent(socket: &Path) -> String {
    format!(
        "DaemonUnavailable: vibestd is unreachable on {} (not running, or this process may not connect to its socket); ask the user to check it, or to run: vibest daemon",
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

pub fn format_incompatible_daemon(
    socket: &Path,
    ping: &PingResult,
    missing: Option<&str>,
) -> String {
    let daemon_protocol = ping_protocol(ping);
    let got = match daemon_protocol {
        Some(proto) => format!("protocol {proto}"),
        None => "no protocol".to_string(),
    };
    let client_cmd = self_command().unwrap_or_else(|_| vec!["vibest".to_string()]);
    let self_desc = format!("vibest {VERSION} ({})", quoted_argv(&client_cmd));
    let raw_by_hand = stop_by_hand(socket, ping_pid(ping));
    let by_hand = raw_by_hand
        .strip_prefix("To replace it, ")
        .unwrap_or(&raw_by_hand);
    let daemon_ver = if ping.version.is_empty() {
        "unknown"
    } else {
        ping.version.as_str()
    };
    let daemon_desc = described(ping);

    let detail = if let Some(missing_feature) = missing {
        format!(
            "vibestd is older ({daemon_ver}); run {MISMATCH_ACTION}. {daemon_desc} on {} has no {missing_feature}, which {self_desc} needs. If `vibest daemon restart` cannot replace it: {by_hand}.",
            socket.display()
        )
    } else if daemon_protocol.is_some_and(|proto| proto > PROTOCOL) {
        format!(
            "{self_desc} speaks protocol {PROTOCOL}, older than {daemon_desc} on {}, which speaks {got}. Run {MISMATCH_ACTION} (again, if this was {MISMATCH_ACTION}): the newest vibest finishes the update and restarts the agents still on the old integration. To keep vibest {VERSION} instead (`vibest daemon restart` cannot, as vibestd refuses this older protocol): {by_hand}.",
            socket.display()
        )
    } else {
        let server_proto = daemon_protocol.unwrap_or(0);
        let mismatch = if PROTOCOL > server_proto {
            format!("vibestd is older ({daemon_ver}); run {MISMATCH_ACTION}")
        } else {
            format!(
                "this agent runs vibest {VERSION} (protocol {PROTOCOL}), vibestd runs {daemon_ver} (protocol {server_proto}); run {MISMATCH_ACTION} to restart this agent on it"
            )
        };
        format!(
            "{mismatch}. {daemon_desc} on {} speaks {got}; {self_desc} speaks protocol {PROTOCOL}. If `vibest daemon restart` cannot replace it: {by_hand}. A package-version difference alone does not require a restart.",
            socket.display()
        )
    };

    format!("IncompatibleDaemon: {detail}")
}

fn probe_ping_result(socket: &Path) -> Option<PingResult> {
    let response = get(socket, "/api/daemon/ping", &[], PING_PROBE_TIMEOUT).ok()?;
    if !response.is_success() {
        return None;
    }
    serde_json::from_slice::<PingResult>(&response.body).ok()
}

pub fn incompatible_daemon_from_rejection(
    socket: &Path,
    fallback_version: Option<&str>,
    fallback_protocol: Option<u32>,
) -> String {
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
        version: fallback_version.unwrap_or("").to_string(),
    });
    format_incompatible_daemon(socket, &ping, None)
}

pub async fn ensure_daemon_async(
    socket: &Path,
    is_agent: bool,
) -> Result<PingResult, DaemonConnectError> {
    let probe_client =
        Client::unix(socket).map_err(|error| DaemonConnectError(error.to_string()))?;
    if let Ok(ping) = probe_client.ping().await {
        return if ping_matches_protocol(&ping) {
            Ok(ping)
        } else {
            Err(DaemonConnectError(format_incompatible_daemon(
                socket, &ping, None,
            )))
        };
    }

    if is_agent {
        return Err(DaemonConnectError(daemon_unreachable_for_agent(socket)));
    }

    let options =
        DaemonOptions::from_env().map_err(|error| DaemonConnectError(error.to_string()))?;
    let ping = start_daemon(&options)
        .await
        .map_err(|error| DaemonConnectError(error.to_string()))?;
    if ping_matches_protocol(&ping) {
        Ok(ping)
    } else {
        Err(DaemonConnectError(format_incompatible_daemon(
            socket, &ping, None,
        )))
    }
}

pub fn ensure_daemon_for_caller(
    socket: &Path,
    is_agent: bool,
) -> Result<PingResult, DaemonConnectError> {
    block_on(ensure_daemon_async(socket, is_agent))
}

pub async fn connect_api_async(
    caller: &CallerContext,
) -> Result<(Client, PingResult), DaemonConnectError> {
    let socket = socket_path_in(&vibest_home());
    let ping = ensure_daemon_async(&socket, caller.session_id.is_some()).await?;
    let client = Client::unix_with_headers(&socket, caller.to_api_headers())
        .map_err(|error| DaemonConnectError(error.to_string()))?;
    Ok((client, ping))
}

pub async fn await_daemon_ping_async(client: &Client) -> Option<PingResult> {
    let deadline = Instant::now() + DAEMON_START_TIMEOUT;
    loop {
        if let Ok(ping) = client.ping().await {
            return Some(ping);
        }
        let now = Instant::now();
        if now >= deadline {
            return None;
        }
        let remaining = deadline.saturating_duration_since(now);
        tokio::time::sleep(DAEMON_POLL_INTERVAL.min(remaining)).await;
    }
}

pub async fn with_requested_on_client_async<T, F, Fut>(
    client: Client,
    ping: PingResult,
    mut f: F,
) -> Result<T, DispatchOutcome>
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
            let Some(retry_ping) = await_daemon_ping_async(&client).await else {
                return Err(dispatch_api_error(first_error));
            };
            if !ping_matches_protocol(&retry_ping) {
                let socket = socket_path_in(&vibest_home());
                write_stderr_line(&format_incompatible_daemon(&socket, &retry_ping, None));
                return Err(DispatchOutcome::Exit(ExitCode::FAILURE));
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
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
        RequestedFailure::Api(error) => dispatch_api_error(error),
    })
}

pub async fn with_requested_async<T, F, Fut>(
    caller: &CallerContext,
    f: F,
) -> Result<T, DispatchOutcome>
where
    F: FnMut(Client, PingResult, Option<String>) -> Fut,
    Fut: Future<Output = Result<T, RequestedFailure>>,
{
    let (client, ping) = connect_api_async(caller)
        .await
        .map_err(dispatch_connect_error)?;
    with_requested_on_client_async(client, ping, f).await
}

pub fn dispatch_connect_error(error: DaemonConnectError) -> DispatchOutcome {
    write_stderr_line(&error.0);
    DispatchOutcome::Exit(ExitCode::FAILURE)
}

pub fn dispatch_api_error(error: ApiError) -> DispatchOutcome {
    if error.is_protocol_rejected() {
        let socket = socket_path_in(&vibest_home());
        let (version, protocol) = match &error {
            ApiError::Tagged(tagged) => (
                tagged.body.get("version").and_then(Value::as_str),
                tagged
                    .body
                    .get("protocol")
                    .and_then(Value::as_u64)
                    .and_then(|v| u32::try_from(v).ok()),
            ),
            _ => (None, None),
        };
        write_stderr_line(&incompatible_daemon_from_rejection(
            &socket, version, protocol,
        ));
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    write_stderr_line(&error.to_string());
    DispatchOutcome::Exit(ExitCode::FAILURE)
}

pub fn format_tagged_error(tag: &str, obj: &Map<String, Value>) -> Option<String> {
    let message = format_tagged_error_message(tag, obj)?;
    Some(format!("{tag}: {message}"))
}

fn fallback_http_error(status: u16, body: &[u8], parsed: Option<&Map<String, Value>>) -> String {
    if let Some(message) = parsed
        .and_then(|obj| obj.get("message"))
        .and_then(Value::as_str)
        .filter(|message| !message.is_empty())
    {
        return format!("HTTP {status}: {message}");
    }
    let body_text = String::from_utf8_lossy(body);
    let trimmed = body_text.trim();
    if trimmed.is_empty() {
        format!("HTTP {status}")
    } else {
        format!("HTTP {status}: {trimmed}")
    }
}

pub fn classify_response(response: Response, socket: &Path) -> RpcOutcome {
    if response.is_success() {
        return RpcOutcome::Success(response);
    }
    let parsed = serde_json::from_slice::<Value>(&response.body)
        .ok()
        .and_then(|value| match value {
            Value::Object(obj) => Some(obj),
            _ => None,
        });
    if response.status == 426 {
        let version = parsed
            .as_ref()
            .and_then(|obj| obj.get("version"))
            .and_then(Value::as_str);
        let protocol = parsed
            .as_ref()
            .and_then(|obj| obj.get("protocol"))
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok());
        return RpcOutcome::ApiFailure {
            stderr_line: incompatible_daemon_from_rejection(socket, version, protocol),
        };
    }
    if let Some(ref obj) = parsed
        && let Some(tag) = obj.get("_tag").and_then(Value::as_str)
    {
        if response.status == 409 && tag == "ProtocolRejected" {
            let version = obj.get("version").and_then(Value::as_str);
            let protocol = obj
                .get("protocol")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            return RpcOutcome::ApiFailure {
                stderr_line: incompatible_daemon_from_rejection(socket, version, protocol),
            };
        }
        if let Some(stderr_line) = format_tagged_error(tag, obj) {
            return RpcOutcome::ApiFailure { stderr_line };
        }
        return RpcOutcome::ApiFailure {
            stderr_line: tag.to_string(),
        };
    }
    RpcOutcome::ApiFailure {
        stderr_line: fallback_http_error(response.status, &response.body, parsed.as_ref()),
    }
}

pub fn classify_request_error(error: RequestError, socket: &Path) -> RpcOutcome {
    match error {
        RequestError::Unreachable { .. } => RpcOutcome::ApiFailure {
            stderr_line: format!(
                "DaemonUnavailable: vibestd did not answer on {}",
                socket.display()
            ),
        },
        RequestError::Timeout => RpcOutcome::ApiFailure {
            stderr_line: "Timeout: request timed out".to_string(),
        },
        RequestError::Io { code, message } => RpcOutcome::ApiFailure {
            stderr_line: format!("{code}: {message}"),
        },
        RequestError::InvalidResponse(detail) => RpcOutcome::ApiFailure {
            stderr_line: format!("InvalidResponse: {detail}"),
        },
    }
}

fn send_socket_request(
    socket_path: &Path,
    method: Method,
    headers: &[(String, String)],
    route: &str,
    body: Option<&[u8]>,
    timeout: Duration,
) -> Result<Response, RequestError> {
    let mut request_headers = headers.to_vec();
    let payload = match body {
        Some(bytes) => {
            set_header(
                &mut request_headers,
                "content-type".to_string(),
                "application/json".to_string(),
            );
            bytes
        }
        None => &[],
    };
    request(
        socket_path,
        method,
        route,
        &request_headers,
        payload,
        timeout,
    )
}

pub fn request_at(
    socket_path: &Path,
    method: Method,
    headers: &[(String, String)],
    route: &str,
    body: Option<&[u8]>,
    timeout: Duration,
) -> RpcOutcome {
    match send_socket_request(socket_path, method, headers, route, body, timeout) {
        Ok(response) => classify_response(response, socket_path),
        Err(error) => classify_request_error(error, socket_path),
    }
}

pub fn request_json(method: Method, route: &str, body: Option<&Value>) -> RpcOutcome {
    let Some(caller) = CallerContext::from_env() else {
        return RpcOutcome::ApiFailure {
            stderr_line: "IoError: could not determine current directory".to_string(),
        };
    };
    let encoded = match body {
        Some(value) => match serde_json::to_vec(value) {
            Ok(bytes) => Some(bytes),
            Err(error) => {
                return RpcOutcome::ApiFailure {
                    stderr_line: format!("InvalidRequest: {error}"),
                };
            }
        },
        None => None,
    };
    let socket = socket_path_in(&vibest_home());
    let headers = caller.to_headers();
    match send_socket_request(
        &socket,
        method,
        &headers,
        route,
        encoded.as_deref(),
        DEFAULT_TIMEOUT,
    ) {
        Ok(response) => classify_response(response, &socket),
        Err(RequestError::Unreachable { .. }) => {
            match ensure_daemon_for_caller(&socket, caller.session_id.is_some()) {
                Ok(_ping) => match send_socket_request(
                    &socket,
                    method,
                    &headers,
                    route,
                    encoded.as_deref(),
                    DEFAULT_TIMEOUT,
                ) {
                    Ok(response) => classify_response(response, &socket),
                    Err(error) => classify_request_error(error, &socket),
                },
                Err(DaemonConnectError(stderr_line)) => RpcOutcome::ApiFailure { stderr_line },
            }
        }
        Err(error) => classify_request_error(error, &socket),
    }
}

pub fn dispatch_json_outcome<F>(outcome: RpcOutcome, handle: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    match outcome {
        RpcOutcome::Success(response) => {
            let Ok(value) = serde_json::from_slice::<Value>(&response.body) else {
                write_stderr_line("InvalidResponse: malformed JSON response");
                return DispatchOutcome::Exit(ExitCode::FAILURE);
            };
            match handle(value) {
                Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
                None => {
                    write_stderr_line("InvalidResponse: unexpected response payload");
                    DispatchOutcome::Exit(ExitCode::FAILURE)
                }
            }
        }
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

pub fn execute_json<F>(
    method: Method,
    route: &str,
    body: Option<&Value>,
    handle: F,
) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    dispatch_json_outcome(request_json(method, route, body), handle)
}

pub fn execute_get_json<F>(route: &str, handle: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    execute_json(Method::Get, route, None, handle)
}

pub fn execute_get_json_line<F>(route: &str, transform: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<Value>,
{
    execute_get_json(route, |value| write_json_line(&transform(value)?))
}

pub fn execute_post_json_line<F>(route: &str, body: Option<&Value>, transform: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<Value>,
{
    execute_json(Method::Post, route, body, |value| {
        write_json_line(&transform(value)?)
    })
}

pub fn execute_mutating_json_line<F>(
    method: Method,
    route: &str,
    payload: &Value,
    validate: F,
) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<Value>,
{
    execute_json(method, route, Some(payload), |value| {
        write_json_line(&validate(value)?)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn response(status: u16, body: &str) -> Response {
        Response {
            status,
            headers: Vec::new(),
            body: body.as_bytes().to_vec(),
        }
    }

    #[test]
    fn classify_response_reports_incompatible_daemon_on_426_and_409_protocol_rejected() {
        let missing_sock = Path::new("/tmp/vibest-nonexistent-protocol-test.sock");
        let r426 = classify_response(
            response(
                426,
                r#"{"protocol":1,"version":"0.0.1","message":"upgrade"}"#,
            ),
            missing_sock,
        );
        match r426 {
            RpcOutcome::ApiFailure { stderr_line } => {
                assert!(stderr_line.starts_with("IncompatibleDaemon: "));
                assert!(stderr_line.contains("0.0.1"));
                assert!(stderr_line.contains("vibest update"));
            }
            other => panic!("expected ApiFailure, got {other:?}"),
        }

        let r409 = classify_response(
            response(
                409,
                r#"{"_tag":"ProtocolRejected","protocol":999,"version":"9.9.9","message":"mismatch","action":"vibest update","method":"session.send","callerProtocol":"20"}"#,
            ),
            missing_sock,
        );
        match r409 {
            RpcOutcome::ApiFailure { stderr_line } => {
                assert!(stderr_line.starts_with("IncompatibleDaemon: "));
                assert!(stderr_line.contains("9.9.9"));
                assert!(stderr_line.contains("protocol 999"));
                assert!(stderr_line.contains("vibest update"));
            }
            other => panic!("expected ApiFailure, got {other:?}"),
        }
    }

    #[test]
    fn classify_response_formats_direct_and_computed_tagged_errors() {
        let sock = Path::new("/tmp/vibest-test.sock");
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
                r#"{"_tag":"UnknownMachine","machine":"box","machines":[]}"#,
                "UnknownMachine: unknown machine \"box\"; none is added (vibest machine add)",
            ),
            (
                404,
                r#"{"_tag":"UnknownMachine","machine":"box","machines":["mini","studio"]}"#,
                "UnknownMachine: unknown machine \"box\"; machines: mini, studio",
            ),
            (
                404,
                r#"{"_tag":"NoSuchTask","ref":"T-9"}"#,
                "NoSuchTask: no task T-9 in this project",
            ),
            (
                409,
                r#"{"_tag":"AmbiguousTask","prefix":"tsk_a","matches":["tsk_a1","tsk_a2"]}"#,
                "AmbiguousTask: tsk_a matches tsk_a1, tsk_a2; retry with more characters of the task id",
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
                "DaemonStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest status)",
            ),
            (
                422,
                r#"{"_tag":"NoCallingSession"}"#,
                "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal",
            ),
        ];
        for (status, body, expected) in cases {
            assert_eq!(
                classify_response(response(status, body), sock),
                RpcOutcome::ApiFailure {
                    stderr_line: expected.to_string(),
                }
            );
        }
    }

    #[test]
    fn classify_response_formats_unknown_tags_and_http_errors() {
        let sock = Path::new("/tmp/vibest-test.sock");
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
                classify_response(response(status, body), sock),
                RpcOutcome::ApiFailure {
                    stderr_line: expected.to_string(),
                }
            );
        }
    }
}

use std::io::{self, Write};
use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{Map, Value};
use vibest_sock::{
    Method, RequestError, Response, get, request, set_header, socket_path_in, vibest_home,
};

use crate::caller::CallerContext;

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug)]
pub enum DispatchOutcome {
    Exit(ExitCode),
    FallbackToBun,
    FallbackToBunWithStdin(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RpcOutcome {
    Success(Response),
    ApiFailure { stderr_line: String },
    FallbackToBun,
}

pub fn write_stderr_line(message: &str) {
    let mut stderr = io::stderr().lock();
    let _ = stderr.write_all(message.as_bytes());
    let _ = stderr.write_all(b"\n");
}

pub fn write_stdout_line(text: &str) {
    let mut stdout = io::stdout().lock();
    let _ = stdout.write_all(text.as_bytes());
    let _ = stdout.write_all(b"\n");
}

pub fn write_json_line(value: &Value) -> Option<()> {
    let encoded = serde_json::to_string(value).ok()?;
    write_stdout_line(&encoded);
    Some(())
}

fn string_array(obj: &Map<String, Value>, key: &str) -> Option<Vec<String>> {
    let items = obj.get(key)?.as_array()?;
    items
        .iter()
        .map(|item| item.as_str().map(str::to_owned))
        .collect()
}

pub fn format_tagged_error(tag: &str, obj: &Map<String, Value>) -> Option<String> {
    match tag {
        "NotInRepository" => {
            let path = obj.get("path")?.as_str()?;
            Some(format!(
                "NotInRepository: {path} is not inside a git repository"
            ))
        }
        "AmbiguousSession" => {
            let prefix = obj.get("prefix")?.as_str()?;
            let matches = string_array(obj, "matches")?;
            Some(format!(
                "AmbiguousSession: {prefix} matches {}; retry with more characters of the session id",
                matches.join(", ")
            ))
        }
        "UnknownMachine" => {
            let machine = obj.get("machine")?.as_str()?;
            let machines = string_array(obj, "machines")?;
            let quoted = serde_json::to_string(machine).ok()?;
            let known = if machines.is_empty() {
                "none is added (vibest machine add)".to_string()
            } else {
                format!("machines: {}", machines.join(", "))
            };
            Some(format!("UnknownMachine: unknown machine {quoted}; {known}"))
        }
        "DaemonStopping" => {
            let method = obj.get("method")?.as_str()?;
            Some(format!(
                "DaemonStopping: vibestd is stopping to be replaced; {method} was not run and nothing was recorded. Run it again once vibestd is back (vibest status)"
            ))
        }
        _ => {
            let message = obj.get("message")?.as_str()?;
            if message.is_empty() {
                None
            } else {
                Some(format!("{tag}: {message}"))
            }
        }
    }
}

pub fn classify_response(response: Response) -> RpcOutcome {
    if response.is_success() {
        return RpcOutcome::Success(response);
    }
    if response.status == 426 {
        return RpcOutcome::FallbackToBun;
    }
    let Ok(Value::Object(obj)) = serde_json::from_slice::<Value>(&response.body) else {
        return RpcOutcome::FallbackToBun;
    };
    let Some(tag) = obj.get("_tag").and_then(Value::as_str) else {
        return RpcOutcome::FallbackToBun;
    };
    if tag == "ProtocolRejected" {
        return RpcOutcome::FallbackToBun;
    }
    match format_tagged_error(tag, &obj) {
        Some(stderr_line) => RpcOutcome::ApiFailure { stderr_line },
        None => RpcOutcome::FallbackToBun,
    }
}

pub fn get_at(
    socket_path: &Path,
    headers: &[(String, String)],
    route: &str,
    timeout: Duration,
) -> RpcOutcome {
    match get(socket_path, route, headers, timeout) {
        Ok(response) => classify_response(response),
        Err(RequestError::Timeout) => RpcOutcome::ApiFailure {
            stderr_line: "Timeout: request timed out".to_string(),
        },
        Err(
            RequestError::Unreachable { .. }
            | RequestError::Io { .. }
            | RequestError::InvalidResponse(_),
        ) => RpcOutcome::FallbackToBun,
    }
}

pub fn get_json(route: &str) -> RpcOutcome {
    let Some(caller) = CallerContext::from_env() else {
        return RpcOutcome::FallbackToBun;
    };
    let socket = socket_path_in(&vibest_home());
    let headers = caller.to_headers();
    get_at(&socket, &headers, route, DEFAULT_TIMEOUT)
}

pub fn execute_get_json<F>(route: &str, handle: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    match get_json(route) {
        RpcOutcome::Success(response) => {
            let Ok(value) = serde_json::from_slice::<Value>(&response.body) else {
                return DispatchOutcome::FallbackToBun;
            };
            match handle(value) {
                Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
                None => DispatchOutcome::FallbackToBun,
            }
        }
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
        RpcOutcome::FallbackToBun => DispatchOutcome::FallbackToBun,
    }
}

pub fn execute_get_json_line<F>(route: &str, transform: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<Value>,
{
    execute_get_json(route, |value| write_json_line(&transform(value)?))
}

pub fn classify_mutating_response(response: Response) -> RpcOutcome {
    if response.is_success() {
        return RpcOutcome::Success(response);
    }
    if response.status == 426 {
        return RpcOutcome::FallbackToBun;
    }
    if let Ok(Value::Object(obj)) = serde_json::from_slice::<Value>(&response.body) {
        if let Some(tag) = obj.get("_tag").and_then(Value::as_str) {
            if response.status == 409 && tag == "ProtocolRejected" {
                return RpcOutcome::FallbackToBun;
            }
            let stderr_line = format_tagged_error(tag, &obj).unwrap_or_else(|| tag.to_string());
            return RpcOutcome::ApiFailure { stderr_line };
        }
        if let Some(message) = obj
            .get("message")
            .and_then(Value::as_str)
            .filter(|message| !message.is_empty())
        {
            return RpcOutcome::ApiFailure {
                stderr_line: format!("HTTP {}: {message}", response.status),
            };
        }
    }
    let body_text = String::from_utf8_lossy(&response.body);
    let trimmed = body_text.trim();
    let stderr_line = if trimmed.is_empty() {
        format!("HTTP {}", response.status)
    } else {
        format!("HTTP {}: {trimmed}", response.status)
    };
    RpcOutcome::ApiFailure { stderr_line }
}

pub fn mutate_at(
    socket_path: &Path,
    method: Method,
    headers: &[(String, String)],
    route: &str,
    body: Option<&[u8]>,
    timeout: Duration,
) -> RpcOutcome {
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
    match request(
        socket_path,
        method,
        route,
        &request_headers,
        payload,
        timeout,
    ) {
        Ok(response) => classify_mutating_response(response),
        Err(RequestError::Unreachable { .. }) => RpcOutcome::FallbackToBun,
        Err(RequestError::Timeout) => RpcOutcome::ApiFailure {
            stderr_line: "Timeout: request timed out".to_string(),
        },
        Err(RequestError::Io { code, message }) => RpcOutcome::ApiFailure {
            stderr_line: format!("{code}: {message}"),
        },
        Err(RequestError::InvalidResponse(detail)) => RpcOutcome::ApiFailure {
            stderr_line: format!("InvalidResponse: {detail}"),
        },
    }
}

pub fn post_json(route: &str, body: Option<&Value>) -> RpcOutcome {
    let Some(caller) = CallerContext::from_env() else {
        return RpcOutcome::FallbackToBun;
    };
    let encoded = match body {
        Some(value) => match serde_json::to_vec(value) {
            Ok(bytes) => Some(bytes),
            Err(_) => return RpcOutcome::FallbackToBun,
        },
        None => None,
    };
    let socket = socket_path_in(&vibest_home());
    let headers = caller.to_headers();
    mutate_at(
        &socket,
        Method::Post,
        &headers,
        route,
        encoded.as_deref(),
        DEFAULT_TIMEOUT,
    )
}

pub fn execute_mutating_json<F>(route: &str, body: Option<&Value>, handle: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    match post_json(route, body) {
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
        RpcOutcome::FallbackToBun => DispatchOutcome::FallbackToBun,
    }
}

pub fn execute_mutating_json_line<F>(
    route: &str,
    body: Option<&Value>,
    transform: F,
) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<Value>,
{
    execute_mutating_json(route, body, |value| write_json_line(&transform(value)?))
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
    fn classify_response_falls_back_on_426_and_protocol_rejected() {
        assert_eq!(
            classify_response(response(426, r#"{"message":"upgrade"}"#)),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_response(response(
                409,
                r#"{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"mismatch","action":"vibest update","method":"session.list","callerProtocol":"20"}"#,
            )),
            RpcOutcome::FallbackToBun
        );
    }

    #[test]
    fn classify_response_formats_direct_and_computed_tagged_errors() {
        assert_eq!(
            classify_response(response(
                404,
                r#"{"_tag":"NoSuchSession","id":"ses_1","message":"no session ses_1"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "NoSuchSession: no session ses_1".to_string(),
            }
        );
        assert_eq!(
            classify_response(response(
                422,
                r#"{"_tag":"NotInRepository","path":"/tmp/plain"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "NotInRepository: /tmp/plain is not inside a git repository"
                    .to_string(),
            }
        );
        assert_eq!(
            classify_response(response(
                409,
                r#"{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id".to_string(),
            }
        );
        assert_eq!(
            classify_response(response(
                404,
                r#"{"_tag":"UnknownMachine","machine":"box","machines":[]}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line:
                    "UnknownMachine: unknown machine \"box\"; none is added (vibest machine add)"
                        .to_string(),
            }
        );
        assert_eq!(
            classify_response(response(
                404,
                r#"{"_tag":"UnknownMachine","machine":"box","machines":["mini","studio"]}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "UnknownMachine: unknown machine \"box\"; machines: mini, studio"
                    .to_string(),
            }
        );
    }

    #[test]
    fn classify_response_falls_back_on_non_json_or_unrecognized_errors() {
        assert_eq!(
            classify_response(response(404, "not found")),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_response(response(500, r#"{"error":"boom"}"#)),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_response(response(400, r#"{"_tag":"FutureError","code":123}"#)),
            RpcOutcome::FallbackToBun
        );
    }

    #[test]
    fn classify_mutating_response_falls_back_only_on_426_and_409_protocol_rejected() {
        assert_eq!(
            classify_mutating_response(response(426, r#"{"message":"upgrade"}"#)),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_mutating_response(response(
                409,
                r#"{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"mismatch","action":"vibest update","method":"session.send","callerProtocol":"20"}"#,
            )),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_mutating_response(response(
                503,
                r#"{"_tag":"DaemonStopping","method":"session.send"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "DaemonStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest status)".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(
                403,
                r#"{"_tag":"Forbidden","method":"session.archive","message":"not allowed"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "Forbidden: not allowed".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(400, r#"{"_tag":"FutureError","code":123}"#)),
            RpcOutcome::ApiFailure {
                stderr_line: "FutureError".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(500, r#"{"message":"internal boom"}"#)),
            RpcOutcome::ApiFailure {
                stderr_line: "HTTP 500: internal boom".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(502, "bad gateway\n")),
            RpcOutcome::ApiFailure {
                stderr_line: "HTTP 502: bad gateway".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(500, "")),
            RpcOutcome::ApiFailure {
                stderr_line: "HTTP 500".to_string(),
            }
        );
    }
}

use std::io::{self, Write};
use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{Map, Value};
use vibest_sock::{Method, RequestError, Response, get, request, socket_path_in, vibest_home};

use crate::caller::CallerContext;

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug)]
pub enum DispatchOutcome {
    Exit(ExitCode),
    FallbackToBun,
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
        "NoSuchTask" => {
            let task_ref = obj.get("ref")?.as_str()?;
            Some(format!("NoSuchTask: no task {task_ref} in this project"))
        }
        "AmbiguousTask" => {
            let prefix = obj.get("prefix")?.as_str()?;
            let matches = string_array(obj, "matches")?;
            Some(format!(
                "AmbiguousTask: {prefix} matches {}; retry with more characters of the task id",
                matches.join(", ")
            ))
        }
        "NoSuchAttention" => {
            let att_ref = obj.get("ref")?.as_str()?;
            Some(format!(
                "NoSuchAttention: no attention item {att_ref} in this project"
            ))
        }
        "AmbiguousAttention" => {
            let prefix = obj.get("prefix")?.as_str()?;
            let matches = string_array(obj, "matches")?;
            Some(format!(
                "AmbiguousAttention: {prefix} matches {}; retry with more characters of the attention id",
                matches.join(", ")
            ))
        }
        "NoSuchProject" => {
            let project = obj.get("project")?.as_str()?;
            Some(format!(
                "NoSuchProject: no project {project} on this machine"
            ))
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
    if let Ok(Value::Object(obj)) = serde_json::from_slice::<Value>(&response.body)
        && let Some(tag) = obj.get("_tag").and_then(Value::as_str)
    {
        if response.status == 409 && tag == "ProtocolRejected" {
            return RpcOutcome::FallbackToBun;
        }
        let stderr_line = format_tagged_error(tag, &obj).unwrap_or_else(|| tag.to_string());
        return RpcOutcome::ApiFailure { stderr_line };
    }
    let body = String::from_utf8_lossy(&response.body);
    let detail = body.trim();
    let stderr_line = if detail.is_empty() {
        format!("HTTP {}", response.status)
    } else {
        format!("HTTP {}: {detail}", response.status)
    };
    RpcOutcome::ApiFailure { stderr_line }
}

pub fn send_mutating_at(
    socket_path: &Path,
    method: Method,
    headers: &[(String, String)],
    route: &str,
    body: &[u8],
    timeout: Duration,
) -> RpcOutcome {
    match request(socket_path, method, route, headers, body, timeout) {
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

pub fn execute_mutating_json_line<F>(
    method: Method,
    route: &str,
    payload: &Value,
    validate: F,
) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<Value>,
{
    let Ok(body) = serde_json::to_vec(payload) else {
        return DispatchOutcome::FallbackToBun;
    };
    let Some(caller) = CallerContext::from_env() else {
        return DispatchOutcome::FallbackToBun;
    };
    let socket = socket_path_in(&vibest_home());
    let mut headers = caller.to_headers();
    headers.push(("content-type".to_string(), "application/json".to_string()));
    match send_mutating_at(&socket, method, &headers, route, &body, DEFAULT_TIMEOUT) {
        RpcOutcome::Success(response) => {
            let parsed = serde_json::from_slice::<Value>(&response.body)
                .ok()
                .and_then(validate);
            match parsed.and_then(|value| write_json_line(&value)) {
                Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
                None => {
                    write_stderr_line("InvalidResponse: unexpected response body");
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
    fn classify_mutating_response_never_falls_back_except_426_and_409_protocol_rejected() {
        assert_eq!(
            classify_mutating_response(response(426, r#"{"message":"upgrade"}"#)),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_mutating_response(response(
                409,
                r#"{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"mismatch","action":"vibest update","method":"task.create","callerProtocol":"20"}"#,
            )),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_mutating_response(response(404, r#"{"_tag":"NoSuchTask","ref":"T-9"}"#)),
            RpcOutcome::ApiFailure {
                stderr_line: "NoSuchTask: no task T-9 in this project".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(
                409,
                r#"{"_tag":"AmbiguousTask","prefix":"tsk_a","matches":["tsk_a1","tsk_a2"]}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "AmbiguousTask: tsk_a matches tsk_a1, tsk_a2; retry with more characters of the task id".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(
                404,
                r#"{"_tag":"NoSuchAttention","ref":"att_1"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "NoSuchAttention: no attention item att_1 in this project".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(
                409,
                r#"{"_tag":"AmbiguousAttention","prefix":"att_a","matches":["att_a1","att_a2"]}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "AmbiguousAttention: att_a matches att_a1, att_a2; retry with more characters of the attention id".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(
                404,
                r#"{"_tag":"NoSuchProject","project":"/tmp/missing"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "NoSuchProject: no project /tmp/missing on this machine".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(
                503,
                r#"{"_tag":"DaemonStopping","method":"attention.reply"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "DaemonStopping: vibestd is stopping to be replaced; attention.reply was not run and nothing was recorded. Run it again once vibestd is back (vibest status)".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(400, r#"{"_tag":"FutureError","code":123}"#)),
            RpcOutcome::ApiFailure {
                stderr_line: "FutureError".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(500, "internal failure")),
            RpcOutcome::ApiFailure {
                stderr_line: "HTTP 500: internal failure".to_string(),
            }
        );
        assert_eq!(
            classify_mutating_response(response(
                400,
                r#"{"_tag":"ProtocolRejected","message":"wrong status"}"#,
            )),
            RpcOutcome::ApiFailure {
                stderr_line: "ProtocolRejected: wrong status".to_string(),
            }
        );
    }
}

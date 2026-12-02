use std::io::{self, Write};
use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{Map, Value};
use vibest_sock::{
    Method, RequestError, Response, request, set_header, socket_path_in, vibest_home,
};

use crate::caller::CallerContext;

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FallbackPolicy {
    Read,
    Mutating,
}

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

pub fn classify_response(response: Response, policy: FallbackPolicy) -> RpcOutcome {
    if response.is_success() {
        return RpcOutcome::Success(response);
    }
    if response.status == 426 {
        return RpcOutcome::FallbackToBun;
    }
    let parsed = serde_json::from_slice::<Value>(&response.body)
        .ok()
        .and_then(|value| match value {
            Value::Object(obj) => Some(obj),
            _ => None,
        });
    if let Some(ref obj) = parsed
        && let Some(tag) = obj.get("_tag").and_then(Value::as_str)
    {
        if response.status == 409 && tag == "ProtocolRejected" {
            return RpcOutcome::FallbackToBun;
        }
        if let Some(stderr_line) = format_tagged_error(tag, obj) {
            return RpcOutcome::ApiFailure { stderr_line };
        }
        return match policy {
            FallbackPolicy::Read => RpcOutcome::FallbackToBun,
            FallbackPolicy::Mutating => RpcOutcome::ApiFailure {
                stderr_line: tag.to_string(),
            },
        };
    }
    match policy {
        FallbackPolicy::Read => RpcOutcome::FallbackToBun,
        FallbackPolicy::Mutating => RpcOutcome::ApiFailure {
            stderr_line: fallback_http_error(response.status, &response.body, parsed.as_ref()),
        },
    }
}

pub fn classify_request_error(error: RequestError, policy: FallbackPolicy) -> RpcOutcome {
    match error {
        RequestError::Unreachable { .. } => RpcOutcome::FallbackToBun,
        RequestError::Timeout => RpcOutcome::ApiFailure {
            stderr_line: "Timeout: request timed out".to_string(),
        },
        RequestError::Io { code, message } => match policy {
            FallbackPolicy::Read => RpcOutcome::FallbackToBun,
            FallbackPolicy::Mutating => RpcOutcome::ApiFailure {
                stderr_line: format!("{code}: {message}"),
            },
        },
        RequestError::InvalidResponse(detail) => match policy {
            FallbackPolicy::Read => RpcOutcome::FallbackToBun,
            FallbackPolicy::Mutating => RpcOutcome::ApiFailure {
                stderr_line: format!("InvalidResponse: {detail}"),
            },
        },
    }
}

pub fn request_at(
    socket_path: &Path,
    method: Method,
    headers: &[(String, String)],
    route: &str,
    body: Option<&[u8]>,
    timeout: Duration,
    policy: FallbackPolicy,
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
        Ok(response) => classify_response(response, policy),
        Err(error) => classify_request_error(error, policy),
    }
}

pub fn request_json(
    method: Method,
    route: &str,
    body: Option<&Value>,
    policy: FallbackPolicy,
) -> RpcOutcome {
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
    request_at(
        &socket,
        method,
        &headers,
        route,
        encoded.as_deref(),
        DEFAULT_TIMEOUT,
        policy,
    )
}

pub fn dispatch_json_outcome<F>(
    outcome: RpcOutcome,
    policy: FallbackPolicy,
    handle: F,
) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    match outcome {
        RpcOutcome::Success(response) => {
            let Ok(value) = serde_json::from_slice::<Value>(&response.body) else {
                return match policy {
                    FallbackPolicy::Read => DispatchOutcome::FallbackToBun,
                    FallbackPolicy::Mutating => {
                        write_stderr_line("InvalidResponse: malformed JSON response");
                        DispatchOutcome::Exit(ExitCode::FAILURE)
                    }
                };
            };
            match handle(value) {
                Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
                None => match policy {
                    FallbackPolicy::Read => DispatchOutcome::FallbackToBun,
                    FallbackPolicy::Mutating => {
                        write_stderr_line("InvalidResponse: unexpected response payload");
                        DispatchOutcome::Exit(ExitCode::FAILURE)
                    }
                },
            }
        }
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
        RpcOutcome::FallbackToBun => DispatchOutcome::FallbackToBun,
    }
}

pub fn execute_json<F>(
    method: Method,
    route: &str,
    body: Option<&Value>,
    policy: FallbackPolicy,
    handle: F,
) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    dispatch_json_outcome(request_json(method, route, body, policy), policy, handle)
}

pub fn execute_get_json<F>(route: &str, handle: F) -> DispatchOutcome
where
    F: FnOnce(Value) -> Option<()>,
{
    execute_json(Method::Get, route, None, FallbackPolicy::Read, handle)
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
    execute_json(
        Method::Post,
        route,
        body,
        FallbackPolicy::Mutating,
        |value| write_json_line(&transform(value)?),
    )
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
    fn classify_response_falls_back_on_426_and_409_protocol_rejected() {
        for policy in [FallbackPolicy::Read, FallbackPolicy::Mutating] {
            assert_eq!(
                classify_response(response(426, r#"{"message":"upgrade"}"#), policy),
                RpcOutcome::FallbackToBun
            );
            assert_eq!(
                classify_response(
                    response(
                        409,
                        r#"{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"mismatch","action":"vibest update","method":"session.send","callerProtocol":"20"}"#,
                    ),
                    policy,
                ),
                RpcOutcome::FallbackToBun
            );
        }
    }

    #[test]
    fn classify_response_formats_direct_and_computed_tagged_errors() {
        assert_eq!(
            classify_response(
                response(
                    404,
                    r#"{"_tag":"NoSuchSession","id":"ses_1","message":"no session ses_1"}"#,
                ),
                FallbackPolicy::Read,
            ),
            RpcOutcome::ApiFailure {
                stderr_line: "NoSuchSession: no session ses_1".to_string(),
            }
        );
        assert_eq!(
            classify_response(
                response(422, r#"{"_tag":"NotInRepository","path":"/tmp/plain"}"#),
                FallbackPolicy::Read,
            ),
            RpcOutcome::ApiFailure {
                stderr_line: "NotInRepository: /tmp/plain is not inside a git repository"
                    .to_string(),
            }
        );
        assert_eq!(
            classify_response(
                response(
                    409,
                    r#"{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}"#,
                ),
                FallbackPolicy::Read,
            ),
            RpcOutcome::ApiFailure {
                stderr_line: "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id".to_string(),
            }
        );
        assert_eq!(
            classify_response(
                response(
                    404,
                    r#"{"_tag":"UnknownMachine","machine":"box","machines":[]}"#,
                ),
                FallbackPolicy::Read,
            ),
            RpcOutcome::ApiFailure {
                stderr_line:
                    "UnknownMachine: unknown machine \"box\"; none is added (vibest machine add)"
                        .to_string(),
            }
        );
        assert_eq!(
            classify_response(
                response(
                    404,
                    r#"{"_tag":"UnknownMachine","machine":"box","machines":["mini","studio"]}"#,
                ),
                FallbackPolicy::Read,
            ),
            RpcOutcome::ApiFailure {
                stderr_line: "UnknownMachine: unknown machine \"box\"; machines: mini, studio"
                    .to_string(),
            }
        );
        assert_eq!(
            classify_response(
                response(503, r#"{"_tag":"DaemonStopping","method":"session.send"}"#),
                FallbackPolicy::Mutating,
            ),
            RpcOutcome::ApiFailure {
                stderr_line: "DaemonStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest status)".to_string(),
            }
        );
    }

    #[test]
    fn classify_response_respects_read_vs_mutating_fallback_policy() {
        assert_eq!(
            classify_response(response(404, "not found"), FallbackPolicy::Read),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_response(response(500, r#"{"error":"boom"}"#), FallbackPolicy::Read),
            RpcOutcome::FallbackToBun
        );
        assert_eq!(
            classify_response(
                response(400, r#"{"_tag":"FutureError","code":123}"#),
                FallbackPolicy::Read,
            ),
            RpcOutcome::FallbackToBun
        );

        assert_eq!(
            classify_response(
                response(400, r#"{"_tag":"FutureError","code":123}"#),
                FallbackPolicy::Mutating,
            ),
            RpcOutcome::ApiFailure {
                stderr_line: "FutureError".to_string(),
            }
        );
        assert_eq!(
            classify_response(
                response(500, r#"{"message":"internal boom"}"#),
                FallbackPolicy::Mutating,
            ),
            RpcOutcome::ApiFailure {
                stderr_line: "HTTP 500: internal boom".to_string(),
            }
        );
        assert_eq!(
            classify_response(response(502, "bad gateway\n"), FallbackPolicy::Mutating),
            RpcOutcome::ApiFailure {
                stderr_line: "HTTP 502: bad gateway".to_string(),
            }
        );
        assert_eq!(
            classify_response(response(500, ""), FallbackPolicy::Mutating),
            RpcOutcome::ApiFailure {
                stderr_line: "HTTP 500".to_string(),
            }
        );
    }
}

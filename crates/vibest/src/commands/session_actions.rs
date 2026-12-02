use std::fs::File;
use std::io::{self, Read};
use std::path::Path;
use std::process::ExitCode;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Map, Value};
use vibest_sock::{
    Method, PROTOCOL, RequestError, encode_uri_component, get, request, set_header, socket_path_in,
    vibest_home,
};

use crate::caller::CallerContext;
use crate::commands::{Command, non_empty_machine, non_empty_session_id};
use crate::parse::Values;
use crate::rpc::{
    DEFAULT_TIMEOUT, DispatchOutcome, FallbackPolicy, RpcOutcome, classify_request_error,
    classify_response, dispatch_json_outcome, execute_post_json_line, write_json_line,
    write_stderr_line,
};

const PING_TIMEOUT: Duration = Duration::from_secs(1);
const PING_POLL_INTERVAL: Duration = Duration::from_millis(200);
const AWAIT_DAEMON_TIMEOUT: Duration = Duration::from_millis(21_500);

enum PingProbe {
    Ready { requests: bool },
    FallbackToBun,
}

pub fn send_from_values(values: &Values) -> Option<Command> {
    Some(Command::Send {
        id: non_empty_session_id(values)?,
        machine: non_empty_machine(values)?,
        message: values.arg_string("message")?,
    })
}

pub fn interrupt_from_values(values: &Values) -> Option<Command> {
    Some(Command::Interrupt {
        id: non_empty_session_id(values)?,
        machine: non_empty_machine(values)?,
    })
}

pub fn stop_from_values(values: &Values) -> Option<Command> {
    Some(Command::Stop {
        id: non_empty_session_id(values)?,
        machine: non_empty_machine(values)?,
    })
}

pub fn archive_from_values(values: &Values) -> Option<Command> {
    Some(Command::Archive {
        id: non_empty_session_id(values)?,
        machine: non_empty_machine(values)?,
        keep_worktree: values.flag_bool("keep-worktree"),
    })
}

pub fn build_action_route(id: &str, action: &str, machine: Option<&str>) -> String {
    let encoded_id = encode_uri_component(id);
    match machine {
        Some(name) => format!(
            "/api/session/{encoded_id}/{action}?machine={}",
            encode_uri_component(name)
        ),
        None => format!("/api/session/{encoded_id}/{action}"),
    }
}

pub fn build_send_payload(machine: Option<&str>, message: &str, request_id: Option<&str>) -> Value {
    let mut map = Map::with_capacity(3);
    if let Some(name) = machine {
        map.insert("machine".to_string(), Value::String(name.to_string()));
    }
    map.insert("message".to_string(), Value::String(message.to_string()));
    if let Some(req) = request_id {
        map.insert("request".to_string(), Value::String(req.to_string()));
    }
    Value::Object(map)
}

pub fn build_archive_payload(machine: Option<&str>, keep_worktree: bool) -> Value {
    let mut map = Map::with_capacity(2);
    if let Some(name) = machine {
        map.insert("machine".to_string(), Value::String(name.to_string()));
    }
    map.insert("keepWorktree".to_string(), Value::Bool(keep_worktree));
    Value::Object(map)
}

pub fn is_empty_input(text: &str) -> bool {
    text.trim_matches(|ch: char| ch.is_whitespace() || ch == '\u{FEFF}')
        .is_empty()
}

pub fn format_send_response(value: Value) -> Option<Value> {
    let Value::Object(obj) = value else {
        return None;
    };
    let id = obj.get("id")?.as_str()?.to_string();
    let machine = match obj.get("machine") {
        Some(Value::String(name)) => Some(name.clone()),
        Some(Value::Null) | None => None,
        Some(_) => return None,
    };
    let mut out = Map::with_capacity(3);
    out.insert("id".to_string(), Value::String(id));
    if let Some(name) = machine {
        out.insert("machine".to_string(), Value::String(name));
    }
    out.insert("queued".to_string(), Value::Bool(true));
    Some(Value::Object(out))
}

pub fn generate_uuid_v4() -> Option<String> {
    let mut bytes = [0u8; 16];
    File::open("/dev/urandom")
        .ok()?
        .read_exact(&mut bytes)
        .ok()?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Some(format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15],
    ))
}

fn probe_ping(socket: &Path) -> PingProbe {
    let Ok(response) = get(socket, "/api/daemon/ping", &[], PING_TIMEOUT) else {
        return PingProbe::FallbackToBun;
    };
    if !response.is_success() {
        return PingProbe::FallbackToBun;
    }
    let Ok(Value::Object(obj)) = serde_json::from_slice::<Value>(&response.body) else {
        return PingProbe::FallbackToBun;
    };
    if obj.get("protocol").and_then(Value::as_u64) != Some(u64::from(PROTOCOL)) {
        return PingProbe::FallbackToBun;
    }
    let requests = obj
        .get("capabilities")
        .and_then(Value::as_object)
        .and_then(|caps| caps.get("requests"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    PingProbe::Ready { requests }
}

fn await_requests_daemon(socket: &Path, deadline: Instant) -> bool {
    loop {
        match probe_ping(socket) {
            PingProbe::Ready { requests } => return requests,
            PingProbe::FallbackToBun => {}
        }
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            return false;
        };
        if remaining.is_zero() {
            return false;
        }
        thread::sleep(remaining.min(PING_POLL_INTERVAL));
    }
}

fn send_with_idempotency(
    socket: &Path,
    headers: &[(String, String)],
    id: &str,
    machine: Option<&str>,
    message: &str,
) -> RpcOutcome {
    let PingProbe::Ready { requests } = probe_ping(socket) else {
        return RpcOutcome::FallbackToBun;
    };
    let request_id = if requests {
        let Some(uuid) = generate_uuid_v4() else {
            return RpcOutcome::FallbackToBun;
        };
        Some(uuid)
    } else {
        None
    };

    let route = build_action_route(id, "send", None);
    let payload = build_send_payload(machine, message, request_id.as_deref());
    let Ok(body) = serde_json::to_vec(&payload) else {
        return RpcOutcome::FallbackToBun;
    };
    let mut req_headers = headers.to_vec();
    set_header(
        &mut req_headers,
        "content-type".to_string(),
        "application/json".to_string(),
    );

    match request(
        socket,
        Method::Post,
        &route,
        &req_headers,
        &body,
        DEFAULT_TIMEOUT,
    ) {
        Ok(response) => classify_response(response, FallbackPolicy::Mutating),
        Err(RequestError::Unreachable { .. }) => RpcOutcome::FallbackToBun,
        Err(RequestError::Io { code, message }) if requests => {
            if !await_requests_daemon(socket, Instant::now() + AWAIT_DAEMON_TIMEOUT) {
                return RpcOutcome::ApiFailure {
                    stderr_line: format!("{code}: {message}"),
                };
            }
            match request(
                socket,
                Method::Post,
                &route,
                &req_headers,
                &body,
                DEFAULT_TIMEOUT,
            ) {
                Ok(response) => match classify_response(response, FallbackPolicy::Mutating) {
                    RpcOutcome::FallbackToBun => RpcOutcome::ApiFailure {
                        stderr_line: format!("{code}: {message}"),
                    },
                    outcome => outcome,
                },
                Err(retry_err) => RpcOutcome::ApiFailure {
                    stderr_line: retry_err.to_string(),
                },
            }
        }
        Err(error) => classify_request_error(error, FallbackPolicy::Mutating),
    }
}

pub fn run_send(id: &str, machine: Option<&str>, raw_message: &str) -> DispatchOutcome {
    let (message, raw_stdin) = if raw_message == "-" {
        let mut bytes = Vec::new();
        if let Err(error) = io::stdin().read_to_end(&mut bytes) {
            write_stderr_line(&format!("InputError: {error}"));
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
        let decoded = String::from_utf8_lossy(&bytes).into_owned();
        (decoded, Some(bytes))
    } else {
        (raw_message.to_string(), None)
    };

    if is_empty_input(&message) {
        write_stderr_line("EmptyInput: the message is empty");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let outcome = match CallerContext::from_env() {
        Some(caller) => {
            let socket = socket_path_in(&vibest_home());
            let headers = caller.to_headers();
            let rpc = send_with_idempotency(&socket, &headers, id, machine, &message);
            dispatch_json_outcome(rpc, FallbackPolicy::Mutating, |value| {
                write_json_line(&format_send_response(value)?)
            })
        }
        None => DispatchOutcome::FallbackToBun,
    };

    match (outcome, raw_stdin) {
        (DispatchOutcome::FallbackToBun, Some(bytes)) => {
            DispatchOutcome::FallbackToBunWithStdin(bytes)
        }
        (other, _) => other,
    }
}

pub fn run_interrupt(id: &str, machine: Option<&str>) -> DispatchOutcome {
    let route = build_action_route(id, "interrupt", machine);
    execute_post_json_line(&route, None, Some)
}

pub fn run_stop(id: &str, machine: Option<&str>) -> DispatchOutcome {
    let route = build_action_route(id, "stop", machine);
    execute_post_json_line(&route, None, Some)
}

pub fn run_archive(id: &str, machine: Option<&str>, keep_worktree: bool) -> DispatchOutcome {
    let route = build_action_route(id, "archive", None);
    let payload = build_archive_payload(machine, keep_worktree);
    execute_post_json_line(&route, Some(&payload), Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::parse;
    use serde_json::json;

    #[test]
    fn parse_send_handles_inline_stdin_machine_and_double_dash() {
        assert_eq!(
            parse(&["send", "ses_1", "hello"]),
            Some(Command::Send {
                id: "ses_1".to_string(),
                machine: None,
                message: "hello".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "ses_1", "--", "-starts-with-dash"]),
            Some(Command::Send {
                id: "ses_1".to_string(),
                machine: None,
                message: "-starts-with-dash".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "--machine", "mini", "ses_1", "-"]),
            Some(Command::Send {
                id: "ses_1".to_string(),
                machine: Some("mini".to_string()),
                message: "-".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "ses_1", "--machine=box", "--", "-"]),
            Some(Command::Send {
                id: "ses_1".to_string(),
                machine: Some("box".to_string()),
                message: "-".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "ses_1", ""]),
            Some(Command::Send {
                id: "ses_1".to_string(),
                machine: None,
                message: String::new(),
            })
        );
        assert_eq!(parse(&["send"]), None);
        assert_eq!(parse(&["send", "ses_1"]), None);
        assert_eq!(parse(&["send", "", "hi"]), None);
        assert_eq!(parse(&["send", "ses_1", "a", "b"]), None);
        assert_eq!(parse(&["send", "ses_1", "--file", "a.txt", "hi"]), None);
        assert_eq!(parse(&["send", "-m", "mini", "ses_1", "hi"]), None);
        assert_eq!(
            parse(&["send", "--machine", "a", "--machine", "b", "ses_1", "hi"]),
            None
        );
    }

    #[test]
    fn parse_interrupt_stop_and_archive_match_flags_strictly() {
        assert_eq!(
            parse(&["interrupt", "ses_1", "--machine", "mini"]),
            Some(Command::Interrupt {
                id: "ses_1".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["stop", "--machine=box", "ses_2"]),
            Some(Command::Stop {
                id: "ses_2".to_string(),
                machine: Some("box".to_string()),
            })
        );
        assert_eq!(
            parse(&["archive", "ses_3"]),
            Some(Command::Archive {
                id: "ses_3".to_string(),
                machine: None,
                keep_worktree: false,
            })
        );
        assert_eq!(
            parse(&["archive", "--keep-worktree", "--machine", "mini", "ses_3"]),
            Some(Command::Archive {
                id: "ses_3".to_string(),
                machine: Some("mini".to_string()),
                keep_worktree: true,
            })
        );
        assert_eq!(
            parse(&["archive", "ses_3", "--keep-worktree=true"]),
            Some(Command::Archive {
                id: "ses_3".to_string(),
                machine: None,
                keep_worktree: true,
            })
        );
        assert_eq!(
            parse(&["archive", "ses_3", "--no-keep-worktree"]),
            Some(Command::Archive {
                id: "ses_3".to_string(),
                machine: None,
                keep_worktree: false,
            })
        );
        assert_eq!(parse(&["interrupt"]), None);
        assert_eq!(parse(&["stop", "ses_1", "extra"]), None);
        assert_eq!(parse(&["archive", "ses_1", "--keep-worktree=True"]), None);
        assert_eq!(
            parse(&["archive", "ses_1", "--keep-worktree", "--keep-worktree"]),
            None
        );
        assert_eq!(parse(&["archive", ""]), None);
    }

    #[test]
    fn route_payload_uuid_and_response_formatters_match_typescript() {
        assert_eq!(
            build_action_route("ses/1", "interrupt", Some("my box")),
            "/api/session/ses%2F1/interrupt?machine=my%20box"
        );
        assert_eq!(
            serde_json::to_string(&build_send_payload(None, "hi", None)).expect("serialize"),
            r#"{"message":"hi"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_send_payload(
                Some("mini"),
                "hi",
                Some("11111111-2222-4333-8444-555555555555"),
            ))
            .expect("serialize"),
            r#"{"machine":"mini","message":"hi","request":"11111111-2222-4333-8444-555555555555"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_archive_payload(Some("mini"), true)).expect("serialize"),
            r#"{"machine":"mini","keepWorktree":true}"#
        );
        assert_eq!(
            serde_json::to_string(
                &format_send_response(json!({"id": "ses_1", "machine": "mini"})).expect("send")
            )
            .expect("serialize"),
            r#"{"id":"ses_1","machine":"mini","queued":true}"#
        );
        assert!(is_empty_input(" \t\r\n\u{FEFF} "));
        assert!(!is_empty_input("x"));

        let uuid = generate_uuid_v4().expect("uuid");
        assert_eq!(uuid.len(), 36);
        let bytes = uuid.as_bytes();
        assert_eq!(bytes[8], b'-');
        assert_eq!(bytes[13], b'-');
        assert_eq!(bytes[14], b'4');
        assert_eq!(bytes[18], b'-');
        assert!(matches!(bytes[19], b'8' | b'9' | b'a' | b'b'));
        assert_eq!(bytes[23], b'-');
        assert!(
            uuid.bytes()
                .all(|b| b == b'-' || b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
    }
}

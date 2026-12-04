use std::process::ExitCode;

use serde::Serialize;
use serde_json::{Map, Value};
use vibest_api_types::{SessionSendRequest, SessionSendResponse};
use vibest_sock::encode_uri_component;

use crate::caller::CallerContext;
use crate::commands::{Command, non_empty_id, non_empty_machine, read_text_input};
use crate::parse::Values;
use crate::rpc::{
    RequestedFailure, block_on, execute_post_json_line, with_requested_async,
    write_serialized_json, write_stderr_line,
};

pub fn send_from_values(values: &Values) -> Option<Command> {
    Some(Command::Send {
        id: non_empty_id(values)?,
        machine: non_empty_machine(values)?,
        message: values.arg_string("message")?,
    })
}

pub fn interrupt_from_values(values: &Values) -> Option<Command> {
    Some(Command::Interrupt {
        id: non_empty_id(values)?,
        machine: non_empty_machine(values)?,
    })
}

pub fn stop_from_values(values: &Values) -> Option<Command> {
    Some(Command::Stop {
        id: non_empty_id(values)?,
        machine: non_empty_machine(values)?,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Handoff {
    #[serde(skip)]
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

pub fn handoff_from_values(values: &Values) -> Option<Command> {
    Some(Command::Handoff(Handoff {
        id: non_empty_id(values)?,
        harness: values.flag_string("harness"),
        provider: values.flag_string("provider"),
        model: values.flag_string("model"),
        machine: non_empty_machine(values)?,
    }))
}

pub fn archive_from_values(values: &Values) -> Option<Command> {
    Some(Command::Archive {
        id: non_empty_id(values)?,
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

pub fn build_archive_payload(machine: Option<&str>, keep_worktree: bool) -> Value {
    let mut map = Map::with_capacity(2);
    if let Some(name) = machine {
        map.insert("machine".to_string(), Value::String(name.to_string()));
    }
    map.insert("keepWorktree".to_string(), Value::Bool(keep_worktree));
    Value::Object(map)
}

#[derive(Serialize)]
struct SendOutput<'a> {
    id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    machine: Option<&'a str>,
    queued: bool,
}

fn send_output(sent: &SessionSendResponse) -> SendOutput<'_> {
    SendOutput {
        id: &sent.id,
        machine: sent.machine.as_deref(),
        queued: true,
    }
}

pub fn run_send(id: &str, machine: Option<&str>, raw_message: &str) -> ExitCode {
    let message = match read_text_input(raw_message, "message") {
        Ok(message) => message,
        Err(outcome) => return outcome,
    };

    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };

    let route = build_action_route(id, "send", None);
    block_on(async {
        match with_requested_async(&caller, |client, _ping, request| {
            let route = route.as_str();
            let payload = SessionSendRequest {
                machine: machine.map(str::to_owned),
                message: message.clone(),
                request,
                from: None,
            };
            async move {
                client
                    .post_json::<SessionSendRequest, SessionSendResponse>(route, &payload)
                    .await
                    .map_err(RequestedFailure::Api)
            }
        })
        .await
        {
            Ok(sent) => write_serialized_json(&send_output(&sent)),
            Err(outcome) => outcome,
        }
    })
}

pub fn run_interrupt(id: &str, machine: Option<&str>) -> ExitCode {
    let route = build_action_route(id, "interrupt", machine);
    execute_post_json_line(&route, None, Some)
}

pub fn run_stop(id: &str, machine: Option<&str>) -> ExitCode {
    let route = build_action_route(id, "stop", machine);
    execute_post_json_line(&route, None, Some)
}

pub fn run_handoff(handoff: &Handoff) -> ExitCode {
    let route = build_action_route(&handoff.id, "handoff", None);
    let payload = serde_json::to_value(handoff).unwrap_or(Value::Null);
    execute_post_json_line(&route, Some(&payload), Some)
}

pub fn run_archive(id: &str, machine: Option<&str>, keep_worktree: bool) -> ExitCode {
    let route = build_action_route(id, "archive", None);
    let payload = build_archive_payload(machine, keep_worktree);
    execute_post_json_line(&route, Some(&payload), Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{is_empty_input, parse};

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
    fn parse_handoff_sends_only_the_flags_given() {
        let Some(Command::Handoff(handoff)) = parse(&["handoff", "ses_1", "--harness", "pi"])
        else {
            panic!("handoff did not parse");
        };
        assert_eq!(handoff.id, "ses_1");
        assert_eq!(
            serde_json::to_string(&handoff).expect("serialize"),
            r#"{"harness":"pi"}"#
        );
        assert_eq!(parse(&["handoff"]), None);
        assert_eq!(parse(&["handoff", "ses_1", "extra"]), None);
    }

    #[test]
    fn route_payload_and_response_formatters_match_typescript() {
        assert_eq!(
            build_action_route("ses/1", "interrupt", Some("my box")),
            "/api/session/ses%2F1/interrupt?machine=my%20box"
        );
        let local_req = SessionSendRequest {
            machine: None,
            message: "hi".to_string(),
            request: None,
            from: None,
        };
        assert_eq!(
            serde_json::to_string(&local_req).expect("serialize"),
            r#"{"message":"hi"}"#
        );
        let remote_req = SessionSendRequest {
            machine: Some("mini".to_string()),
            message: "hi".to_string(),
            request: Some("11111111-2222-4333-8444-555555555555".to_string()),
            from: None,
        };
        assert_eq!(
            serde_json::to_string(&remote_req).expect("serialize"),
            r#"{"machine":"mini","message":"hi","request":"11111111-2222-4333-8444-555555555555"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_archive_payload(Some("mini"), true)).expect("serialize"),
            r#"{"machine":"mini","keepWorktree":true}"#
        );
        let resp = SessionSendResponse {
            id: "ses_1".to_string(),
            machine: Some("mini".to_string()),
        };
        assert_eq!(
            serde_json::to_string(&send_output(&resp)).expect("serialize"),
            r#"{"id":"ses_1","machine":"mini","queued":true}"#
        );
        assert!(is_empty_input(" \t\r\n\u{FEFF} "));
        assert!(!is_empty_input("x"));
    }
}

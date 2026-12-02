use std::io::{self, Read};
use std::process::ExitCode;

use serde_json::{Map, Value};
use vibest_sock::encode_uri_component;

use crate::commands::{OptionMatch, match_option_value, parse_session_args};
use crate::rpc::{DispatchOutcome, execute_mutating_json_line, write_stderr_line};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionAction {
    Send {
        id: String,
        machine: Option<String>,
        message: String,
    },
    Interrupt {
        id: String,
        machine: Option<String>,
    },
    Stop {
        id: String,
        machine: Option<String>,
    },
    Archive {
        id: String,
        machine: Option<String>,
        keep_worktree: bool,
    },
}

pub fn parse(args: &[&str]) -> Option<SessionAction> {
    let (&first, rest) = args.split_first()?;
    match first {
        "send" => parse_send(rest),
        "interrupt" => parse_interrupt(rest),
        "stop" => parse_stop(rest),
        "archive" => parse_archive(rest),
        _ => None,
    }
}

pub fn run(action: &SessionAction) -> DispatchOutcome {
    match action {
        SessionAction::Send {
            id,
            machine,
            message,
        } => run_send(id, machine.as_deref(), message),
        SessionAction::Interrupt { id, machine } => run_interrupt(id, machine.as_deref()),
        SessionAction::Stop { id, machine } => run_stop(id, machine.as_deref()),
        SessionAction::Archive {
            id,
            machine,
            keep_worktree,
        } => run_archive(id, machine.as_deref(), *keep_worktree),
    }
}

fn parse_send(args: &[&str]) -> Option<SessionAction> {
    let mut id: Option<String> = None;
    let mut message: Option<String> = None;
    let mut machine: Option<String> = None;
    let mut after_double_dash = false;
    let mut index = 0;

    while index < args.len() {
        let arg = args[index];
        if !after_double_dash {
            if arg == "--" {
                after_double_dash = true;
                index += 1;
                continue;
            }
            match match_option_value(args, &mut index, "--machine", None) {
                OptionMatch::Matched(value) => {
                    if machine.is_some() {
                        return None;
                    }
                    machine = Some(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            if arg.starts_with('-') && arg != "-" {
                return None;
            }
        }
        if id.is_none() {
            id = Some(arg.to_string());
        } else if message.is_none() {
            message = Some(arg.to_string());
        } else {
            return None;
        }
        index += 1;
    }

    let id = id.filter(|value| !value.is_empty())?;
    Some(SessionAction::Send {
        id,
        machine,
        message: message?,
    })
}

fn parse_interrupt(args: &[&str]) -> Option<SessionAction> {
    let parsed = parse_session_args(args, false)?;
    if parsed.id.is_empty() {
        return None;
    }
    Some(SessionAction::Interrupt {
        id: parsed.id,
        machine: parsed.machine,
    })
}

fn parse_stop(args: &[&str]) -> Option<SessionAction> {
    let parsed = parse_session_args(args, false)?;
    if parsed.id.is_empty() {
        return None;
    }
    Some(SessionAction::Stop {
        id: parsed.id,
        machine: parsed.machine,
    })
}

fn parse_archive(args: &[&str]) -> Option<SessionAction> {
    let mut id: Option<String> = None;
    let mut machine: Option<String> = None;
    let mut keep_worktree = false;
    let mut saw_keep_worktree = false;
    let mut after_double_dash = false;
    let mut index = 0;

    while index < args.len() {
        let arg = args[index];
        if !after_double_dash {
            if arg == "--" {
                after_double_dash = true;
                index += 1;
                continue;
            }
            if arg == "--keep-worktree" {
                if saw_keep_worktree {
                    return None;
                }
                saw_keep_worktree = true;
                keep_worktree = true;
                index += 1;
                continue;
            }
            match match_option_value(args, &mut index, "--machine", None) {
                OptionMatch::Matched(value) => {
                    if machine.is_some() {
                        return None;
                    }
                    machine = Some(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if id.is_some() {
            return None;
        }
        id = Some(arg.to_string());
        index += 1;
    }

    let id = id.filter(|value| !value.is_empty())?;
    Some(SessionAction::Archive {
        id,
        machine,
        keep_worktree,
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

pub fn build_send_payload(machine: Option<&str>, message: &str) -> Value {
    let mut map = Map::with_capacity(2);
    if let Some(name) = machine {
        map.insert("machine".to_string(), Value::String(name.to_string()));
    }
    map.insert("message".to_string(), Value::String(message.to_string()));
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

fn run_send(id: &str, machine: Option<&str>, raw_message: &str) -> DispatchOutcome {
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

    let route = build_action_route(id, "send", None);
    let payload = build_send_payload(machine, &message);
    let outcome = execute_mutating_json_line(&route, Some(&payload), format_send_response);
    match (outcome, raw_stdin) {
        (DispatchOutcome::FallbackToBun, Some(bytes)) => {
            DispatchOutcome::FallbackToBunWithStdin(bytes)
        }
        (other, _) => other,
    }
}

fn run_interrupt(id: &str, machine: Option<&str>) -> DispatchOutcome {
    let route = build_action_route(id, "interrupt", machine);
    execute_mutating_json_line(&route, None, Some)
}

fn run_stop(id: &str, machine: Option<&str>) -> DispatchOutcome {
    let route = build_action_route(id, "stop", machine);
    execute_mutating_json_line(&route, None, Some)
}

fn run_archive(id: &str, machine: Option<&str>, keep_worktree: bool) -> DispatchOutcome {
    let route = build_action_route(id, "archive", None);
    let payload = build_archive_payload(machine, keep_worktree);
    execute_mutating_json_line(&route, Some(&payload), Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parse_send_handles_inline_stdin_machine_and_double_dash() {
        assert_eq!(
            parse(&["send", "ses_1", "hello"]),
            Some(SessionAction::Send {
                id: "ses_1".to_string(),
                machine: None,
                message: "hello".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "ses_1", "--", "-starts-with-dash"]),
            Some(SessionAction::Send {
                id: "ses_1".to_string(),
                machine: None,
                message: "-starts-with-dash".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "--machine", "mini", "ses_1", "-"]),
            Some(SessionAction::Send {
                id: "ses_1".to_string(),
                machine: Some("mini".to_string()),
                message: "-".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "ses_1", "--machine=box", "--", "-"]),
            Some(SessionAction::Send {
                id: "ses_1".to_string(),
                machine: Some("box".to_string()),
                message: "-".to_string(),
            })
        );
        assert_eq!(
            parse(&["send", "ses_1", ""]),
            Some(SessionAction::Send {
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
            Some(SessionAction::Interrupt {
                id: "ses_1".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["stop", "--machine=box", "ses_2"]),
            Some(SessionAction::Stop {
                id: "ses_2".to_string(),
                machine: Some("box".to_string()),
            })
        );
        assert_eq!(
            parse(&["archive", "ses_3"]),
            Some(SessionAction::Archive {
                id: "ses_3".to_string(),
                machine: None,
                keep_worktree: false,
            })
        );
        assert_eq!(
            parse(&["archive", "--keep-worktree", "--machine", "mini", "ses_3"]),
            Some(SessionAction::Archive {
                id: "ses_3".to_string(),
                machine: Some("mini".to_string()),
                keep_worktree: true,
            })
        );
        assert_eq!(parse(&["interrupt"]), None);
        assert_eq!(parse(&["stop", "ses_1", "extra"]), None);
        assert_eq!(parse(&["archive", "ses_1", "--keep-worktree=true"]), None);
        assert_eq!(
            parse(&["archive", "ses_1", "--keep-worktree", "--keep-worktree"]),
            None
        );
        assert_eq!(parse(&["archive", ""]), None);
    }

    #[test]
    fn route_payload_and_response_formatters_match_typescript() {
        assert_eq!(
            build_action_route("ses/1", "interrupt", Some("my box")),
            "/api/session/ses%2F1/interrupt?machine=my%20box"
        );
        assert_eq!(
            build_action_route("ses_1", "stop", None),
            "/api/session/ses_1/stop"
        );
        assert_eq!(
            serde_json::to_string(&build_send_payload(None, "hi")).expect("serialize"),
            r#"{"message":"hi"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_send_payload(Some("mini"), "hi")).expect("serialize"),
            r#"{"machine":"mini","message":"hi"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_archive_payload(None, false)).expect("serialize"),
            r#"{"keepWorktree":false}"#
        );
        assert_eq!(
            serde_json::to_string(&build_archive_payload(Some("mini"), true)).expect("serialize"),
            r#"{"machine":"mini","keepWorktree":true}"#
        );
        assert_eq!(
            serde_json::to_string(&format_send_response(json!({"id": "ses_1"})).expect("send"))
                .expect("serialize"),
            r#"{"id":"ses_1","queued":true}"#
        );
        assert_eq!(
            serde_json::to_string(
                &format_send_response(json!({"id": "ses_1", "machine": "mini"})).expect("send")
            )
            .expect("serialize"),
            r#"{"id":"ses_1","machine":"mini","queued":true}"#
        );
        assert!(is_empty_input(""));
        assert!(is_empty_input(" \t\r\n\u{FEFF} "));
        assert!(!is_empty_input("x"));
    }
}

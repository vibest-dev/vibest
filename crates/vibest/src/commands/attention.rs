use std::process::ExitCode;

use serde_json::{Map, Value, json};
use vibest_sock::{Method, encode_uri_component};

use crate::commands::{parse_single_positional, take_option_once};
use crate::rpc::{
    DispatchOutcome, execute_get_json_line, execute_mutating_json_line, expect_array,
    expect_object, write_stderr_line,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AttentionCommand {
    Ls {
        all: bool,
    },
    Get {
        id: String,
    },
    Open {
        summary: String,
        task: Option<String>,
    },
    Reply {
        id: String,
        message: String,
    },
    Resolve {
        id: Option<String>,
        all: bool,
    },
}

fn is_js_blank(text: &str) -> bool {
    text.chars()
        .all(|ch| ch.is_whitespace() || ch == '\u{feff}')
}

fn parse_ls(args: &[&str]) -> Option<AttentionCommand> {
    match args {
        [] => Some(AttentionCommand::Ls { all: false }),
        ["--all"] => Some(AttentionCommand::Ls { all: true }),
        _ => None,
    }
}

fn parse_get(args: &[&str]) -> Option<AttentionCommand> {
    Some(AttentionCommand::Get {
        id: parse_single_positional(args)?,
    })
}

fn parse_open(args: &[&str]) -> Option<AttentionCommand> {
    let mut summary = None;
    let mut task = None;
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
            if take_option_once(args, &mut index, "--task", None, &mut task)? {
                continue;
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if summary.is_some() {
            return None;
        }
        summary = Some(arg.to_string());
        index += 1;
    }

    Some(AttentionCommand::Open {
        summary: summary?,
        task,
    })
}

fn parse_reply(args: &[&str]) -> Option<AttentionCommand> {
    let mut positionals = Vec::with_capacity(2);
    let mut after_double_dash = false;

    for &arg in args {
        if !after_double_dash {
            if arg == "--" {
                after_double_dash = true;
                continue;
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if positionals.len() >= 2 {
            return None;
        }
        positionals.push(arg.to_string());
    }

    if positionals.len() != 2 {
        return None;
    }
    let message = positionals.pop()?;
    if message == "-" {
        return None;
    }
    let id = positionals.pop()?;
    Some(AttentionCommand::Reply { id, message })
}

fn parse_resolve(args: &[&str]) -> Option<AttentionCommand> {
    let mut id = None;
    let mut all = false;
    let mut after_double_dash = false;

    for &arg in args {
        if !after_double_dash {
            if arg == "--" {
                after_double_dash = true;
                continue;
            }
            if arg == "--all" {
                if all {
                    return None;
                }
                all = true;
                continue;
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if id.is_some() {
            return None;
        }
        id = Some(arg.to_string());
    }

    Some(AttentionCommand::Resolve { id, all })
}

pub fn parse(args: &[&str]) -> Option<AttentionCommand> {
    let (&subcommand, tail) = args.split_first()?;
    match subcommand {
        "ls" => parse_ls(tail),
        "get" => parse_get(tail),
        "open" => parse_open(tail),
        "reply" => parse_reply(tail),
        "resolve" => parse_resolve(tail),
        _ => None,
    }
}

fn build_open_payload(summary: &str, task: Option<&str>) -> Value {
    let mut obj = Map::with_capacity(2);
    obj.insert("summary".to_string(), Value::String(summary.to_string()));
    if let Some(task_ref) = task {
        obj.insert("task".to_string(), Value::String(task_ref.to_string()));
    }
    Value::Object(obj)
}

fn build_resolve_payload(id: Option<&str>, all: bool) -> Value {
    let mut obj = Map::with_capacity(2);
    if let Some(item_id) = id {
        obj.insert("id".to_string(), Value::String(item_id.to_string()));
    }
    if all {
        obj.insert("all".to_string(), Value::Bool(true));
    }
    Value::Object(obj)
}

pub fn run(command: &AttentionCommand) -> DispatchOutcome {
    match command {
        AttentionCommand::Ls { all } => {
            let route = if *all {
                "/api/attention?all=true"
            } else {
                "/api/attention?all=false"
            };
            execute_get_json_line(route, expect_array)
        }
        AttentionCommand::Get { id } => {
            let route = format!("/api/attention/{}", encode_uri_component(id));
            execute_get_json_line(&route, expect_object)
        }
        AttentionCommand::Open { summary, task } => {
            let payload = build_open_payload(summary, task.as_deref());
            execute_mutating_json_line(Method::Post, "/api/attention", &payload, expect_object)
        }
        AttentionCommand::Reply { id, message } => {
            if is_js_blank(message) {
                write_stderr_line("EmptyInput: the message is empty");
                return DispatchOutcome::Exit(ExitCode::FAILURE);
            }
            let route = format!("/api/attention/{}/reply", encode_uri_component(id));
            let payload = json!({ "message": message });
            execute_mutating_json_line(Method::Post, &route, &payload, expect_object)
        }
        AttentionCommand::Resolve { id, all } => {
            let payload = build_resolve_payload(id.as_deref(), *all);
            execute_mutating_json_line(
                Method::Post,
                "/api/attention/resolve",
                &payload,
                expect_array,
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_attention_subcommands_and_guardrails() {
        assert_eq!(parse(&["ls"]), Some(AttentionCommand::Ls { all: false }));
        assert_eq!(
            parse(&["ls", "--all"]),
            Some(AttentionCommand::Ls { all: true })
        );
        assert_eq!(parse(&["ls", "-a"]), None);
        assert_eq!(parse(&["ls", "extra"]), None);

        assert_eq!(
            parse(&["get", "att_1"]),
            Some(AttentionCommand::Get {
                id: "att_1".to_string(),
            })
        );
        assert_eq!(parse(&["get"]), None);

        assert_eq!(
            parse(&["open", "Need decision", "--task", "35"]),
            Some(AttentionCommand::Open {
                summary: "Need decision".to_string(),
                task: Some("35".to_string()),
            })
        );
        assert_eq!(
            parse(&["open", "--task=T-35", "--", "-lead"]),
            Some(AttentionCommand::Open {
                summary: "-lead".to_string(),
                task: Some("T-35".to_string()),
            })
        );
        assert_eq!(parse(&["open"]), None);
        assert_eq!(parse(&["open", "a", "--task", "1", "--task", "2"]), None);

        assert_eq!(
            parse(&["reply", "att_1", "Approved"]),
            Some(AttentionCommand::Reply {
                id: "att_1".to_string(),
                message: "Approved".to_string(),
            })
        );
        assert_eq!(
            parse(&["reply", "att_1", "--", "-yes"]),
            Some(AttentionCommand::Reply {
                id: "att_1".to_string(),
                message: "-yes".to_string(),
            })
        );
        assert_eq!(parse(&["reply", "att_1", "-"]), None);
        assert_eq!(parse(&["reply", "att_1", "--", "-"]), None);
        assert_eq!(parse(&["reply", "att_1"]), None);
        assert_eq!(parse(&["reply", "att_1", "a", "b"]), None);

        assert_eq!(
            parse(&["resolve", "att_1"]),
            Some(AttentionCommand::Resolve {
                id: Some("att_1".to_string()),
                all: false,
            })
        );
        assert_eq!(
            parse(&["resolve", "--all"]),
            Some(AttentionCommand::Resolve {
                id: None,
                all: true,
            })
        );
        assert_eq!(
            parse(&["resolve"]),
            Some(AttentionCommand::Resolve {
                id: None,
                all: false,
            })
        );
        assert_eq!(
            parse(&["resolve", "att_1", "--all"]),
            Some(AttentionCommand::Resolve {
                id: Some("att_1".to_string()),
                all: true,
            })
        );
        assert_eq!(parse(&["resolve", "-a"]), None);
        assert_eq!(parse(&["resolve", "--all", "--all"]), None);
        assert_eq!(parse(&["resolve", "a", "b"]), None);
    }

    #[test]
    fn build_payloads_match_typescript_key_order_and_omissions() {
        assert_eq!(
            serde_json::to_string(&build_open_payload("Need help", None)).expect("json"),
            r#"{"summary":"Need help"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_open_payload("Need help", Some("T-5"))).expect("json"),
            r#"{"summary":"Need help","task":"T-5"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_resolve_payload(None, false)).expect("json"),
            r#"{}"#
        );
        assert_eq!(
            serde_json::to_string(&build_resolve_payload(None, true)).expect("json"),
            r#"{"all":true}"#
        );
        assert_eq!(
            serde_json::to_string(&build_resolve_payload(Some("att_1"), false)).expect("json"),
            r#"{"id":"att_1"}"#
        );
        assert_eq!(
            serde_json::to_string(&build_resolve_payload(Some("att_1"), true)).expect("json"),
            r#"{"id":"att_1","all":true}"#
        );
    }
}

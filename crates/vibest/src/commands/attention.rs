use std::process::ExitCode;

use serde_json::{Map, Value};
use vibest_sock::{Method, encode_uri_component};

use crate::commands::{OptionMatch, match_option_value, parse_single_positional};
use crate::rpc::{
    DispatchOutcome, execute_get_json_line, execute_mutating_json_line, write_stderr_line,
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
    let mut summary: Option<String> = None;
    let mut task: Option<String> = None;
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
            match match_option_value(args, &mut index, "--task", None) {
                OptionMatch::Matched(value) => {
                    if task.is_some() {
                        return None;
                    }
                    task = Some(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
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
    let mut positionals: Vec<String> = Vec::with_capacity(2);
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
    let mut id: Option<String> = None;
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
    let (&first, rest) = args.split_first()?;
    if first != "attention" {
        return None;
    }
    let (&subcommand, tail) = rest.split_first()?;
    match subcommand {
        "ls" => parse_ls(tail),
        "get" => parse_get(tail),
        "open" => parse_open(tail),
        "reply" => parse_reply(tail),
        "resolve" => parse_resolve(tail),
        _ => None,
    }
}

pub fn build_list_route(all: bool) -> &'static str {
    if all {
        "/api/attention?all=true"
    } else {
        "/api/attention?all=false"
    }
}

pub fn build_item_route(id: &str) -> String {
    format!("/api/attention/{}", encode_uri_component(id))
}

pub fn build_reply_route(id: &str) -> String {
    format!("/api/attention/{}/reply", encode_uri_component(id))
}

pub fn build_open_payload(summary: &str, task: Option<&str>) -> Value {
    let mut obj = Map::with_capacity(2);
    obj.insert("summary".to_string(), Value::String(summary.to_string()));
    if let Some(task_ref) = task {
        obj.insert("task".to_string(), Value::String(task_ref.to_string()));
    }
    Value::Object(obj)
}

pub fn build_reply_payload(message: &str) -> Value {
    let mut obj = Map::with_capacity(1);
    obj.insert("message".to_string(), Value::String(message.to_string()));
    Value::Object(obj)
}

pub fn build_resolve_payload(id: Option<&str>, all: bool) -> Value {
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
        AttentionCommand::Ls { all } => execute_get_json_line(build_list_route(*all), |value| {
            value.is_array().then_some(value)
        }),
        AttentionCommand::Get { id } => {
            let route = build_item_route(id);
            execute_get_json_line(&route, |value| value.is_object().then_some(value))
        }
        AttentionCommand::Open { summary, task } => {
            let payload = build_open_payload(summary, task.as_deref());
            execute_mutating_json_line(Method::Post, "/api/attention", &payload, |value| {
                value.is_object().then_some(value)
            })
        }
        AttentionCommand::Reply { id, message } => {
            if is_js_blank(message) {
                write_stderr_line("EmptyInput: the message is empty");
                return DispatchOutcome::Exit(ExitCode::FAILURE);
            }
            let route = build_reply_route(id);
            let payload = build_reply_payload(message);
            execute_mutating_json_line(Method::Post, &route, &payload, |value| {
                value.is_object().then_some(value)
            })
        }
        AttentionCommand::Resolve { id, all } => {
            let payload = build_resolve_payload(id.as_deref(), *all);
            execute_mutating_json_line(Method::Post, "/api/attention/resolve", &payload, |value| {
                value.is_array().then_some(value)
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_attention_subcommands_and_guardrails() {
        assert_eq!(
            parse(&["attention", "ls"]),
            Some(AttentionCommand::Ls { all: false })
        );
        assert_eq!(
            parse(&["attention", "ls", "--all"]),
            Some(AttentionCommand::Ls { all: true })
        );
        assert_eq!(parse(&["attention", "ls", "-a"]), None);
        assert_eq!(parse(&["attention", "ls", "extra"]), None);

        assert_eq!(
            parse(&["attention", "get", "att_1"]),
            Some(AttentionCommand::Get {
                id: "att_1".to_string(),
            })
        );
        assert_eq!(parse(&["attention", "get"]), None);

        assert_eq!(
            parse(&["attention", "open", "Need decision", "--task", "35"]),
            Some(AttentionCommand::Open {
                summary: "Need decision".to_string(),
                task: Some("35".to_string()),
            })
        );
        assert_eq!(
            parse(&["attention", "open", "--task=T-35", "--", "-lead"]),
            Some(AttentionCommand::Open {
                summary: "-lead".to_string(),
                task: Some("T-35".to_string()),
            })
        );
        assert_eq!(parse(&["attention", "open"]), None);
        assert_eq!(
            parse(&["attention", "open", "a", "--task", "1", "--task", "2"]),
            None
        );

        assert_eq!(
            parse(&["attention", "reply", "att_1", "Approved"]),
            Some(AttentionCommand::Reply {
                id: "att_1".to_string(),
                message: "Approved".to_string(),
            })
        );
        assert_eq!(
            parse(&["attention", "reply", "att_1", "--", "-yes"]),
            Some(AttentionCommand::Reply {
                id: "att_1".to_string(),
                message: "-yes".to_string(),
            })
        );
        assert_eq!(parse(&["attention", "reply", "att_1", "-"]), None);
        assert_eq!(parse(&["attention", "reply", "att_1", "--", "-"]), None);
        assert_eq!(parse(&["attention", "reply", "att_1"]), None);
        assert_eq!(parse(&["attention", "reply", "att_1", "a", "b"]), None);

        assert_eq!(
            parse(&["attention", "resolve", "att_1"]),
            Some(AttentionCommand::Resolve {
                id: Some("att_1".to_string()),
                all: false,
            })
        );
        assert_eq!(
            parse(&["attention", "resolve", "--all"]),
            Some(AttentionCommand::Resolve {
                id: None,
                all: true,
            })
        );
        assert_eq!(
            parse(&["attention", "resolve"]),
            Some(AttentionCommand::Resolve {
                id: None,
                all: false,
            })
        );
        assert_eq!(
            parse(&["attention", "resolve", "att_1", "--all"]),
            Some(AttentionCommand::Resolve {
                id: Some("att_1".to_string()),
                all: true,
            })
        );
        assert_eq!(parse(&["attention", "resolve", "-a"]), None);
        assert_eq!(parse(&["attention", "resolve", "--all", "--all"]), None);
        assert_eq!(parse(&["attention", "resolve", "a", "b"]), None);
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
            serde_json::to_string(&build_reply_payload("Go ahead")).expect("json"),
            r#"{"message":"Go ahead"}"#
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

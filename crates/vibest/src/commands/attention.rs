use serde_json::{Map, Value, json};
use vibest_sock::{Method, encode_uri_component};

use crate::commands::read_text_input;
use crate::parse::Values;
use crate::rpc::{
    DispatchOutcome, execute_get_json_line, execute_mutating_json_line, expect_array, expect_object,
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

pub fn from_values(subcommand: &str, values: &Values) -> Option<AttentionCommand> {
    match subcommand {
        "ls" => Some(AttentionCommand::Ls {
            all: values.flag_bool("all"),
        }),
        "get" => Some(AttentionCommand::Get {
            id: values.arg_string("id")?,
        }),
        "open" => Some(AttentionCommand::Open {
            summary: values.arg_string("summary")?,
            task: values.flag_string("task"),
        }),
        "reply" => Some(AttentionCommand::Reply {
            id: values.arg_string("id")?,
            message: values.arg_string("message")?,
        }),
        "resolve" => Some(AttentionCommand::Resolve {
            id: values.arg_string("id"),
            all: values.flag_bool("all"),
        }),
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
            let text = match read_text_input(message, "message") {
                Ok(text) => text,
                Err(outcome) => return outcome,
            };
            let route = format!("/api/attention/{}/reply", encode_uri_component(id));
            let payload = json!({ "message": text });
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
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<AttentionCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("attention");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::Attention(cmd) => Some(cmd),
            _ => None,
        }
    }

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
        assert_eq!(
            parse(&["reply", "att_1", "-"]),
            Some(AttentionCommand::Reply {
                id: "att_1".to_string(),
                message: "-".to_string(),
            })
        );
        assert_eq!(
            parse(&["reply", "att_1", "--", "-"]),
            Some(AttentionCommand::Reply {
                id: "att_1".to_string(),
                message: "-".to_string(),
            })
        );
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

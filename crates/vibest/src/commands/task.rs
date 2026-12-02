use serde_json::{Map, Value};
use vibest_sock::{Method, encode_uri_component};

use crate::commands::{OptionMatch, match_option_value, parse_single_positional};
use crate::rpc::{DispatchOutcome, execute_get_json_line, execute_mutating_json_line};

const TASK_STATUSES: [&str; 7] = [
    "backlog",
    "todo",
    "in_progress",
    "in_review",
    "blocked",
    "done",
    "canceled",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaskCommand {
    Ls {
        status: Option<String>,
    },
    Get {
        task: String,
    },
    Create {
        title: String,
        status: Option<String>,
        sessions: Vec<String>,
        artifacts: Vec<String>,
    },
    Update {
        task: String,
        title: Option<String>,
        status: Option<String>,
        add_sessions: Vec<String>,
        remove_sessions: Vec<String>,
        add_artifacts: Vec<String>,
        remove_artifacts: Vec<String>,
    },
}

fn is_valid_status(value: &str) -> bool {
    TASK_STATUSES.contains(&value)
}

fn parse_ls(args: &[&str]) -> Option<TaskCommand> {
    let mut status: Option<String> = None;
    let mut index = 0;

    while index < args.len() {
        match match_option_value(args, &mut index, "--status", None) {
            OptionMatch::Matched(value) => {
                if status.is_some() || !is_valid_status(value) {
                    return None;
                }
                status = Some(value.to_string());
            }
            OptionMatch::Invalid | OptionMatch::NoMatch => return None,
        }
    }

    Some(TaskCommand::Ls { status })
}

fn parse_get(args: &[&str]) -> Option<TaskCommand> {
    Some(TaskCommand::Get {
        task: parse_single_positional(args)?,
    })
}

fn parse_create(args: &[&str]) -> Option<TaskCommand> {
    let mut title: Option<String> = None;
    let mut status: Option<String> = None;
    let mut sessions = Vec::new();
    let mut artifacts = Vec::new();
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
            match match_option_value(args, &mut index, "--status", None) {
                OptionMatch::Matched(value) => {
                    if status.is_some() || !is_valid_status(value) {
                        return None;
                    }
                    status = Some(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            match match_option_value(args, &mut index, "--session", None) {
                OptionMatch::Matched(value) => {
                    sessions.push(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            match match_option_value(args, &mut index, "--artifact", None) {
                OptionMatch::Matched(value) => {
                    artifacts.push(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if title.is_some() {
            return None;
        }
        title = Some(arg.to_string());
        index += 1;
    }

    Some(TaskCommand::Create {
        title: title?,
        status,
        sessions,
        artifacts,
    })
}

fn parse_update(args: &[&str]) -> Option<TaskCommand> {
    let mut task: Option<String> = None;
    let mut title: Option<String> = None;
    let mut status: Option<String> = None;
    let mut add_sessions = Vec::new();
    let mut remove_sessions = Vec::new();
    let mut add_artifacts = Vec::new();
    let mut remove_artifacts = Vec::new();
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
            match match_option_value(args, &mut index, "--title", None) {
                OptionMatch::Matched(value) => {
                    if title.is_some() {
                        return None;
                    }
                    title = Some(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            match match_option_value(args, &mut index, "--status", None) {
                OptionMatch::Matched(value) => {
                    if status.is_some() || !is_valid_status(value) {
                        return None;
                    }
                    status = Some(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            match match_option_value(args, &mut index, "--add-session", None) {
                OptionMatch::Matched(value) => {
                    add_sessions.push(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            match match_option_value(args, &mut index, "--remove-session", None) {
                OptionMatch::Matched(value) => {
                    remove_sessions.push(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            match match_option_value(args, &mut index, "--add-artifact", None) {
                OptionMatch::Matched(value) => {
                    add_artifacts.push(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            match match_option_value(args, &mut index, "--remove-artifact", None) {
                OptionMatch::Matched(value) => {
                    remove_artifacts.push(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if task.is_some() {
            return None;
        }
        task = Some(arg.to_string());
        index += 1;
    }

    Some(TaskCommand::Update {
        task: task?,
        title,
        status,
        add_sessions,
        remove_sessions,
        add_artifacts,
        remove_artifacts,
    })
}

pub fn parse(args: &[&str]) -> Option<TaskCommand> {
    let (&first, rest) = args.split_first()?;
    if first != "task" {
        return None;
    }
    let (&subcommand, tail) = rest.split_first()?;
    match subcommand {
        "ls" => parse_ls(tail),
        "get" => parse_get(tail),
        "create" => parse_create(tail),
        "update" => parse_update(tail),
        _ => None,
    }
}

fn string_list(items: &[String]) -> Value {
    Value::Array(items.iter().cloned().map(Value::String).collect())
}

pub fn build_list_route(status: Option<&str>) -> String {
    match status {
        Some(value) => format!("/api/task?status={}", encode_uri_component(value)),
        None => "/api/task".to_string(),
    }
}

pub fn build_item_route(task: &str) -> String {
    format!("/api/task/{}", encode_uri_component(task))
}

pub fn build_create_payload(
    title: &str,
    status: Option<&str>,
    sessions: &[String],
    artifacts: &[String],
) -> Value {
    let mut obj = Map::with_capacity(4);
    obj.insert("title".to_string(), Value::String(title.to_string()));
    if let Some(value) = status {
        obj.insert("status".to_string(), Value::String(value.to_string()));
    }
    obj.insert("sessions".to_string(), string_list(sessions));
    obj.insert("artifacts".to_string(), string_list(artifacts));
    Value::Object(obj)
}

pub fn build_update_payload(
    title: Option<&str>,
    status: Option<&str>,
    add_sessions: &[String],
    remove_sessions: &[String],
    add_artifacts: &[String],
    remove_artifacts: &[String],
) -> Value {
    let mut obj = Map::with_capacity(6);
    if let Some(value) = title {
        obj.insert("title".to_string(), Value::String(value.to_string()));
    }
    if let Some(value) = status {
        obj.insert("status".to_string(), Value::String(value.to_string()));
    }
    obj.insert("addSessions".to_string(), string_list(add_sessions));
    obj.insert("removeSessions".to_string(), string_list(remove_sessions));
    obj.insert("addArtifacts".to_string(), string_list(add_artifacts));
    obj.insert("removeArtifacts".to_string(), string_list(remove_artifacts));
    Value::Object(obj)
}

pub fn run(command: &TaskCommand) -> DispatchOutcome {
    match command {
        TaskCommand::Ls { status } => {
            let route = build_list_route(status.as_deref());
            execute_get_json_line(&route, |value| value.is_array().then_some(value))
        }
        TaskCommand::Get { task } => {
            let route = build_item_route(task);
            execute_get_json_line(&route, |value| value.is_object().then_some(value))
        }
        TaskCommand::Create {
            title,
            status,
            sessions,
            artifacts,
        } => {
            let payload = build_create_payload(title, status.as_deref(), sessions, artifacts);
            execute_mutating_json_line(Method::Post, "/api/task", &payload, |value| {
                value.is_object().then_some(value)
            })
        }
        TaskCommand::Update {
            task,
            title,
            status,
            add_sessions,
            remove_sessions,
            add_artifacts,
            remove_artifacts,
        } => {
            let route = build_item_route(task);
            let payload = build_update_payload(
                title.as_deref(),
                status.as_deref(),
                add_sessions,
                remove_sessions,
                add_artifacts,
                remove_artifacts,
            );
            execute_mutating_json_line(Method::Patch, &route, &payload, |value| {
                value.is_object().then_some(value)
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_task_subcommands_and_guardrails() {
        assert_eq!(
            parse(&["task", "ls"]),
            Some(TaskCommand::Ls { status: None })
        );
        assert_eq!(
            parse(&["task", "ls", "--status", "in_progress"]),
            Some(TaskCommand::Ls {
                status: Some("in_progress".to_string()),
            })
        );
        assert_eq!(
            parse(&["task", "ls", "--status=done"]),
            Some(TaskCommand::Ls {
                status: Some("done".to_string()),
            })
        );
        assert_eq!(parse(&["task", "ls", "--status", "bogus"]), None);
        assert_eq!(
            parse(&["task", "ls", "--status", "todo", "--status", "done"]),
            None
        );
        assert_eq!(parse(&["task", "ls", "extra"]), None);

        assert_eq!(
            parse(&["task", "get", "T-12"]),
            Some(TaskCommand::Get {
                task: "T-12".to_string(),
            })
        );
        assert_eq!(
            parse(&["task", "get", "--", "-ref"]),
            Some(TaskCommand::Get {
                task: "-ref".to_string(),
            })
        );
        assert_eq!(parse(&["task", "get"]), None);
        assert_eq!(parse(&["task", "get", "1", "2"]), None);

        assert_eq!(
            parse(&[
                "task",
                "create",
                "--status",
                "in_progress",
                "--session",
                "ses_1",
                "--session=ses_2",
                "--artifact",
                "artifacts/plan.md",
                "--",
                "-leading title",
            ]),
            Some(TaskCommand::Create {
                title: "-leading title".to_string(),
                status: Some("in_progress".to_string()),
                sessions: vec!["ses_1".to_string(), "ses_2".to_string()],
                artifacts: vec!["artifacts/plan.md".to_string()],
            })
        );
        assert_eq!(parse(&["task", "create"]), None);
        assert_eq!(parse(&["task", "create", "a", "--status", "bad"]), None);
        assert_eq!(parse(&["task", "create", "a", "b"]), None);

        assert_eq!(
            parse(&[
                "task",
                "update",
                "35",
                "--title",
                "Renamed",
                "--status=in_review",
                "--add-session",
                "ses_1",
                "--remove-session=ses_2",
                "--add-artifact",
                "https://example.com",
                "--remove-artifact",
                "artifacts/old.md",
            ]),
            Some(TaskCommand::Update {
                task: "35".to_string(),
                title: Some("Renamed".to_string()),
                status: Some("in_review".to_string()),
                add_sessions: vec!["ses_1".to_string()],
                remove_sessions: vec!["ses_2".to_string()],
                add_artifacts: vec!["https://example.com".to_string()],
                remove_artifacts: vec!["artifacts/old.md".to_string()],
            })
        );
        assert_eq!(parse(&["task", "update"]), None);
        assert_eq!(
            parse(&["task", "update", "1", "--title", "a", "--title", "b"]),
            None
        );
        assert_eq!(parse(&["task", "update", "1", "--status", "nope"]), None);
        assert_eq!(parse(&["task", "list"]), None);
    }

    #[test]
    fn build_payloads_match_typescript_key_order_and_omissions() {
        assert_eq!(
            serde_json::to_string(&build_create_payload("Ship it", None, &[], &[])).expect("json"),
            r#"{"title":"Ship it","sessions":[],"artifacts":[]}"#
        );
        assert_eq!(
            serde_json::to_string(&build_create_payload(
                "Ship it",
                Some("todo"),
                &["ses_1".to_string()],
                &["artifacts/a.md".to_string()],
            ))
            .expect("json"),
            r#"{"title":"Ship it","status":"todo","sessions":["ses_1"],"artifacts":["artifacts/a.md"]}"#
        );
        assert_eq!(
            serde_json::to_string(&build_update_payload(
                None,
                Some("done"),
                &[],
                &[],
                &[],
                &[],
            ))
            .expect("json"),
            r#"{"status":"done","addSessions":[],"removeSessions":[],"addArtifacts":[],"removeArtifacts":[]}"#
        );
    }
}

use serde_json::{Map, Value};
use vibest_sock::{Method, encode_uri_component};

use crate::commands::{
    build_query, parse_single_option, parse_single_positional, take_option_many, take_option_once,
};
use crate::rpc::{
    DispatchOutcome, execute_get_json_line, execute_mutating_json_line, expect_array, expect_object,
};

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

fn validate_status(status: Option<String>) -> Option<Option<String>> {
    match status {
        Some(value) if TASK_STATUSES.contains(&value.as_str()) => Some(Some(value)),
        Some(_) => None,
        None => Some(None),
    }
}

fn parse_ls(args: &[&str]) -> Option<TaskCommand> {
    let status = validate_status(parse_single_option(args, "--status")?)?;
    Some(TaskCommand::Ls { status })
}

fn parse_get(args: &[&str]) -> Option<TaskCommand> {
    Some(TaskCommand::Get {
        task: parse_single_positional(args)?,
    })
}

fn parse_create(args: &[&str]) -> Option<TaskCommand> {
    let mut title = None;
    let mut status = None;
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
            if take_option_once(args, &mut index, "--status", None, &mut status)?
                || take_option_many(args, &mut index, "--session", &mut sessions)?
                || take_option_many(args, &mut index, "--artifact", &mut artifacts)?
            {
                continue;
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
        status: validate_status(status)?,
        sessions,
        artifacts,
    })
}

fn parse_update(args: &[&str]) -> Option<TaskCommand> {
    let mut task = None;
    let mut title = None;
    let mut status = None;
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
            if take_option_once(args, &mut index, "--title", None, &mut title)?
                || take_option_once(args, &mut index, "--status", None, &mut status)?
                || take_option_many(args, &mut index, "--add-session", &mut add_sessions)?
                || take_option_many(args, &mut index, "--remove-session", &mut remove_sessions)?
                || take_option_many(args, &mut index, "--add-artifact", &mut add_artifacts)?
                || take_option_many(args, &mut index, "--remove-artifact", &mut remove_artifacts)?
            {
                continue;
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
        status: validate_status(status)?,
        add_sessions,
        remove_sessions,
        add_artifacts,
        remove_artifacts,
    })
}

pub fn parse(args: &[&str]) -> Option<TaskCommand> {
    let (&subcommand, tail) = args.split_first()?;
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

fn build_create_payload(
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

fn build_update_payload(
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
            let route = build_query("/api/task", &[("status", status.as_deref())]);
            execute_get_json_line(&route, expect_array)
        }
        TaskCommand::Get { task } => {
            let route = format!("/api/task/{}", encode_uri_component(task));
            execute_get_json_line(&route, expect_object)
        }
        TaskCommand::Create {
            title,
            status,
            sessions,
            artifacts,
        } => {
            let payload = build_create_payload(title, status.as_deref(), sessions, artifacts);
            execute_mutating_json_line(Method::Post, "/api/task", &payload, expect_object)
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
            let route = format!("/api/task/{}", encode_uri_component(task));
            let payload = build_update_payload(
                title.as_deref(),
                status.as_deref(),
                add_sessions,
                remove_sessions,
                add_artifacts,
                remove_artifacts,
            );
            execute_mutating_json_line(Method::Patch, &route, &payload, expect_object)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_task_subcommands_and_guardrails() {
        assert_eq!(parse(&["ls"]), Some(TaskCommand::Ls { status: None }));
        assert_eq!(
            parse(&["ls", "--status", "in_progress"]),
            Some(TaskCommand::Ls {
                status: Some("in_progress".to_string()),
            })
        );
        assert_eq!(
            parse(&["ls", "--status=done"]),
            Some(TaskCommand::Ls {
                status: Some("done".to_string()),
            })
        );
        assert_eq!(parse(&["ls", "--status", "bogus"]), None);
        assert_eq!(parse(&["ls", "--status", "todo", "--status", "done"]), None);
        assert_eq!(parse(&["ls", "extra"]), None);

        assert_eq!(
            parse(&["get", "T-12"]),
            Some(TaskCommand::Get {
                task: "T-12".to_string(),
            })
        );
        assert_eq!(
            parse(&["get", "--", "-ref"]),
            Some(TaskCommand::Get {
                task: "-ref".to_string(),
            })
        );
        assert_eq!(parse(&["get"]), None);
        assert_eq!(parse(&["get", "1", "2"]), None);

        assert_eq!(
            parse(&[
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
        assert_eq!(parse(&["create"]), None);
        assert_eq!(parse(&["create", "a", "--status", "bad"]), None);
        assert_eq!(parse(&["create", "a", "b"]), None);

        assert_eq!(
            parse(&[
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
        assert_eq!(parse(&["update"]), None);
        assert_eq!(
            parse(&["update", "1", "--title", "a", "--title", "b"]),
            None
        );
        assert_eq!(parse(&["update", "1", "--status", "nope"]), None);
        assert_eq!(parse(&["list"]), None);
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

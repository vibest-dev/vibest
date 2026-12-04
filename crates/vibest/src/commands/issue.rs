use serde_json::{Map, Value};
use std::process::ExitCode;
use vibest_sock::{Method, encode_uri_component};

use crate::commands::build_query;
use crate::parse::Values;
use crate::rpc::{execute_get_json_line, execute_mutating_json_line, expect_array, expect_object};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IssueCommand {
    Ls {
        status: Option<String>,
    },
    Get {
        issue: String,
    },
    Create {
        title: String,
        status: Option<String>,
        sessions: Vec<String>,
        artifacts: Vec<String>,
    },
    Update {
        issue: String,
        title: Option<String>,
        status: Option<String>,
        add_sessions: Vec<String>,
        remove_sessions: Vec<String>,
        add_artifacts: Vec<String>,
        remove_artifacts: Vec<String>,
    },
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<IssueCommand> {
    match subcommand {
        "ls" => Some(IssueCommand::Ls {
            status: values.flag_string("status"),
        }),
        "get" => Some(IssueCommand::Get {
            issue: values.arg_string("issue")?,
        }),
        "create" => Some(IssueCommand::Create {
            title: values.arg_string("title")?,
            status: values.flag_string("status"),
            sessions: values.flag_list("session"),
            artifacts: values.flag_list("artifact"),
        }),
        "update" => Some(IssueCommand::Update {
            issue: values.arg_string("issue")?,
            title: values.flag_string("title"),
            status: values.flag_string("status"),
            add_sessions: values.flag_list("add-session"),
            remove_sessions: values.flag_list("remove-session"),
            add_artifacts: values.flag_list("add-artifact"),
            remove_artifacts: values.flag_list("remove-artifact"),
        }),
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

pub fn run(command: &IssueCommand) -> ExitCode {
    match command {
        IssueCommand::Ls { status } => {
            let route = build_query("/api/issue", &[("status", status.as_deref())]);
            execute_get_json_line(&route, expect_array)
        }
        IssueCommand::Get { issue } => {
            let route = format!("/api/issue/{}", encode_uri_component(issue));
            execute_get_json_line(&route, crate::commands::ls::transform_response)
        }
        IssueCommand::Create {
            title,
            status,
            sessions,
            artifacts,
        } => {
            let payload = build_create_payload(title, status.as_deref(), sessions, artifacts);
            execute_mutating_json_line(Method::Post, "/api/issue", &payload, expect_object)
        }
        IssueCommand::Update {
            issue,
            title,
            status,
            add_sessions,
            remove_sessions,
            add_artifacts,
            remove_artifacts,
        } => {
            let route = format!("/api/issue/{}", encode_uri_component(issue));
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
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<IssueCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("issue");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::Issue(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_issue_subcommands_and_guardrails() {
        assert_eq!(parse(&["ls"]), Some(IssueCommand::Ls { status: None }));
        assert_eq!(
            parse(&["ls", "--status", "in_progress"]),
            Some(IssueCommand::Ls {
                status: Some("in_progress".to_string()),
            })
        );
        assert_eq!(
            parse(&["ls", "--status=done"]),
            Some(IssueCommand::Ls {
                status: Some("done".to_string()),
            })
        );
        assert_eq!(parse(&["ls", "--status", "bogus"]), None);
        assert_eq!(parse(&["ls", "--status", "todo", "--status", "done"]), None);
        assert_eq!(parse(&["ls", "extra"]), None);

        assert_eq!(
            parse(&["get", "I-12"]),
            Some(IssueCommand::Get {
                issue: "I-12".to_string(),
            })
        );
        assert_eq!(
            parse(&["get", "--", "-ref"]),
            Some(IssueCommand::Get {
                issue: "-ref".to_string(),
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
            Some(IssueCommand::Create {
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
            Some(IssueCommand::Update {
                issue: "35".to_string(),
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

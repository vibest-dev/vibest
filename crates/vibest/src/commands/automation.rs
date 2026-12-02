use serde_json::json;
use vibest_sock::{Method, encode_uri_component};

use crate::commands::{build_query, execute_mutating_void};
use crate::parse::Values;
use crate::rpc::{
    DispatchOutcome, execute_get_json_line, execute_post_json_line, expect_array, expect_object,
    write_json_line,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AutomationCommand {
    Ls {
        status: Option<String>,
        session: Option<String>,
        project: Option<String>,
    },
    Pause {
        id: String,
    },
    Resume {
        id: String,
    },
    Remove {
        id: String,
    },
}

fn non_empty_id(values: &Values) -> Option<String> {
    values.arg_string("id").filter(|id| !id.is_empty())
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<AutomationCommand> {
    match subcommand {
        "ls" => Some(AutomationCommand::Ls {
            status: values.flag_string("status"),
            session: values.flag_string("session"),
            project: values.flag_string("project"),
        }),
        "pause" => Some(AutomationCommand::Pause {
            id: non_empty_id(values)?,
        }),
        "resume" => Some(AutomationCommand::Resume {
            id: non_empty_id(values)?,
        }),
        "remove" => Some(AutomationCommand::Remove {
            id: non_empty_id(values)?,
        }),
        _ => None,
    }
}

pub fn run(command: &AutomationCommand) -> DispatchOutcome {
    match command {
        AutomationCommand::Ls {
            status,
            session,
            project,
        } => {
            let route = build_query(
                "/api/automation",
                &[
                    ("status", status.as_deref()),
                    ("sessionId", session.as_deref()),
                    ("projectId", project.as_deref()),
                ],
            );
            execute_get_json_line(&route, expect_array)
        }
        AutomationCommand::Pause { id } => {
            let route = format!("/api/automation/{}/pause", encode_uri_component(id));
            execute_post_json_line(&route, None, expect_object)
        }
        AutomationCommand::Resume { id } => {
            let route = format!("/api/automation/{}/resume", encode_uri_component(id));
            execute_post_json_line(&route, None, expect_object)
        }
        AutomationCommand::Remove { id } => {
            let route = format!("/api/automation/{}", encode_uri_component(id));
            execute_mutating_void(Method::Delete, &route, || {
                write_json_line(&json!({ "removed": id }))
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<AutomationCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("automation");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::Automation(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_automation_subcommands_and_aliases() {
        assert_eq!(
            parse(&["ls"]),
            Some(AutomationCommand::Ls {
                status: None,
                session: None,
                project: None,
            })
        );
        assert_eq!(
            parse(&[
                "ls",
                "--status",
                "paused",
                "--session=ses_1",
                "--project",
                "prj_1"
            ]),
            Some(AutomationCommand::Ls {
                status: Some("paused".to_string()),
                session: Some("ses_1".to_string()),
                project: Some("prj_1".to_string()),
            })
        );
        assert_eq!(parse(&["ls", "--status", "bogus"]), None);
        assert_eq!(
            parse(&["pause", "aut_1"]),
            Some(AutomationCommand::Pause {
                id: "aut_1".to_string(),
            })
        );
        assert_eq!(
            parse(&["resume", "aut_1"]),
            Some(AutomationCommand::Resume {
                id: "aut_1".to_string(),
            })
        );
        assert_eq!(
            parse(&["remove", "aut_1"]),
            Some(AutomationCommand::Remove {
                id: "aut_1".to_string(),
            })
        );
        assert_eq!(
            parse(&["rm", "aut_1"]),
            Some(AutomationCommand::Remove {
                id: "aut_1".to_string(),
            })
        );
        assert_eq!(parse(&["pause", ""]), None);
        assert_eq!(parse(&["rm"]), None);
        assert_eq!(parse(&["create", "job"]), None);
    }
}

use std::process::ExitCode;
mod create;

use serde_json::{Value, json};
use vibest_api::encode_uri_component;
use vibest_sock::Method;

use std::fs;

use vibest_api_types::AutomationUpdateInput;

use crate::commands::api_bridge::{resolve_from_cwd, run_vibest, write_transformed_json};
use crate::commands::{build_query, execute_mutating_void, non_empty_id};
use crate::parse::Values;
use crate::rpc::{
    execute_get_json_line, execute_post_json_line, expect_array, expect_object, write_json_line,
    write_stderr_line,
};

pub use self::create::AutomationCreateOptions;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AutomationCommand {
    Create(Box<AutomationCreateOptions>),
    Ls {
        status: Option<String>,
        session: Option<String>,
        project: Option<String>,
    },
    Get {
        id: String,
    },
    Pause {
        id: String,
    },
    Resume {
        id: String,
    },
    Update {
        id: String,
        code: Option<String>,
        code_file: Option<String>,
    },
    Remove {
        id: String,
    },
    RunNow {
        id: String,
    },
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<AutomationCommand> {
    match subcommand {
        "create" => Some(AutomationCommand::Create(Box::new(
            AutomationCreateOptions {
                name: values.arg_string("name")?,
                at: values.flag_string("at"),
                every: values.flag_string("every"),
                cron: values.flag_string("cron"),
                event_server: values.flag_string("event-server"),
                event: values.flag_string("event"),
                event_args: values.flag_string("event-args"),
                tz: values.flag_string("tz"),
                expires: values.flag_string("expires"),
                prompt: values.flag_string("prompt"),
                code: values.flag_string("code"),
                code_file: values.flag_string("code-file"),
                args: values.flag_string("args"),
                session: values.flag_string("session"),
                agent: values.flag_string("agent"),
            },
        ))),
        "ls" => Some(AutomationCommand::Ls {
            status: values.flag_string("status"),
            session: values.flag_string("session"),
            project: values.flag_string("project"),
        }),
        "get" => Some(AutomationCommand::Get {
            id: non_empty_id(values)?,
        }),
        "pause" => Some(AutomationCommand::Pause {
            id: non_empty_id(values)?,
        }),
        "resume" => Some(AutomationCommand::Resume {
            id: non_empty_id(values)?,
        }),
        "update" => Some(AutomationCommand::Update {
            id: non_empty_id(values)?,
            code: values.flag_string("code"),
            code_file: values.flag_string("code-file"),
        }),
        "remove" => Some(AutomationCommand::Remove {
            id: non_empty_id(values)?,
        }),
        "run-now" => Some(AutomationCommand::RunNow {
            id: non_empty_id(values)?,
        }),
        _ => None,
    }
}

fn run_get(id: &str) -> ExitCode {
    let route = format!("/api/automation/{}", encode_uri_component(id));
    run_vibest(|client, _| async move {
        let value: Value = client.get_json(&route).await?;
        write_transformed_json(value, expect_object)
    })
}

fn run_update(id: &str, code: Option<&str>, code_file: Option<&str>) -> ExitCode {
    let script = match (code, code_file) {
        (Some(text), None) => text.to_string(),
        (None, Some(path_arg)) => {
            let resolved = resolve_from_cwd(path_arg).unwrap_or_else(|| path_arg.to_string());
            match fs::read_to_string(&resolved) {
                Ok(text) => text,
                Err(error) => {
                    write_stderr_line(&format!(
                        "AutomationInvalidError: Failed to read {path_arg}: {error}"
                    ));
                    return ExitCode::FAILURE;
                }
            }
        }
        _ => {
            write_stderr_line(
                "AutomationInvalidError: Specify the new script with exactly one of --code or --code-file",
            );
            return ExitCode::FAILURE;
        }
    };
    let route = format!("/api/automation/{}", encode_uri_component(id));
    let payload = AutomationUpdateInput { code: script };
    run_vibest(|client, _| async move {
        let value: Value = client.patch_json(&route, &payload).await?;
        write_transformed_json(value, expect_object)
    })
}

fn run_now(id: &str) -> ExitCode {
    let route = format!("/api/automation/{}/run-now", encode_uri_component(id));
    run_vibest(|client, _| async move {
        let value: Value = client.post_empty_json(&route).await?;
        write_transformed_json(value, expect_object)
    })
}

pub fn run(command: &AutomationCommand) -> ExitCode {
    match command {
        AutomationCommand::Create(opts) => create::run_create(opts),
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
        AutomationCommand::Get { id } => run_get(id),
        AutomationCommand::Pause { id } => {
            let route = format!("/api/automation/{}/pause", encode_uri_component(id));
            execute_post_json_line(&route, None, expect_object)
        }
        AutomationCommand::Resume { id } => {
            let route = format!("/api/automation/{}/resume", encode_uri_component(id));
            execute_post_json_line(&route, None, expect_object)
        }
        AutomationCommand::Update {
            id,
            code,
            code_file,
        } => run_update(id, code.as_deref(), code_file.as_deref()),
        AutomationCommand::Remove { id } => {
            let route = format!("/api/automation/{}", encode_uri_component(id));
            execute_mutating_void(Method::Delete, &route, || {
                write_json_line(&json!({ "removed": id }))
            })
        }
        AutomationCommand::RunNow { id } => run_now(id),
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
            parse(&["get", "aut_1"]),
            Some(AutomationCommand::Get {
                id: "aut_1".to_string(),
            })
        );
        assert_eq!(
            parse(&["run-now", "aut_1"]),
            Some(AutomationCommand::RunNow {
                id: "aut_1".to_string(),
            })
        );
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
        assert_eq!(parse(&["get", ""]), None);
        assert_eq!(parse(&["run-now", ""]), None);
        assert_eq!(parse(&["rm"]), None);
        assert!(matches!(
            parse(&["create", "job", "--every", "5m", "--prompt", "hi"]),
            Some(AutomationCommand::Create(_))
        ));
    }
}

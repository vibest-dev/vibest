use std::process::ExitCode;
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{Map, Value, json};
use vibest_api::CallerHeaders;
use vibest_api_types::{
    ProjectArchiveRequest, ProjectArchiveResponse, ProjectCloneRequest, ProjectCloneStep,
    ProjectCreateRequest, ProjectCreateResponse, ProjectMoveRequest, ProjectMoveResponse,
    ProjectOpenRequest, ProjectOpenResponse, ProjectSearchQuery, ProjectSearchQueryKind,
    ProjectSearchResponse, ProjectUnarchiveRequest, ProjectUnarchiveResponse, capabilities,
    endpoints,
};

use crate::caller::require_user;
use crate::commands::api_bridge::{
    BridgeError, is_project_prefix, resolve_from_cwd, run_vibest, run_vibest_with_headers,
    write_json_line,
};
use crate::parse::Values;
use crate::rpc::{
    DispatchOutcome, execute_get_json_line, expect_array, expect_object, write_stderr_line,
};

const CREATE_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProjectCommand {
    Ls {
        all: bool,
    },
    Get,
    Create {
        directory: String,
        from: Vec<String>,
    },
    Clone {
        url: String,
        machine: Option<String>,
        dir: Option<String>,
    },
    Add {
        directory: String,
    },
    Move {
        old_directory: String,
    },
    Archive {
        project: String,
        force: bool,
    },
    Unarchive {
        project: String,
    },
    Search {
        query: String,
        kind: Option<String>,
    },
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<ProjectCommand> {
    match subcommand {
        "ls" => Some(ProjectCommand::Ls {
            all: values.flag_bool("all"),
        }),
        "get" => Some(ProjectCommand::Get),
        "create" => Some(ProjectCommand::Create {
            directory: values.arg_string("directory")?,
            from: values.flag_list("from"),
        }),
        "clone" => Some(ProjectCommand::Clone {
            url: values.arg_string("url")?,
            machine: values.flag_string("machine"),
            dir: values.flag_string("dir"),
        }),
        "add" => Some(ProjectCommand::Add {
            directory: values.arg_string("directory")?,
        }),
        "move" => Some(ProjectCommand::Move {
            old_directory: values.arg_string("old-directory")?,
        }),
        "archive" => Some(ProjectCommand::Archive {
            project: values.arg_string("project")?,
            force: values.flag_bool("force"),
        }),
        "unarchive" => Some(ProjectCommand::Unarchive {
            project: values.arg_string("project")?,
        }),
        "search" => Some(ProjectCommand::Search {
            query: values.arg_string("query")?,
            kind: values.flag_string("kind"),
        }),
        _ => None,
    }
}

fn run_ls(all: bool) -> DispatchOutcome {
    if let Some(outcome) = require_user("project ls") {
        return outcome;
    }
    let route = if all {
        "/api/project/list?all=true"
    } else {
        "/api/project/list?all=false"
    };
    execute_get_json_line(route, expect_array)
}

fn run_get() -> DispatchOutcome {
    execute_get_json_line("/api/project/info", expect_object)
}

fn format_clone_output(project_id: String, directory: String, machine: Option<&str>) -> Value {
    let mut out = Map::with_capacity(3);
    out.insert("projectId".to_string(), Value::String(project_id));
    out.insert("directory".to_string(), Value::String(directory));
    if let Some(name) = machine {
        out.insert("machine".to_string(), Value::String(name.to_string()));
    }
    Value::Object(out)
}

fn parse_search_kind(kind: &str) -> Result<ProjectSearchQueryKind, ()> {
    match kind {
        "memories" => Ok(ProjectSearchQueryKind::Memories),
        "artifacts" => Ok(ProjectSearchQueryKind::Artifacts),
        _ => Err(()),
    }
}

fn run_create(directory: &str, from: &[String]) -> DispatchOutcome {
    if let Some(outcome) = require_user("project create") {
        return outcome;
    }
    let payload = ProjectCreateRequest {
        directory: directory.to_string(),
        from: from.to_vec(),
    };
    run_vibest(|client, _| async move {
        let created: ProjectCreateResponse = client
            .with_timeout(CREATE_TIMEOUT)
            .post_json(endpoints::PROJECT_CREATE.path, &payload)
            .await?;
        for folder in &created.folders {
            if folder.uncommitted.is_empty() {
                continue;
            }
            let lines = folder
                .uncommitted
                .iter()
                .map(|line| format!("  {line}"))
                .collect::<Vec<_>>()
                .join("\n");
            write_stderr_line(&format!(
                "warning: {}: uncommitted changes were not copied:\n{lines}",
                folder.source
            ));
        }
        write_json_line(&created)
    })
}

fn run_clone(url: &str, machine: Option<&str>, dir: Option<&str>) -> DispatchOutcome {
    let directory = match (dir, machine) {
        (Some(raw), None) => match resolve_from_cwd(raw) {
            Some(resolved) => Some(resolved),
            None => {
                write_stderr_line("IoError: could not determine current directory");
                return DispatchOutcome::Exit(ExitCode::FAILURE);
            }
        },
        (Some(raw), Some(_)) => Some(raw.to_string()),
        (None, _) => None,
    };
    let payload = ProjectCloneRequest {
        url: url.to_string(),
        directory,
        machine: machine.map(str::to_owned),
    };
    let machine_owned = machine.map(str::to_owned);
    run_vibest(|client, ping| async move {
        let supported = ping
            .capabilities
            .as_ref()
            .and_then(|caps| caps.get(capabilities::PROJECT_CLONE))
            .copied()
            .unwrap_or(false);
        if !supported {
            return Err(BridgeError::Custom(
                "ProjectCloneFailed: this vibestd does not clone projects; run vibest update"
                    .to_string(),
            ));
        }

        let mut stream = client
            .post_sse::<ProjectCloneRequest, ProjectCloneStep>(
                endpoints::PROJECT_CLONE.path,
                &payload,
            )
            .await?;
        let mut last: Option<ProjectCloneStep> = None;
        while let Some(item) = stream.next().await {
            let step = item?;
            if let ProjectCloneStep::Progress(ref progress) = step {
                write_stderr_line(&progress.progress);
            }
            last = Some(step);
        }

        match last {
            Some(ProjectCloneStep::ProjectId(done)) => {
                let output =
                    format_clone_output(done.project_id, done.directory, machine_owned.as_deref());
                write_json_line(&output)
            }
            _ => Err(BridgeError::Custom(
                "ProjectCloneFailed: the clone ended without a project".to_string(),
            )),
        }
    })
}

fn run_add(directory: &str) -> DispatchOutcome {
    if let Some(outcome) = require_user("project add") {
        return outcome;
    }
    let Some(repository_root) = resolve_from_cwd(directory) else {
        write_stderr_line("IoError: could not determine current directory");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    let headers = CallerHeaders::cli(repository_root);
    let payload = ProjectOpenRequest {
        directory: None,
        machine: None,
    };
    run_vibest_with_headers(headers, true, |client, _| async move {
        let opened: ProjectOpenResponse = client
            .post_json(endpoints::PROJECT_OPEN.path, &payload)
            .await?;
        write_json_line(&opened)
    })
}

fn run_move(old_directory: &str) -> DispatchOutcome {
    if let Some(outcome) = require_user("project move") {
        return outcome;
    }
    let Some(from) = resolve_from_cwd(old_directory) else {
        write_stderr_line("IoError: could not determine current directory");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    let payload = ProjectMoveRequest {
        from,
        directory: None,
    };
    run_vibest(|client, _| async move {
        let moved: ProjectMoveResponse = client
            .post_json(endpoints::PROJECT_MOVE.path, &payload)
            .await?;
        for command in &moved.manual {
            write_stderr_line(&format!(
                "a worktree of yours still names the old place; to repair it, run: {command}"
            ));
        }
        write_json_line(&moved)
    })
}

fn run_archive(raw_project: &str, force: bool) -> DispatchOutcome {
    if let Some(outcome) = require_user("project archive") {
        return outcome;
    }
    let project = if is_project_prefix(raw_project) {
        raw_project.to_string()
    } else {
        let Some(resolved) = resolve_from_cwd(raw_project) else {
            write_stderr_line("IoError: could not determine current directory");
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        };
        resolved
    };
    let payload = ProjectArchiveRequest {
        project,
        force: Some(force),
    };
    run_vibest(|client, _| async move {
        let archived: ProjectArchiveResponse = client
            .post_json(endpoints::PROJECT_ARCHIVE.path, &payload)
            .await?;
        for worktree in &archived.kept_worktrees {
            write_stderr_line(&format!(
                "kept {worktree}: it has changes; remove it yourself once you no longer need them"
            ));
        }
        write_json_line(&archived)
    })
}

fn run_unarchive(project: &str) -> DispatchOutcome {
    if let Some(outcome) = require_user("project unarchive") {
        return outcome;
    }
    let payload = ProjectUnarchiveRequest {
        project: project.to_string(),
    };
    run_vibest(|client, _| async move {
        let unarchived: ProjectUnarchiveResponse = client
            .post_json(endpoints::PROJECT_UNARCHIVE.path, &payload)
            .await?;
        write_json_line(&unarchived)
    })
}

fn run_search(query: &str, kind: Option<&str>) -> DispatchOutcome {
    let Ok(parsed_kind) = kind.map(parse_search_kind).transpose() else {
        write_stderr_line("InvalidInput: invalid --kind value");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    let params = ProjectSearchQuery {
        query: query.to_string(),
        kind: parsed_kind,
    };
    run_vibest(|client, _| async move {
        let hits: ProjectSearchResponse = client
            .get_json_query(endpoints::PROJECT_SEARCH.path, &params)
            .await?;
        write_json_line(&json!({ "hits": hits }))
    })
}

pub fn run(command: &ProjectCommand) -> DispatchOutcome {
    match command {
        ProjectCommand::Ls { all } => run_ls(*all),
        ProjectCommand::Get => run_get(),
        ProjectCommand::Create { directory, from } => run_create(directory, from),
        ProjectCommand::Clone { url, machine, dir } => {
            run_clone(url, machine.as_deref(), dir.as_deref())
        }
        ProjectCommand::Add { directory } => run_add(directory),
        ProjectCommand::Move { old_directory } => run_move(old_directory),
        ProjectCommand::Archive { project, force } => run_archive(project, *force),
        ProjectCommand::Unarchive { project } => run_unarchive(project),
        ProjectCommand::Search { query, kind } => run_search(query, kind.as_deref()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{Command, parse};

    #[test]
    fn parse_project_subcommands() {
        assert_eq!(
            parse(&["project", "ls"]),
            Some(Command::Project(ProjectCommand::Ls { all: false }))
        );
        assert_eq!(
            parse(&["project", "ls", "--all"]),
            Some(Command::Project(ProjectCommand::Ls { all: true }))
        );
        assert_eq!(
            parse(&["project", "ls", "--no-all"]),
            Some(Command::Project(ProjectCommand::Ls { all: false }))
        );
        assert_eq!(
            parse(&["project", "get"]),
            Some(Command::Project(ProjectCommand::Get))
        );
        assert_eq!(
            parse(&[
                "project",
                "create",
                "/tmp/combo",
                "--from",
                "/a",
                "--from",
                "/b"
            ]),
            Some(Command::Project(ProjectCommand::Create {
                directory: "/tmp/combo".to_string(),
                from: vec!["/a".to_string(), "/b".to_string()],
            }))
        );
        assert_eq!(
            parse(&[
                "project",
                "clone",
                "https://example.com/repo.git",
                "--machine",
                "mini",
                "--dir",
                "custom"
            ]),
            Some(Command::Project(ProjectCommand::Clone {
                url: "https://example.com/repo.git".to_string(),
                machine: Some("mini".to_string()),
                dir: Some("custom".to_string()),
            }))
        );
        assert_eq!(
            parse(&["project", "add"]),
            Some(Command::Project(ProjectCommand::Add {
                directory: ".".to_string(),
            }))
        );
        assert_eq!(
            parse(&["project", "add", "/tmp/repo"]),
            Some(Command::Project(ProjectCommand::Add {
                directory: "/tmp/repo".to_string(),
            }))
        );
        assert_eq!(
            parse(&["project", "move", "/old/path"]),
            Some(Command::Project(ProjectCommand::Move {
                old_directory: "/old/path".to_string(),
            }))
        );
        assert_eq!(
            parse(&["project", "archive", "--force", "prj_12345678"]),
            Some(Command::Project(ProjectCommand::Archive {
                project: "prj_12345678".to_string(),
                force: true,
            }))
        );
        assert_eq!(
            parse(&["project", "archive"]),
            Some(Command::Project(ProjectCommand::Archive {
                project: ".".to_string(),
                force: false,
            }))
        );
        assert_eq!(
            parse(&["project", "unarchive", "prj_12345678"]),
            Some(Command::Project(ProjectCommand::Unarchive {
                project: "prj_12345678".to_string(),
            }))
        );
        assert_eq!(
            parse(&["project", "search", "needle", "--kind", "memories"]),
            Some(Command::Project(ProjectCommand::Search {
                query: "needle".to_string(),
                kind: Some("memories".to_string()),
            }))
        );
        assert_eq!(parse(&["project", "ls", "-a"]), None);
        assert_eq!(parse(&["project", "ls", "extra"]), None);
        assert_eq!(parse(&["project", "get", "prj_1"]), None);
        assert_eq!(parse(&["project"]), None);
    }

    #[test]
    fn format_clone_output_preserves_field_order_and_optional_machine() {
        assert_eq!(
            serde_json::to_string(&format_clone_output(
                "prj_1".to_string(),
                "/code/app".to_string(),
                None
            ))
            .expect("json"),
            r#"{"projectId":"prj_1","directory":"/code/app"}"#
        );
        assert_eq!(
            serde_json::to_string(&format_clone_output(
                "prj_1".to_string(),
                "/code/app".to_string(),
                Some("mini")
            ))
            .expect("json"),
            r#"{"projectId":"prj_1","directory":"/code/app","machine":"mini"}"#
        );
    }
}

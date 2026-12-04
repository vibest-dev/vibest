use std::process::ExitCode;
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{Map, Value};
use vibest_api::CallerHeaders;
use vibest_api_types::{
    ProjectArchiveRequest, ProjectArchiveResponse, ProjectCloneRequest, ProjectCloneStep,
    ProjectCreateRequest, ProjectCreateResponse, ProjectMoveRequest, ProjectMoveResponse,
    ProjectOpenRequest, ProjectOpenResponse, capabilities, endpoints,
};

use crate::caller::require_user;
use crate::commands::api_bridge::{
    BridgeError, is_project_prefix, resolve_from_cwd, run_vibest, run_vibest_with_headers,
    write_json_line,
};
use crate::rpc::{execute_get_json_line, expect_array, write_stderr_line};

const CREATE_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq, clap::Subcommand)]
pub enum ProjectCommand {
    #[command(
        about = "For working on several repositories together. One git repository is already a project: cd into it and run vibest. Copies each repository into a new directory, one folder each, and leaves your originals untouched. The new directory must not be inside a git repository. Example: vibest project create ~/work/combo --from ~/code/shop --from ~/code/admin. Only the user runs this"
    )]
    Create {
        #[arg(help = "The project directory to create, or an empty directory to use")]
        directory: String,
        #[arg(
            long,
            required = true,
            help = "A git repository to copy in, as a folder named after it. Repeat for each repository"
        )]
        from: Vec<String>,
    },
    #[command(
        about = "Clone a git repository (any URL: ssh or https, any host) and record it as a project, here or with --machine on another machine; it clones the default branch, and vibest run --machine still needs the exact commit there. The folder is --dir, or the repository name under cloneDirectory in vibest.json (default ~/code) of the machine that clones; a folder that is not empty is refused. Prints git's progress on stderr, then the project id and folder"
    )]
    Clone {
        url: String,
        #[arg(
            long,
            help = "Clone on this machine (vibest machine ls) instead of here"
        )]
        machine: Option<String>,
        #[arg(
            long,
            help = "The folder to clone into; with --machine a relative folder is under that machine's cloneDirectory"
        )]
        dir: Option<String>,
    },
    #[command(
        about = "Record a checkout as a project without opening an entry session, so another machine can run agents in it. Only the user runs this"
    )]
    Add {
        #[arg(default_value = ".")]
        directory: String,
    },
    #[command(
        about = "Continue, here, the project recorded at an old directory: same id, memories and sessions. Run it inside the repository at its new place, and only when the old directory is gone. Prints git worktree repair for each of your worktrees outside vibest's. Only the user runs this"
    )]
    Move { old_directory: String },
    #[command(
        about = "Hide a project from vibest: its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list. Its repository and its project folder (memories, notes, artifacts, issues) are kept, and running vibest in it again brings it back. Refused while it has live sessions, unless --force archives them first. Only the user runs this"
    )]
    Archive {
        #[arg(
            default_value = ".",
            help = "The project: its id (prj_…), a unique prefix of it, or its directory. Default: here"
        )]
        project: String,
        #[arg(long, help = "Archive the project's live sessions too")]
        force: bool,
    },
    #[command(
        about = "The projects on this machine as JSON: id, directory and archivedAt. --all includes archived projects. Only the user runs this"
    )]
    Ls {
        #[arg(long, help = "Include archived projects")]
        all: bool,
    },
}

fn run_ls(all: bool) -> ExitCode {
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

fn format_clone_output(project_id: String, directory: String, machine: Option<&str>) -> Value {
    let mut out = Map::with_capacity(3);
    out.insert("projectId".to_string(), Value::String(project_id));
    out.insert("directory".to_string(), Value::String(directory));
    if let Some(name) = machine {
        out.insert("machine".to_string(), Value::String(name.to_string()));
    }
    Value::Object(out)
}

fn run_create(directory: &str, from: &[String]) -> ExitCode {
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

fn run_clone(url: &str, machine: Option<&str>, dir: Option<&str>) -> ExitCode {
    let directory = match (dir, machine) {
        (Some(raw), None) => match resolve_from_cwd(raw) {
            Some(resolved) => Some(resolved),
            None => {
                write_stderr_line("IoError: could not determine current directory");
                return ExitCode::FAILURE;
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

fn run_add(directory: &str) -> ExitCode {
    if let Some(outcome) = require_user("project add") {
        return outcome;
    }
    let Some(repository_root) = resolve_from_cwd(directory) else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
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

fn run_move(old_directory: &str) -> ExitCode {
    if let Some(outcome) = require_user("project move") {
        return outcome;
    }
    let Some(from) = resolve_from_cwd(old_directory) else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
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

fn run_archive(raw_project: &str, force: bool) -> ExitCode {
    if let Some(outcome) = require_user("project archive") {
        return outcome;
    }
    let project = if is_project_prefix(raw_project) {
        raw_project.to_string()
    } else {
        let Some(resolved) = resolve_from_cwd(raw_project) else {
            write_stderr_line("IoError: could not determine current directory");
            return ExitCode::FAILURE;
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

pub fn run(command: &ProjectCommand) -> ExitCode {
    match command {
        ProjectCommand::Ls { all } => run_ls(*all),
        ProjectCommand::Create { directory, from } => run_create(directory, from),
        ProjectCommand::Clone { url, machine, dir } => {
            run_clone(url, machine.as_deref(), dir.as_deref())
        }
        ProjectCommand::Add { directory } => run_add(directory),
        ProjectCommand::Move { old_directory } => run_move(old_directory),
        ProjectCommand::Archive { project, force } => run_archive(project, *force),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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

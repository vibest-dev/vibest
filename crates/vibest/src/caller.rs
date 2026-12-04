use std::env;
use std::process::ExitCode;

use vibest_api::CallerHeaders;

use crate::rpc::write_stderr_line;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallerContext {
    pub repository_root: String,
    pub session_id: Option<String>,
    pub project_id: Option<String>,
    pub harness: Option<String>,
    pub runtime: Option<String>,
    pub process: Option<String>,
}

pub(crate) fn non_empty_env(name: &str) -> Option<String> {
    env::var(name).ok().filter(|value| !value.is_empty())
}

pub fn agent_session_from_env() -> Option<String> {
    non_empty_env("VIBEST_SESSION_ID")
}

impl CallerContext {
    pub fn from_env() -> Option<Self> {
        let cwd = env::current_dir().ok()?;
        let repository_root = cwd.to_str()?.to_string();
        Some(Self {
            repository_root,
            session_id: agent_session_from_env(),
            project_id: non_empty_env("VIBEST_PROJECT_ID"),
            harness: non_empty_env("VIBEST_HARNESS"),
            runtime: non_empty_env("VIBEST_RUNTIME"),
            process: non_empty_env("VIBEST_PROCESS"),
        })
    }

    pub fn to_api_headers(&self) -> CallerHeaders {
        match &self.session_id {
            Some(session_id) => CallerHeaders {
                repository: Some(self.repository_root.clone()),
                harness: self.harness.clone(),
                cwd: Some(self.repository_root.clone()),
                runtime: self.runtime.clone(),
                process: self.process.clone(),
                ..CallerHeaders::session(session_id.clone(), self.project_id.clone())
            },
            None => CallerHeaders::cli(self.repository_root.clone()),
        }
    }
}

pub fn user_only_refusal(command: &str, session_id: &str) -> String {
    let run = if command.is_empty() {
        "vibest".to_string()
    } else {
        format!("vibest {command}")
    };
    format!(
        "Forbidden: an agent may not run {run}; ask the user to. This shell carries agent session {session_id}. If you are the user, run it as env -u VIBEST_SESSION_ID {run}, or open a terminal that was not started from an agent."
    )
}

pub fn check_user_only(command: &str) -> Result<(), String> {
    if let Some(session_id) = agent_session_from_env() {
        return Err(user_only_refusal(command, &session_id));
    }
    Ok(())
}

pub fn require_user(command: &str) -> Option<ExitCode> {
    match check_user_only(command) {
        Ok(()) => None,
        Err(refusal) => {
            write_stderr_line(&refusal);
            Some(ExitCode::FAILURE)
        }
    }
}

pub fn refuse_to_agent(command: &str, run: &str) -> Result<(), String> {
    if agent_session_from_env().is_none() {
        return Ok(());
    }
    Err(format!(
        "Forbidden: {command} is for the user, and agents never handle secret values.\nTell the user to run this in a terminal of their own:\n  {run}"
    ))
}

pub fn command_line(command: &str, args: &[Option<&str>]) -> String {
    args.iter()
        .flatten()
        .fold(command.to_string(), |line, arg| format!("{line} {arg}"))
}

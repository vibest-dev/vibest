use std::env;
use std::process::ExitCode;

use vibest_api::CallerHeaders;
use vibest_sock::VibestHeaders;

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

    pub fn to_headers(&self) -> Vec<(String, String)> {
        let is_session = self.session_id.is_some();
        VibestHeaders {
            caller: Some(if is_session { "session" } else { "cli" }.to_string()),
            session_id: self.session_id.clone(),
            project_id: is_session.then(|| self.project_id.clone()).flatten(),
            harness: is_session.then(|| self.harness.clone()).flatten(),
            runtime: is_session.then(|| self.runtime.clone()).flatten(),
            process: is_session.then(|| self.process.clone()).flatten(),
            cwd: is_session.then(|| self.repository_root.clone()),
            repository: Some(self.repository_root.clone()),
        }
        .to_headers()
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

#[cfg(test)]
mod tests {
    use super::*;
    use vibest_api_types::PROTOCOL;

    fn header_value(ctx: &CallerContext, name: &str) -> Option<String> {
        ctx.to_api_headers()
            .to_header_map()
            .expect("headers")
            .get(name)
            .map(|value| String::from_utf8(value.as_bytes().to_vec()).expect("utf8 header"))
    }

    #[test]
    fn cli_caller_emits_protocol_caller_and_repository_only() {
        let ctx = CallerContext {
            repository_root: "/tmp/my repo".to_string(),
            session_id: None,
            project_id: Some("prj_ignored".to_string()),
            harness: Some("claude".to_string()),
            runtime: Some("herdr".to_string()),
            process: Some("42".to_string()),
        };
        assert_eq!(
            header_value(&ctx, "vibest-protocol"),
            Some(PROTOCOL.to_string())
        );
        assert_eq!(header_value(&ctx, "vibest-caller").as_deref(), Some("cli"));
        assert_eq!(
            header_value(&ctx, "vibest-repository").as_deref(),
            Some("/tmp/my repo")
        );
        for absent in [
            "vibest-session-id",
            "vibest-project-id",
            "vibest-cwd",
            "vibest-harness",
            "vibest-runtime",
            "vibest-process",
        ] {
            assert_eq!(header_value(&ctx, absent), None, "{absent}");
        }
    }

    #[test]
    fn session_caller_emits_full_session_identity_headers() {
        let ctx = CallerContext {
            repository_root: "/tmp/my repo/中文".to_string(),
            session_id: Some("ses_abc".to_string()),
            project_id: Some("prj_123".to_string()),
            harness: Some("pi".to_string()),
            runtime: Some("hc".to_string()),
            process: Some("99".to_string()),
        };
        assert_eq!(
            header_value(&ctx, "vibest-caller").as_deref(),
            Some("session")
        );
        assert_eq!(
            header_value(&ctx, "vibest-session-id").as_deref(),
            Some("ses_abc")
        );
        assert_eq!(
            header_value(&ctx, "vibest-project-id").as_deref(),
            Some("prj_123")
        );
        assert_eq!(header_value(&ctx, "vibest-harness").as_deref(), Some("pi"));
        assert_eq!(header_value(&ctx, "vibest-runtime").as_deref(), Some("hc"));
        assert_eq!(header_value(&ctx, "vibest-process").as_deref(), Some("99"));
        assert_eq!(
            header_value(&ctx, "vibest-cwd").as_deref(),
            Some("%2Ftmp%2Fmy%20repo%2F%E4%B8%AD%E6%96%87")
        );
        assert_eq!(
            header_value(&ctx, "vibest-repository").as_deref(),
            Some("/tmp/my repo/中文")
        );
    }

    #[test]
    fn user_only_refusal_matches_typescript_message() {
        assert_eq!(
            user_only_refusal("project ls", "ses_42"),
            "Forbidden: an agent may not run vibest project ls; ask the user to. This shell carries agent session ses_42. If you are the user, run it as env -u VIBEST_SESSION_ID vibest project ls, or open a terminal that was not started from an agent."
        );
        assert_eq!(
            user_only_refusal("", "ses_42"),
            "Forbidden: an agent may not run vibest; ask the user to. This shell carries agent session ses_42. If you are the user, run it as env -u VIBEST_SESSION_ID vibest, or open a terminal that was not started from an agent."
        );
    }
}

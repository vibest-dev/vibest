use std::collections::BTreeMap;
use std::fs;
use std::process::ExitCode;

use serde_json::Value;
use vibest_api_types::{
    AutomationAction, AutomationCreateInput, AutomationTarget, AutomationTargetAgent,
    AutomationTargetSession, AutomationTrigger, endpoints,
};

use crate::caller::agent_session_from_env;
use crate::commands::api_bridge::{
    current_directory, resolve_from_cwd, run_vibest, write_transformed_json,
};
use crate::rpc::{expect_object, write_stderr_line};

#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct AutomationCreateOptions {
    #[arg(help = "Short label for this automation")]
    pub name: String,
    #[arg(
        long,
        help = "Run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\""
    )]
    pub at: Option<String>,
    #[arg(
        long,
        help = "Run periodically on a duration such as \"30 seconds\" or \"5 minutes\""
    )]
    pub every: Option<String>,
    #[arg(long, help = "Run on a cron schedule such as \"0 9 * * 1-5\"")]
    pub cron: Option<String>,
    #[arg(long, help = "MCP server name for a SEP-3415 push event trigger")]
    pub event_server: Option<String>,
    #[arg(long, help = "MCP event name for a SEP-3415 push event trigger")]
    pub event: Option<String>,
    #[arg(long, help = "JSON object of arguments for an MCP event subscription")]
    pub event_args: Option<String>,
    #[arg(long, help = "IANA time zone")]
    pub tz: Option<String>,
    #[arg(
        long,
        help = "Expiration time (ISO, zoned wall-clock, or \"in 8 hours\")"
    )]
    pub expires: Option<String>,
    #[arg(long, help = "Prompt text to deliver when triggered")]
    pub prompt: Option<String>,
    #[arg(long, help = "CodeMode JavaScript gate body to run with 0 LLM tokens")]
    pub code: Option<String>,
    #[arg(long, help = "Read CodeMode JavaScript gate body from a file")]
    pub code_file: Option<String>,
    #[arg(long, help = "JSON value passed to CodeMode gate as input.args")]
    pub args: Option<String>,
    #[arg(long, help = "Target existing session id")]
    pub session: Option<String>,
    #[arg(long, help = "Target agent definition to spawn a child session")]
    pub agent: Option<String>,
}

fn invalid_error(message: impl std::fmt::Display) -> ExitCode {
    write_stderr_line(&format!("AutomationInvalidError: {message}"));
    ExitCode::FAILURE
}

fn parse_json_flag(raw: &str, flag_name: &str) -> Result<Value, String> {
    serde_json::from_str::<Value>(raw).map_err(|_| format!("Invalid {flag_name} JSON value"))
}

pub(super) fn target_of(
    session: Option<&String>,
    agent: Option<&String>,
) -> Result<Option<AutomationTarget>, String> {
    match (session, agent) {
        (Some(_), Some(_)) => Err("Specify at most one of --session or --agent".to_string()),
        (Some(session_id), None) => Ok(Some(AutomationTarget::AutomationTargetSession(
            AutomationTargetSession {
                session_id: session_id.clone(),
            },
        ))),
        (None, Some(agent)) => Ok(Some(AutomationTarget::AutomationTargetAgent(
            AutomationTargetAgent {
                agent: agent.clone(),
            },
        ))),
        (None, None) => Ok(None),
    }
}

pub(super) fn read_code_file(path_arg: &str) -> Result<String, String> {
    let resolved = resolve_from_cwd(path_arg).unwrap_or_else(|| path_arg.to_string());
    fs::read_to_string(&resolved).map_err(|error| format!("Failed to read {path_arg}: {error}"))
}

fn build_create_input(
    opts: &AutomationCreateOptions,
    directory: String,
    caller_session_id: Option<String>,
    resolved_code_file: Option<Result<String, String>>,
) -> Result<AutomationCreateInput, String> {
    let trigger_kinds = usize::from(opts.at.is_some())
        + usize::from(opts.every.is_some())
        + usize::from(opts.cron.is_some())
        + usize::from(opts.event_server.is_some() || opts.event.is_some());
    if trigger_kinds != 1 {
        return Err(
            "Specify exactly one trigger: --at, --every, --cron, or --event-server + --event"
                .to_string(),
        );
    }

    let trigger = if let Some(ref at) = opts.at {
        AutomationTrigger::At {
            at: at.clone(),
            tz: opts.tz.clone(),
        }
    } else if let Some(ref every) = opts.every {
        AutomationTrigger::Every {
            every: every.clone(),
            tz: opts.tz.clone(),
        }
    } else if let Some(ref cron) = opts.cron {
        AutomationTrigger::Cron {
            cron: cron.clone(),
            tz: opts.tz.clone(),
        }
    } else {
        let (Some(server), Some(event)) = (&opts.event_server, &opts.event) else {
            return Err("Event trigger requires both --event-server and --event".to_string());
        };
        let args = match opts.event_args.as_deref() {
            Some(raw) => {
                let parsed = parse_json_flag(raw, "--event-args")?;
                let Value::Object(map) = parsed else {
                    return Err("--event-args must be a JSON object".to_string());
                };
                Some(map.into_iter().collect::<BTreeMap<String, Value>>())
            }
            None => None,
        };
        AutomationTrigger::Event {
            server: server.clone(),
            event: event.clone(),
            args,
        }
    };

    let target = target_of(opts.session.as_ref(), opts.agent.as_ref())?;

    let code_text = match resolved_code_file {
        Some(Ok(content)) => Some(content),
        Some(Err(message)) => return Err(message),
        None => opts.code.clone(),
    };

    if opts.prompt.is_some() == code_text.is_some() {
        return Err("Specify exactly one action: --prompt or --code / --code-file".to_string());
    }

    let action = if let Some(ref prompt) = opts.prompt {
        AutomationAction::Prompt {
            prompt: prompt.clone(),
            to: target,
        }
    } else {
        let parsed_args = match opts.args.as_deref() {
            Some(raw) => Some(parse_json_flag(raw, "--args")?),
            None => None,
        };
        AutomationAction::Code {
            code: code_text.unwrap_or_default(),
            args: parsed_args,
            to: target,
        }
    };

    Ok(AutomationCreateInput {
        name: opts.name.clone(),
        trigger,
        action,
        directory: Some(directory),
        project_id: None,
        session_id: caller_session_id,
        expires: opts.expires.clone(),
    })
}

fn passes_create_wire_schema(payload: &AutomationCreateInput) -> bool {
    if payload.name.is_empty() {
        return false;
    }
    if let Some(ref sid) = payload.session_id
        && !sid.starts_with("ses_")
    {
        return false;
    }
    if let AutomationTrigger::Event { server, event, .. } = &payload.trigger
        && (server.is_empty() || event.is_empty())
    {
        return false;
    }
    let target = match &payload.action {
        AutomationAction::Prompt { prompt, to } => {
            if prompt.is_empty() {
                return false;
            }
            to.as_ref()
        }
        AutomationAction::Code { code, to, .. } => {
            if code.is_empty() {
                return false;
            }
            to.as_ref()
        }
    };
    match target {
        Some(AutomationTarget::AutomationTargetSession(s)) => s.session_id.starts_with("ses_"),
        Some(AutomationTarget::AutomationTargetAgent(a)) => !a.agent.is_empty(),
        None => true,
    }
}

pub fn run_create(opts: &AutomationCreateOptions) -> ExitCode {
    let Some(directory) = current_directory() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };
    let resolved_code_file = opts.code_file.as_deref().map(read_code_file);
    let payload = match build_create_input(
        opts,
        directory,
        agent_session_from_env(),
        resolved_code_file,
    ) {
        Ok(payload) => payload,
        Err(message) => return invalid_error(message),
    };
    if !passes_create_wire_schema(&payload) {
        return invalid_error("Invalid automation configuration");
    }
    run_vibest(|client, _| async move {
        let value: Value = client
            .post_json(endpoints::AUTOMATION_CREATE.path, &payload)
            .await?;
        write_transformed_json(value, expect_object)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn build_create_input_validates_triggers_targets_and_actions() {
        let base = AutomationCreateOptions {
            name: "job".to_string(),
            at: None,
            every: None,
            cron: None,
            event_server: None,
            event: None,
            event_args: None,
            tz: None,
            expires: None,
            prompt: Some("ping".to_string()),
            code: None,
            code_file: None,
            args: None,
            session: None,
            agent: None,
        };
        assert_eq!(
            build_create_input(&base, "/repo".to_string(), None, None),
            Err(
                "Specify exactly one trigger: --at, --every, --cron, or --event-server + --event"
                    .to_string()
            )
        );

        let mut partial_event = base.clone();
        partial_event.event_server = Some("gh".to_string());
        assert_eq!(
            build_create_input(&partial_event, "/repo".to_string(), None, None),
            Err("Event trigger requires both --event-server and --event".to_string())
        );

        let mut both_targets = base.clone();
        both_targets.every = Some("5m".to_string());
        both_targets.session = Some("ses_1".to_string());
        both_targets.agent = Some("general".to_string());
        assert_eq!(
            build_create_input(&both_targets, "/repo".to_string(), None, None),
            Err("Specify at most one of --session or --agent".to_string())
        );

        let mut both_actions = base.clone();
        both_actions.every = Some("5m".to_string());
        both_actions.code = Some("return null;".to_string());
        assert_eq!(
            build_create_input(&both_actions, "/repo".to_string(), None, None),
            Err("Specify exactly one action: --prompt or --code / --code-file".to_string())
        );

        let mut valid_code = base;
        valid_code.prompt = None;
        valid_code.event_server = Some("gh".to_string());
        valid_code.event = Some("push".to_string());
        valid_code.event_args = Some(r#"{"repo":"a/b"}"#.to_string());
        valid_code.code = Some("return { send: { prompt: 'hi' } };".to_string());
        valid_code.args = Some("[1,2]".to_string());
        valid_code.agent = Some("general".to_string());
        valid_code.expires = Some("in 1 hour".to_string());

        let built = build_create_input(
            &valid_code,
            "/repo".to_string(),
            Some("ses_9".to_string()),
            None,
        )
        .expect("valid automation input");
        let encoded = serde_json::to_value(&built).expect("json");
        assert_eq!(encoded["name"], "job");
        assert_eq!(encoded["trigger"]["type"], "event");
        assert_eq!(encoded["trigger"]["server"], "gh");
        assert_eq!(encoded["trigger"]["event"], "push");
        assert_eq!(encoded["trigger"]["args"]["repo"], "a/b");
        assert_eq!(encoded["action"]["type"], "code");
        assert_eq!(encoded["action"]["args"], json!([1, 2]));
        assert_eq!(encoded["action"]["to"]["agent"], "general");
        assert_eq!(encoded["directory"], "/repo");
        assert_eq!(encoded["sessionId"], "ses_9");
        assert_eq!(encoded["expires"], "in 1 hour");
    }
}

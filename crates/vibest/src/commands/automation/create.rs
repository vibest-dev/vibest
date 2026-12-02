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
    BridgeError, current_directory, resolve_from_cwd, run_vibest, write_value_json_line,
};
use crate::rpc::{DispatchOutcome, expect_object, write_stderr_line};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutomationCreateOptions {
    pub name: String,
    pub at: Option<String>,
    pub every: Option<String>,
    pub cron: Option<String>,
    pub event_server: Option<String>,
    pub event: Option<String>,
    pub event_args: Option<String>,
    pub tz: Option<String>,
    pub expires: Option<String>,
    pub prompt: Option<String>,
    pub code: Option<String>,
    pub code_file: Option<String>,
    pub args: Option<String>,
    pub session: Option<String>,
    pub agent: Option<String>,
}

fn invalid_error(message: impl std::fmt::Display) -> DispatchOutcome {
    write_stderr_line(&format!("AutomationInvalidError: {message}"));
    DispatchOutcome::Exit(ExitCode::FAILURE)
}

fn parse_json_flag(raw: &str, flag_name: &str) -> Result<Value, String> {
    serde_json::from_str::<Value>(raw).map_err(|_| format!("Invalid {flag_name} JSON value"))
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

    if opts.session.is_some() && opts.agent.is_some() {
        return Err("Specify at most one of --session or --agent".to_string());
    }

    let target = if let Some(ref session_id) = opts.session {
        Some(AutomationTarget::AutomationTargetSession(
            AutomationTargetSession {
                session_id: session_id.clone(),
            },
        ))
    } else {
        opts.agent.as_ref().map(|agent| {
            AutomationTarget::AutomationTargetAgent(AutomationTargetAgent {
                agent: agent.clone(),
            })
        })
    };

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

pub fn run_create(opts: &AutomationCreateOptions) -> DispatchOutcome {
    let Some(directory) = current_directory() else {
        return DispatchOutcome::FallbackToBun;
    };
    let resolved_code_file = opts.code_file.as_deref().map(|path_arg| {
        let resolved = resolve_from_cwd(path_arg).unwrap_or_else(|| path_arg.to_string());
        fs::read_to_string(&resolved).map_err(|error| format!("Failed to read {path_arg}: {error}"))
    });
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
        return DispatchOutcome::FallbackToBun;
    }
    run_vibest(|client, _| async move {
        let value: Value = client
            .post_json(endpoints::AUTOMATION_CREATE.path, &payload)
            .await?;
        let obj = expect_object(value).ok_or_else(|| {
            BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
        })?;
        write_value_json_line(&obj)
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

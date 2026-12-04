use std::fs;
use std::process::ExitCode;

use serde_json::Value;
use vibest_api::encode_uri_component;
use vibest_api_types::{
    AutomationScheduleTrigger, AutomationTarget, AutomationTargetAgent, AutomationTargetSession,
    AutomationUpdateInput,
};

use crate::commands::api_bridge::{resolve_from_cwd, run_vibest, write_transformed_json};
use crate::rpc::{expect_object, write_stderr_line};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutomationUpdateOptions {
    pub id: String,
    pub at: Option<String>,
    pub every: Option<String>,
    pub cron: Option<String>,
    pub tz: Option<String>,
    pub prompt: Option<String>,
    pub code: Option<String>,
    pub code_file: Option<String>,
    pub session: Option<String>,
    pub agent: Option<String>,
}

fn build_trigger(
    opts: &AutomationUpdateOptions,
) -> Result<Option<AutomationScheduleTrigger>, String> {
    let tz = opts.tz.clone();
    match (&opts.at, &opts.every, &opts.cron) {
        (None, None, None) if tz.is_some() => {
            Err("--tz goes with a new trigger: --at, --every or --cron".to_string())
        }
        (None, None, None) => Ok(None),
        (Some(at), None, None) => Ok(Some(AutomationScheduleTrigger::At { at: at.clone(), tz })),
        (None, Some(every), None) => Ok(Some(AutomationScheduleTrigger::Every {
            every: every.clone(),
            tz,
        })),
        (None, None, Some(cron)) => Ok(Some(AutomationScheduleTrigger::Cron {
            cron: cron.clone(),
            tz,
        })),
        _ => Err("Specify at most one trigger: --at, --every or --cron".to_string()),
    }
}

fn build_target(opts: &AutomationUpdateOptions) -> Result<Option<AutomationTarget>, String> {
    match (&opts.session, &opts.agent) {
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

fn build_update_input(
    opts: &AutomationUpdateOptions,
    code_file: Option<Result<String, String>>,
) -> Result<AutomationUpdateInput, String> {
    let code = match code_file {
        Some(read) => {
            if opts.code.is_some() {
                return Err("Specify at most one of --code or --code-file".to_string());
            }
            Some(read?)
        }
        None => opts.code.clone(),
    };
    if code.is_some() && opts.prompt.is_some() {
        return Err("Specify at most one of --prompt or --code / --code-file".to_string());
    }
    let input = AutomationUpdateInput {
        trigger: build_trigger(opts)?,
        code,
        prompt: opts.prompt.clone(),
        to: build_target(opts)?,
    };
    if input.trigger.is_none()
        && input.code.is_none()
        && input.prompt.is_none()
        && input.to.is_none()
    {
        return Err(
            "Nothing to change: give --at, --every, --cron, --prompt, --code, --code-file, --session or --agent"
                .to_string(),
        );
    }
    Ok(input)
}

pub fn run_update(opts: &AutomationUpdateOptions) -> ExitCode {
    let code_file = opts.code_file.as_deref().map(|path_arg| {
        let resolved = resolve_from_cwd(path_arg).unwrap_or_else(|| path_arg.to_string());
        fs::read_to_string(&resolved).map_err(|error| format!("Failed to read {path_arg}: {error}"))
    });
    let payload = match build_update_input(opts, code_file) {
        Ok(payload) => payload,
        Err(message) => {
            write_stderr_line(&format!("AutomationInvalidError: {message}"));
            return ExitCode::FAILURE;
        }
    };
    let route = format!("/api/automation/{}", encode_uri_component(&opts.id));
    run_vibest(|client, _| async move {
        let value: Value = client.patch_json(&route, &payload).await?;
        write_transformed_json(value, expect_object)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> AutomationUpdateOptions {
        AutomationUpdateOptions {
            id: "aut_1".to_string(),
            at: None,
            every: None,
            cron: None,
            tz: None,
            prompt: None,
            code: None,
            code_file: None,
            session: None,
            agent: None,
        }
    }

    #[test]
    fn build_update_input_sends_only_the_given_fields() {
        assert!(build_update_input(&options(), None).is_err());

        let mut two_triggers = options();
        two_triggers.every = Some("5m".to_string());
        two_triggers.cron = Some("0 9 * * *".to_string());
        assert!(build_update_input(&two_triggers, None).is_err());

        let mut lone_tz = options();
        lone_tz.tz = Some("UTC".to_string());
        assert!(build_update_input(&lone_tz, None).is_err());

        let mut schedule = options();
        schedule.cron = Some("0 9 * * *".to_string());
        schedule.tz = Some("Europe/Berlin".to_string());
        let encoded = serde_json::to_value(build_update_input(&schedule, None).expect("valid"))
            .expect("json");
        assert_eq!(
            encoded,
            serde_json::json!({ "trigger": { "type": "cron", "cron": "0 9 * * *", "tz": "Europe/Berlin" } })
        );

        let mut script = options();
        script.agent = Some("general".to_string());
        let encoded = serde_json::to_value(
            build_update_input(&script, Some(Ok("return null".to_string()))).expect("valid"),
        )
        .expect("json");
        assert_eq!(
            encoded,
            serde_json::json!({ "code": "return null", "to": { "agent": "general" } })
        );
    }
}

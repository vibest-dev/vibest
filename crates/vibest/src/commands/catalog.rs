use std::process::ExitCode;

use serde::Serialize;
use serde_json::Value;
use vibest_api_types::{
    AgentListQuery, AgentListResponse, HarnessListQuery, HarnessListResponse, capabilities,
    endpoints,
};

use crate::caller::CallerContext;
use crate::commands::{non_empty_machine, strip_null_fields};
use crate::parse::Values;
use crate::rpc::{
    DispatchOutcome, block_on, connect_api_async, dispatch_api_error, dispatch_connect_error,
    ping_has_capability, write_json_line, write_stderr_line, write_stdout_line,
};

const NO_AGENTS_HERE: &str =
    "LaunchFailed: this vibestd does not list agent definitions; run vibest update";
const ADD_PLUGIN_HINT: &str = "a harness comes from a plugin: add one that provides it to `plugins` in vibest.json in the vibest home";
const SUBSCRIPTION_OPTIONAL_FIELDS: [&str; 1] = ["error"];
const ACCOUNT_OPTIONAL_FIELDS: [&str; 2] = ["plan", "provider"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CatalogCommand {
    AgentGet {
        id: String,
        machine: Option<String>,
    },
    HarnessModels {
        harness: Option<String>,
        provider: Option<String>,
    },
    HarnessUsage,
}

pub fn from_values(group: &str, subcommand: &str, values: &Values) -> Option<CatalogCommand> {
    match (group, subcommand) {
        ("agent", "get") => Some(CatalogCommand::AgentGet {
            id: values.arg_string("id")?,
            machine: non_empty_machine(values)?,
        }),
        ("harness", "models") => Some(CatalogCommand::HarnessModels {
            harness: values
                .arg_string("harness")
                .or_else(|| values.flag_string("harness")),
            provider: values.flag_string("provider"),
        }),
        ("harness", "usage") => Some(CatalogCommand::HarnessUsage),
        _ => None,
    }
}

#[derive(Serialize)]
struct ListedModel<'a> {
    harness: &'a str,
    provider: Option<&'a str>,
    model: &'a str,
    name: &'a str,
    default: bool,
}

#[derive(Serialize)]
struct ModelsOutput<'a> {
    models: Vec<ListedModel<'a>>,
    errors: Vec<String>,
}

fn format_unknown_agent_error(id: &str, listing: &AgentListResponse) -> String {
    if let Some(rejected) = listing
        .invalid
        .iter()
        .rev()
        .find(|entry| entry.id.as_deref() == Some(id))
    {
        return format!(
            "UnknownAgent: agent definition {id} is invalid: {}: {}",
            rejected.source, rejected.error
        );
    }
    let known = listing
        .agents
        .iter()
        .map(|agent| format!("{} ({})", agent.id, agent.description))
        .collect::<Vec<_>>()
        .join("; ");
    let registered = if known.is_empty() { "none" } else { &known };
    format!("UnknownAgent: no agent definition {id}; registered: {registered}")
}

fn build_models_output<'a>(
    all: &'a HarnessListResponse,
    harness: Option<&str>,
    provider: Option<&str>,
) -> Result<ModelsOutput<'a>, String> {
    let choices: Vec<_> = match harness {
        Some(target) => all.iter().filter(|item| item.harness == target).collect(),
        None => all.iter().collect(),
    };

    if let Some(target) = harness
        && choices.is_empty()
    {
        let loaded = all
            .iter()
            .map(|item| item.harness.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        let loaded_list = if loaded.is_empty() { "none" } else { &loaded };
        return Err(format!(
            "HarnessUnavailable: no plugin provides harness {target}; loaded: {loaded_list}; {ADD_PLUGIN_HINT}"
        ));
    }

    let mut models = Vec::new();
    let mut errors = Vec::new();
    let provider_label = provider.unwrap_or("null");

    for choice in choices {
        if let Some(ref problem) = choice.problem {
            errors.push(format!("{}: {problem}", choice.harness));
            continue;
        }
        if choice.models.is_empty() {
            errors.push(format!(
                "{}: {} lists no models for provider \"{provider_label}\"",
                choice.harness, choice.binary
            ));
            continue;
        }
        for model in &choice.models {
            models.push(ListedModel {
                harness: &choice.harness,
                provider: model.provider.as_deref(),
                model: &model.model,
                name: &model.name,
                default: model.default,
            });
        }
    }

    Ok(ModelsOutput { models, errors })
}

fn transform_subscriptions(mut value: Value) -> Option<Value> {
    let items = value.as_array_mut()?;
    for item in items {
        let obj = item.as_object_mut()?;
        strip_null_fields(obj, &SUBSCRIPTION_OPTIONAL_FIELDS);
        if let Some(account) = obj.get_mut("account").and_then(Value::as_object_mut) {
            strip_null_fields(account, &ACCOUNT_OPTIONAL_FIELDS);
        }
    }
    Some(value)
}

async fn run_agent_get_async(
    caller: &CallerContext,
    id: &str,
    machine: Option<&str>,
) -> DispatchOutcome {
    let (client, ping) = match connect_api_async(caller).await {
        Ok(pair) => pair,
        Err(error) => return dispatch_connect_error(error),
    };
    if !ping_has_capability(&ping, capabilities::AGENTS) {
        write_stderr_line(NO_AGENTS_HERE);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let query = AgentListQuery {
        machine: machine.map(str::to_owned),
    };
    let listing: AgentListResponse = match client
        .get_json_query(endpoints::AGENT_LIST.path, &query)
        .await
    {
        Ok(listing) => listing,
        Err(error) => return dispatch_api_error(error),
    };

    if let Some(found) = listing.agents.iter().find(|agent| agent.id == id) {
        let Ok(encoded) = serde_json::to_string(found) else {
            write_stderr_line("InvalidResponse: failed to encode output");
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        };
        write_stdout_line(&encoded);
        return DispatchOutcome::Exit(ExitCode::SUCCESS);
    }

    write_stderr_line(&format_unknown_agent_error(id, &listing));
    DispatchOutcome::Exit(ExitCode::FAILURE)
}

async fn run_harness_models_async(
    caller: &CallerContext,
    harness: Option<&str>,
    provider: Option<&str>,
) -> DispatchOutcome {
    let (client, _ping) = match connect_api_async(caller).await {
        Ok(pair) => pair,
        Err(error) => return dispatch_connect_error(error),
    };

    let query = HarnessListQuery {
        provider: provider.map(str::to_owned),
        machine: None,
    };
    let all: HarnessListResponse = match client
        .get_json_query(endpoints::HARNESS_LIST.path, &query)
        .await
    {
        Ok(all) => all,
        Err(error) => return dispatch_api_error(error),
    };

    match build_models_output(&all, harness, provider) {
        Ok(output) => {
            let Ok(encoded) = serde_json::to_string(&output) else {
                write_stderr_line("InvalidResponse: failed to encode output");
                return DispatchOutcome::Exit(ExitCode::FAILURE);
            };
            write_stdout_line(&encoded);
            DispatchOutcome::Exit(ExitCode::SUCCESS)
        }
        Err(message) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

async fn run_harness_usage_async(caller: &CallerContext) -> DispatchOutcome {
    let (client, _ping) = match connect_api_async(caller).await {
        Ok(pair) => pair,
        Err(error) => return dispatch_connect_error(error),
    };

    let raw: Value = match client.get_json(endpoints::SUBSCRIPTION_LIST.path).await {
        Ok(value) => value,
        Err(error) => return dispatch_api_error(error),
    };

    let Some(transformed) = transform_subscriptions(raw) else {
        return DispatchOutcome::FallbackToBun;
    };
    match write_json_line(&transformed) {
        Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        None => DispatchOutcome::FallbackToBun,
    }
}

pub fn run(command: &CatalogCommand) -> DispatchOutcome {
    let Some(caller) = CallerContext::from_env() else {
        return DispatchOutcome::FallbackToBun;
    };
    match command {
        CatalogCommand::AgentGet { id, machine } => {
            block_on(run_agent_get_async(&caller, id, machine.as_deref()))
        }
        CatalogCommand::HarnessModels { harness, provider } => block_on(run_harness_models_async(
            &caller,
            harness.as_deref(),
            provider.as_deref(),
        )),
        CatalogCommand::HarnessUsage => block_on(run_harness_usage_async(&caller)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;
    use vibest_api_types::{
        AgentListResponseAgentsItem, AgentListResponseInvalidItem, HarnessListResponseItem,
        HarnessListResponseItemModelsItem,
    };

    fn parse(argv: &[&str]) -> Option<CatalogCommand> {
        match crate::commands::parse(argv)? {
            Command::Catalog(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_agent_get_and_harness_models_usage_variants() {
        assert_eq!(
            parse(&["agent", "get", "general"]),
            Some(CatalogCommand::AgentGet {
                id: "general".to_string(),
                machine: None,
            })
        );
        assert_eq!(
            parse(&["agent", "get", "reviewer", "--machine", "mini"]),
            Some(CatalogCommand::AgentGet {
                id: "reviewer".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(parse(&["agent", "get"]), None);
        assert_eq!(parse(&["agent", "get", "general", "extra"]), None);

        assert_eq!(
            parse(&["harness", "models"]),
            Some(CatalogCommand::HarnessModels {
                harness: None,
                provider: None,
            })
        );
        assert_eq!(
            parse(&["harness", "models", "claude", "--provider", "anthropic"]),
            Some(CatalogCommand::HarnessModels {
                harness: Some("claude".to_string()),
                provider: Some("anthropic".to_string()),
            })
        );
        assert_eq!(
            parse(&["harness", "models", "--harness", "pi"]),
            Some(CatalogCommand::HarnessModels {
                harness: Some("pi".to_string()),
                provider: None,
            })
        );
        assert_eq!(
            parse(&["harness", "models", "claude", "--harness", "pi"]),
            Some(CatalogCommand::HarnessModels {
                harness: Some("claude".to_string()),
                provider: None,
            })
        );
        assert_eq!(
            parse(&["harness", "usage"]),
            Some(CatalogCommand::HarnessUsage)
        );
        assert_eq!(parse(&["harness", "usage", "extra"]), None);
    }

    #[test]
    fn format_unknown_agent_prefers_last_invalid_and_lists_known() {
        let listing = AgentListResponse {
            agents: vec![
                AgentListResponseAgentsItem {
                    id: "general".to_string(),
                    description: "Does work".to_string(),
                    plugin: "builtin".to_string(),
                    harness: None,
                    provider: None,
                    model: None,
                    mcp_servers: None,
                    warnings: None,
                    system: "prompt".to_string(),
                },
                AgentListResponseAgentsItem {
                    id: "reviewer".to_string(),
                    description: "Reviews".to_string(),
                    plugin: "builtin".to_string(),
                    harness: None,
                    provider: None,
                    model: None,
                    mcp_servers: None,
                    warnings: None,
                    system: "prompt".to_string(),
                },
            ],
            invalid: vec![
                AgentListResponseInvalidItem {
                    id: Some("broken".to_string()),
                    source: "/first.md".to_string(),
                    error: "old".to_string(),
                    plugin: "vibest.agent-files".to_string(),
                },
                AgentListResponseInvalidItem {
                    id: Some("broken".to_string()),
                    source: "/second.md".to_string(),
                    error: "bad frontmatter".to_string(),
                    plugin: "vibest.agent-files".to_string(),
                },
            ],
        };

        assert_eq!(
            format_unknown_agent_error("broken", &listing),
            "UnknownAgent: agent definition broken is invalid: /second.md: bad frontmatter"
        );
        assert_eq!(
            format_unknown_agent_error("missing", &listing),
            "UnknownAgent: no agent definition missing; registered: general (Does work); reviewer (Reviews)"
        );
    }

    #[test]
    fn build_models_output_matches_typescript_models_errors_and_missing_harness() {
        let choices = vec![
            HarnessListResponseItem {
                harness: "claude".to_string(),
                binary: "claude".to_string(),
                problem: None,
                models: vec![HarnessListResponseItemModelsItem {
                    provider: None,
                    model: "opus".to_string(),
                    name: "Opus".to_string(),
                    default: true,
                }],
                version: Some("2.1.0".to_string()),
                min_version: None,
                update: None,
            },
            HarnessListResponseItem {
                harness: "pi".to_string(),
                binary: "pi".to_string(),
                problem: None,
                models: Vec::new(),
                version: None,
                min_version: None,
                update: None,
            },
            HarnessListResponseItem {
                harness: "cursor".to_string(),
                binary: "cursor".to_string(),
                problem: Some("not installed".to_string()),
                models: Vec::new(),
                version: None,
                min_version: None,
                update: None,
            },
        ];

        let all = build_models_output(&choices, None, None).expect("all models");
        assert_eq!(
            serde_json::to_string(&all).expect("json"),
            r#"{"models":[{"harness":"claude","provider":null,"model":"opus","name":"Opus","default":true}],"errors":["pi: pi lists no models for provider \"null\"","cursor: not installed"]}"#
        );

        let missing = build_models_output(&choices, Some("bogus"), None)
            .err()
            .expect("missing harness");
        assert_eq!(
            missing,
            format!(
                "HarnessUnavailable: no plugin provides harness bogus; loaded: claude, pi, cursor; {ADD_PLUGIN_HINT}"
            )
        );
    }

    #[test]
    fn transform_subscriptions_preserves_integers_and_strips_optional_nulls() {
        let raw: Value = serde_json::from_str(
            r#"[{"harness":"claude","provider":"anthropic","machine":"local","account":{"kind":"subscription","plan":"max","provider":null},"limits":[{"window":"5h","percent":12,"status":"available","resetTime":null}],"updatedAt":1700000000000,"error":null}]"#,
        )
        .expect("parse");
        let transformed = transform_subscriptions(raw).expect("transform");
        assert_eq!(
            serde_json::to_string(&transformed).expect("json"),
            r#"[{"harness":"claude","provider":"anthropic","machine":"local","account":{"kind":"subscription","plan":"max"},"limits":[{"window":"5h","percent":12,"status":"available","resetTime":null}],"updatedAt":1700000000000}]"#
        );
    }
}

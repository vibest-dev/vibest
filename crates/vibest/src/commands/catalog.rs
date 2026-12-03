use std::process::ExitCode;

use serde::Serialize;
use serde_json::Value;
use vibest_api_types::{HarnessListQuery, HarnessListResponse, endpoints};

use crate::caller::CallerContext;
use crate::commands::strip_null_fields;
use crate::parse::Values;
use crate::rpc::{
    block_on, connect_api_async, dispatch_api_error, dispatch_connect_error, write_json_line,
    write_serialized_json, write_stderr_line,
};

const ADD_PLUGIN_HINT: &str = "a harness comes from a plugin: add one that provides it to `plugins` in vibest.json in the vibest home";
const SUBSCRIPTION_OPTIONAL_FIELDS: [&str; 1] = ["error"];
const ACCOUNT_OPTIONAL_FIELDS: [&str; 2] = ["plan", "provider"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CatalogCommand {
    HarnessModels {
        harness: Option<String>,
        provider: Option<String>,
    },
    HarnessUsage,
}

pub fn from_values(group: &str, subcommand: &str, values: &Values) -> Option<CatalogCommand> {
    match (group, subcommand) {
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

async fn run_harness_models_async(
    caller: &CallerContext,
    harness: Option<&str>,
    provider: Option<&str>,
) -> ExitCode {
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
        Ok(output) => write_serialized_json(&output),
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

async fn run_harness_usage_async(caller: &CallerContext) -> ExitCode {
    let (client, _ping) = match connect_api_async(caller).await {
        Ok(pair) => pair,
        Err(error) => return dispatch_connect_error(error),
    };

    let raw: Value = match client.get_json(endpoints::SUBSCRIPTION_LIST.path).await {
        Ok(value) => value,
        Err(error) => return dispatch_api_error(error),
    };

    let Some(transformed) = transform_subscriptions(raw) else {
        write_stderr_line("InvalidResponse: unexpected response payload");
        return ExitCode::FAILURE;
    };
    match write_json_line(&transformed) {
        Some(()) => ExitCode::SUCCESS,
        None => {
            write_stderr_line("InvalidResponse: failed to encode output");
            ExitCode::FAILURE
        }
    }
}

pub fn run(command: &CatalogCommand) -> ExitCode {
    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };
    match command {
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
    use vibest_api_types::{HarnessListResponseItem, HarnessListResponseItemModelsItem};

    fn parse(argv: &[&str]) -> Option<CatalogCommand> {
        match crate::commands::parse(argv)? {
            Command::Catalog(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_harness_models_usage_variants() {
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

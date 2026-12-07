use std::process::ExitCode;

use futures_util::future::join_all;
use serde::Serialize;
use vibest_api::types::{
    HarnessListResponse, HarnessModelsQuery, HarnessModelsResponse, endpoints,
};
use vibest_api::{ApiError, Client, encode_uri_component};

use crate::caller::CallerContext;
use crate::rpc::{
    block_on, connect_api_async, dispatch_api_error, dispatch_connect_error, write_serialized_json,
    write_stderr_line,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CatalogCommand {
    HarnessModels {
        harness: Option<String>,
        provider: Option<String>,
    },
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
struct Listed<'a> {
    harness: &'a str,
    #[serde(rename = "listedAt")]
    listed_at: Option<i64>,
    problem: Option<String>,
}

#[derive(Serialize)]
struct ModelsOutput<'a> {
    models: Vec<ListedModel<'a>>,
    harnesses: Vec<Listed<'a>>,
}

enum Answer {
    Listed(HarnessModelsResponse),
    Refused(String),
}

pub(crate) async fn models_of(
    client: &Client,
    harness: &str,
    provider: Option<&str>,
) -> Result<HarnessModelsResponse, ApiError> {
    let path = endpoints::HARNESS_MODELS
        .path
        .replace("{harness}", &encode_uri_component(harness));
    let query = HarnessModelsQuery {
        provider: provider.map(str::to_owned),
        machine: None,
    };
    client.get_json_query(&path, &query).await
}

fn build_models_output<'a>(answers: &'a [(String, Answer)]) -> ModelsOutput<'a> {
    let mut models = Vec::new();
    let mut harnesses = Vec::new();

    for (harness, answer) in answers {
        match answer {
            Answer::Refused(problem) => harnesses.push(Listed {
                harness,
                listed_at: None,
                problem: Some(problem.clone()),
            }),
            Answer::Listed(listed) => {
                harnesses.push(Listed {
                    harness,
                    listed_at: Some(listed.listed_at as i64),
                    problem: listed.problem.clone(),
                });
                for model in &listed.models {
                    models.push(ListedModel {
                        harness,
                        provider: model.provider.as_deref(),
                        model: &model.model,
                        name: &model.name,
                        default: model.default,
                    });
                }
            }
        }
    }

    ModelsOutput { models, harnesses }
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

    let answers = match harness {
        Some(target) => match models_of(&client, target, provider).await {
            Ok(listed) => vec![(target.to_owned(), Answer::Listed(listed))],
            Err(error) => return dispatch_api_error(error),
        },
        None => {
            let rows: HarnessListResponse =
                match client.get_json(endpoints::HARNESS_LIST.path).await {
                    Ok(rows) => rows,
                    Err(error) => return dispatch_api_error(error),
                };
            join_all(rows.into_iter().map(|row| {
                let client = &client;
                async move {
                    let answer = match row.problem {
                        Some(problem) => Answer::Refused(problem),
                        None => match models_of(client, &row.harness, provider).await {
                            Ok(listed) => Answer::Listed(listed),
                            Err(error) => Answer::Refused(error.to_string()),
                        },
                    };
                    (row.harness, answer)
                }
            }))
            .await
        }
    };

    write_serialized_json(&build_models_output(&answers))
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
    }
}

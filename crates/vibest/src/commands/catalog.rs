use std::process::ExitCode;

use futures_util::future::join_all;
use serde::Serialize;
use vibest_api::types::{
    HarnessListResponse, HarnessModel, HarnessModelsQuery, HarnessModelsResponse, HarnessStatus,
    endpoints,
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
struct Listed {
    harness: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Vec<HarnessModel>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

pub(crate) async fn models_of(
    client: &Client,
    harness: &str,
    provider: Option<&str>,
) -> Result<HarnessModelsResponse, ApiError> {
    let path = endpoints::HARNESS_MODELS
        .path
        .replace("{harnessID}", &encode_uri_component(harness));
    let query = HarnessModelsQuery {
        provider: provider.map(str::to_owned),
        machine: None,
    };
    client.get_json_query(&path, &query).await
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

    if let Some(target) = harness {
        return match models_of(&client, target, provider).await {
            Ok(listed) => write_serialized_json(&listed.data),
            Err(error) => dispatch_api_error(error),
        };
    }

    let rows: HarnessListResponse = match client.get_json(endpoints::HARNESS_LIST.path).await {
        Ok(rows) => rows,
        Err(error) => return dispatch_api_error(error),
    };
    let listed: Vec<Listed> = join_all(
        rows.data
            .into_iter()
            .filter(|row| row.status == HarnessStatus::Available)
            .map(|row| {
                let client = &client;
                async move {
                    match models_of(client, &row.id, provider).await {
                        Ok(listed) => Listed {
                            harness: row.id,
                            data: Some(listed.data),
                            error: None,
                        },
                        Err(error) => Listed {
                            harness: row.id,
                            data: None,
                            error: Some(error.to_string()),
                        },
                    }
                }
            }),
    )
    .await;

    write_serialized_json(&listed)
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

use std::process::ExitCode;

use serde_json::{Value, json};
use vibest_api::encode_uri_component;
use vibest_api_types::{McpAuthCompleteRequest, McpAuthSetTokenRequest};

use crate::commands::api_bridge::{run_vibest, write_json_line, write_transformed_json};
use crate::commands::strip_null_fields;
use crate::rpc::{DispatchOutcome, write_stderr_line};

const AUTH_START_OPTIONAL_FIELDS: [&str; 1] = ["callbackUrl"];
const AUTH_COMPLETE_OPTIONAL_FIELDS: [&str; 2] = ["scope", "expiresAt"];

fn transform_auth_start(mut value: Value) -> Option<Value> {
    strip_null_fields(value.as_object_mut()?, &AUTH_START_OPTIONAL_FIELDS);
    Some(value)
}

fn transform_auth_complete(mut value: Value) -> Option<Value> {
    strip_null_fields(value.as_object_mut()?, &AUTH_COMPLETE_OPTIONAL_FIELDS);
    Some(value)
}

fn empty_server_error() -> DispatchOutcome {
    write_stderr_line("McpConfigError: server name must not be empty");
    DispatchOutcome::Exit(ExitCode::FAILURE)
}

pub fn run_start(server: &str) -> DispatchOutcome {
    if server.is_empty() {
        return empty_server_error();
    }
    let route = format!("/api/mcp/{}/auth/start", encode_uri_component(server));
    run_vibest(|client, _| async move {
        let raw: Value = client.post_empty_json(&route).await?;
        write_transformed_json(raw, transform_auth_start)
    })
}

pub fn run_complete(server: &str, redirect: &str, state: Option<&str>) -> DispatchOutcome {
    if server.is_empty() {
        return empty_server_error();
    }
    let route = format!("/api/mcp/{}/auth/complete", encode_uri_component(server));
    let payload = McpAuthCompleteRequest {
        redirect_url_or_code: redirect.to_string(),
        state: state.map(str::to_owned),
    };
    run_vibest(|client, _| async move {
        let raw: Value = client.post_json(&route, &payload).await?;
        write_transformed_json(raw, transform_auth_complete)
    })
}

pub fn run_set_token(
    server: &str,
    token: &str,
    refresh_token: Option<&str>,
    scope: Option<&str>,
) -> DispatchOutcome {
    if server.is_empty() {
        return empty_server_error();
    }
    let route = format!("/api/mcp/{}/auth/token", encode_uri_component(server));
    let payload = McpAuthSetTokenRequest {
        access_token: token.to_string(),
        refresh_token: refresh_token.map(str::to_owned),
        expires_at: None,
        scope: scope.map(str::to_owned),
    };
    run_vibest(|client, _| async move {
        let raw: Value = client.post_json(&route, &payload).await?;
        write_transformed_json(raw, transform_auth_complete)
    })
}

pub fn run_logout(server: &str) -> DispatchOutcome {
    if server.is_empty() {
        return empty_server_error();
    }
    let route = format!("/api/mcp/{}/auth", encode_uri_component(server));
    let logged_out = server.to_string();
    run_vibest(|client, _| async move {
        client.delete_no_content(&route).await?;
        write_json_line(&json!({ "loggedOut": logged_out }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_transformers_strip_optional_nulls_and_preserve_integers() {
        let start_raw: Value = serde_json::from_str(
            r#"{"server":"gh","authorizationUrl":"https://example.com","state":"st","expiresAt":1700000000000,"callbackUrl":null}"#,
        )
        .expect("parse start");
        assert_eq!(
            serde_json::to_string(&transform_auth_start(start_raw).expect("start")).expect("json"),
            r#"{"server":"gh","authorizationUrl":"https://example.com","state":"st","expiresAt":1700000000000}"#
        );

        let complete_raw: Value = serde_json::from_str(
            r#"{"server":"gh","authenticated":true,"scope":null,"expiresAt":null}"#,
        )
        .expect("parse complete");
        assert_eq!(
            serde_json::to_string(&transform_auth_complete(complete_raw).expect("complete"))
                .expect("json"),
            r#"{"server":"gh","authenticated":true}"#
        );
    }
}

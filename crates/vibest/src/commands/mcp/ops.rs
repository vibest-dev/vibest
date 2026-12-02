use std::collections::BTreeMap;
use std::fs;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::Value;
use vibest_api::{DEFAULT_TIMEOUT, encode_uri_component};
use vibest_api_types::{
    CodeModeExecuteRequest, CodeModeExecutionLimits, McpCallRequest, McpExposureMode,
    McpReadRequest, McpSearchQuery, McpServerConfig, endpoints,
};

use crate::commands::api_bridge::{
    BridgeError, current_directory, resolve_from_cwd, run_vibest, write_value_json_line,
};
use crate::commands::mcp::{transform_server_info, transform_tool_list};
use crate::commands::strip_null_fields;
use crate::rpc::{DispatchOutcome, write_stderr_line};

const READ_RESULT_OPTIONAL_FIELDS: [&str; 2] = ["truncated", "outputFile"];
const RESOURCE_CONTENT_OPTIONAL_FIELDS: [&str; 3] = ["mimeType", "text", "blob"];
const CALL_RESULT_OPTIONAL_FIELDS: [&str; 2] = ["truncated", "outputFile"];
const CALL_CONTENT_OPTIONAL_FIELDS: [&str; 1] = ["uri"];
const EXEC_RESULT_OPTIONAL_FIELDS: [&str; 2] = ["truncated", "outputFile"];
const EXEC_ERROR_OPTIONAL_FIELDS: [&str; 2] = ["name", "stack"];
const MAX_CODEMODE_TIMEOUT_MS: i64 = 300_000;

fn config_error(message: impl std::fmt::Display) -> DispatchOutcome {
    write_stderr_line(&format!("McpConfigError: {message}"));
    DispatchOutcome::Exit(ExitCode::FAILURE)
}

fn parse_exposure(raw: Option<&str>) -> Option<Option<McpExposureMode>> {
    match raw {
        None => Some(None),
        Some("skill") => Some(Some(McpExposureMode::Skill)),
        Some("router") => Some(Some(McpExposureMode::Router)),
        Some("direct") => Some(Some(McpExposureMode::Direct)),
        Some(_) => None,
    }
}

#[allow(clippy::too_many_arguments)]
fn build_add_payload(
    args: &[String],
    url: Option<&str>,
    command: &[String],
    cwd: Option<&str>,
    exposure: Option<McpExposureMode>,
    bearer_token: Option<&str>,
    idle_timeout: Option<i64>,
) -> Result<McpServerConfig, &'static str> {
    if !args.is_empty() && !command.is_empty() {
        return Err("Specify local command either after -- or with --command, not both");
    }
    let local_command = if !args.is_empty() { args } else { command };
    if url.is_some() && !local_command.is_empty() {
        return Err("Provide either --url or a local command, not both");
    }
    let idle_timeout_ms = idle_timeout.map(|ms| ms as f64);
    if let Some(remote_url) = url {
        return Ok(McpServerConfig::Remote {
            url: remote_url.to_string(),
            headers: None,
            bearer_token: bearer_token.map(str::to_owned),
            oauth: None,
            disabled: None,
            exposure,
            idle_timeout_ms,
            pool: None,
            codemode: None,
            include_tools: None,
            exclude_tools: None,
            protocol: None,
            timeout: None,
        });
    }
    if local_command.is_empty() {
        return Err("Provide either --url or a local command (-- <cmd> <args...> or --command)");
    }
    Ok(McpServerConfig::Local {
        command: local_command.to_vec(),
        cwd: cwd.map(str::to_owned),
        environment: None,
        disabled: None,
        exposure,
        idle_timeout_ms,
        pool: None,
        codemode: None,
        include_tools: None,
        exclude_tools: None,
        protocol: None,
        timeout: None,
    })
}

#[allow(clippy::too_many_arguments)]
pub fn run_add(
    server: &str,
    args: &[String],
    url: Option<&str>,
    command: &[String],
    cwd: Option<&str>,
    exposure: Option<&str>,
    bearer_token: Option<&str>,
    idle_timeout: Option<i64>,
) -> DispatchOutcome {
    let Some(parsed_exposure) = parse_exposure(exposure) else {
        return DispatchOutcome::FallbackToBun;
    };
    let payload = match build_add_payload(
        args,
        url,
        command,
        cwd,
        parsed_exposure,
        bearer_token,
        idle_timeout,
    ) {
        Ok(payload) => payload,
        Err(message) => return config_error(message),
    };
    if server.is_empty() || matches!(url, Some("")) {
        return DispatchOutcome::FallbackToBun;
    }
    let route = format!("/api/mcp/{}", encode_uri_component(server));
    run_vibest(|client, _| async move {
        let raw: Value = client.put_json(&route, &payload).await?;
        let transformed = transform_server_info(raw).ok_or_else(|| {
            BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
        })?;
        write_value_json_line(&transformed)
    })
}

pub fn run_search(query: &str) -> DispatchOutcome {
    let Some(directory) = current_directory() else {
        return DispatchOutcome::FallbackToBun;
    };
    let params = McpSearchQuery {
        q: query.to_string(),
        directory: Some(directory),
    };
    run_vibest(|client, _| async move {
        let raw: Value = client
            .get_json_query(endpoints::MCP_SEARCH.path, &params)
            .await?;
        let transformed = transform_tool_list(raw).ok_or_else(|| {
            BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
        })?;
        write_value_json_line(&transformed)
    })
}

fn transform_read_result(mut value: Value) -> Option<Value> {
    let obj = value.as_object_mut()?;
    strip_null_fields(obj, &READ_RESULT_OPTIONAL_FIELDS);
    if let Some(contents) = obj.get_mut("contents").and_then(Value::as_array_mut) {
        for item in contents {
            strip_null_fields(item.as_object_mut()?, &RESOURCE_CONTENT_OPTIONAL_FIELDS);
        }
    }
    Some(value)
}

pub fn run_read(server: &str, uri: &str) -> DispatchOutcome {
    if server.is_empty() {
        return DispatchOutcome::FallbackToBun;
    }
    let Some(directory) = current_directory() else {
        return DispatchOutcome::FallbackToBun;
    };
    let route = format!("/api/mcp/{}/resources/read", encode_uri_component(server));
    let payload = McpReadRequest {
        uri: uri.to_string(),
        directory: Some(directory),
        max_bytes: None,
        scratchpad_dir: None,
    };
    run_vibest(|client, _| async move {
        let raw: Value = client.post_json(&route, &payload).await?;
        let transformed = transform_read_result(raw).ok_or_else(|| {
            BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
        })?;
        write_value_json_line(&transformed)
    })
}

fn parse_call_target<'a>(
    raw_server: &'a str,
    raw_tool: Option<&'a str>,
    raw_json: Option<&'a str>,
) -> Result<(&'a str, &'a str, Option<&'a str>), &'static str> {
    if let Some(dot) = raw_server.find('.')
        && dot > 0
        && dot < raw_server.len() - 1
        && raw_json.is_none()
    {
        return Ok((&raw_server[..dot], &raw_server[dot + 1..], raw_tool));
    }
    let Some(tool) = raw_tool.filter(|value| !value.trim().is_empty()) else {
        return Err("Specify <server> <tool> [json] or <server.tool> [json]");
    };
    Ok((raw_server, tool, raw_json))
}

fn parse_json_object(raw: &str) -> Option<BTreeMap<String, Value>> {
    let parsed: Value = serde_json::from_str(raw).ok()?;
    let Value::Object(map) = parsed else {
        return None;
    };
    Some(map.into_iter().collect())
}

fn transform_call_result(mut value: Value) -> Option<Value> {
    let obj = value.as_object_mut()?;
    strip_null_fields(obj, &CALL_RESULT_OPTIONAL_FIELDS);
    if let Some(content) = obj.get_mut("content").and_then(Value::as_array_mut) {
        for item in content {
            strip_null_fields(item.as_object_mut()?, &CALL_CONTENT_OPTIONAL_FIELDS);
        }
    }
    Some(value)
}

pub fn run_call(
    raw_server: &str,
    raw_tool: Option<&str>,
    raw_json: Option<&str>,
) -> DispatchOutcome {
    let (server, tool, json_text) = match parse_call_target(raw_server, raw_tool, raw_json) {
        Ok(target) => target,
        Err(message) => return config_error(message),
    };
    let arguments = match json_text.filter(|text| !text.trim().is_empty()) {
        Some(text) => match parse_json_object(text) {
            Some(map) => Some(map),
            None => return config_error("Tool arguments must be a JSON object"),
        },
        None => None,
    };
    if server.is_empty() || tool.is_empty() {
        return DispatchOutcome::FallbackToBun;
    }
    let Some(directory) = current_directory() else {
        return DispatchOutcome::FallbackToBun;
    };
    let route = format!(
        "/api/mcp/{}/tools/{}/call",
        encode_uri_component(server),
        encode_uri_component(tool)
    );
    let payload = McpCallRequest {
        arguments,
        directory: Some(directory),
        max_bytes: None,
        scratchpad_dir: None,
    };
    run_vibest(|client, _| async move {
        let raw: Value = client.post_json(&route, &payload).await?;
        let transformed = transform_call_result(raw).ok_or_else(|| {
            BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
        })?;
        write_value_json_line(&transformed)
    })
}

fn transform_exec_result(mut value: Value) -> Option<Value> {
    let obj = value.as_object_mut()?;
    strip_null_fields(obj, &EXEC_RESULT_OPTIONAL_FIELDS);
    if let Some(err_obj) = obj.get_mut("error").and_then(Value::as_object_mut) {
        strip_null_fields(err_obj, &EXEC_ERROR_OPTIONAL_FIELDS);
    }
    Some(value)
}

pub fn run_exec(
    inline_code: Option<&str>,
    file_path: Option<&str>,
    raw_input: Option<&str>,
    servers: &[String],
    timeout: Option<i64>,
) -> DispatchOutcome {
    let code = match file_path {
        Some(path_arg) => {
            let Some(resolved) = resolve_from_cwd(path_arg) else {
                return DispatchOutcome::FallbackToBun;
            };
            match fs::read_to_string(&resolved) {
                Ok(content) => Some(content),
                Err(error) => {
                    return config_error(format!("Failed to read {path_arg}: {error}"));
                }
            }
        }
        None => inline_code.map(str::to_owned),
    };
    let Some(code_body) = code.filter(|text| !text.trim().is_empty()) else {
        return config_error("Provide JavaScript code or --file <script.js>");
    };

    let bindings = match raw_input.filter(|text| !text.trim().is_empty()) {
        Some(text) => match serde_json::from_str::<Value>(text) {
            Ok(decoded) => {
                let mut map = BTreeMap::new();
                map.insert("input".to_string(), decoded);
                Some(map)
            }
            Err(_) => return config_error("Invalid --input JSON value"),
        },
        None => None,
    };

    if let Some(ms) = timeout
        && !(1..=MAX_CODEMODE_TIMEOUT_MS).contains(&ms)
    {
        return DispatchOutcome::FallbackToBun;
    }

    let Some(directory) = current_directory() else {
        return DispatchOutcome::FallbackToBun;
    };
    let payload = CodeModeExecuteRequest {
        code: code_body,
        directory: Some(directory),
        servers: (!servers.is_empty()).then(|| servers.to_vec()),
        bindings,
        state: None,
        limits: timeout.map(|ms| CodeModeExecutionLimits {
            timeout_ms: Some(ms),
            max_tool_calls: None,
            max_log_bytes: None,
        }),
    };
    let http_timeout = timeout.map_or(DEFAULT_TIMEOUT, |ms| {
        DEFAULT_TIMEOUT.max(Duration::from_millis((ms as u64).saturating_add(30_000)))
    });
    run_vibest(|client, _| async move {
        let raw: Value = client
            .with_timeout(http_timeout)
            .post_json(endpoints::CODEMODE_EXECUTE.path, &payload)
            .await?;
        let transformed = transform_exec_result(raw).ok_or_else(|| {
            BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
        })?;
        write_value_json_line(&transformed)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_add_payload_validates_mutually_exclusive_inputs() {
        assert_eq!(
            build_add_payload(
                &["npx".to_string()],
                None,
                &["node".to_string()],
                None,
                None,
                None,
                None
            ),
            Err("Specify local command either after -- or with --command, not both")
        );
        assert_eq!(
            build_add_payload(
                &["npx".to_string()],
                Some("https://example.com"),
                &[],
                None,
                None,
                None,
                None
            ),
            Err("Provide either --url or a local command, not both")
        );
        assert_eq!(
            build_add_payload(&[], None, &[], None, None, None, None),
            Err("Provide either --url or a local command (-- <cmd> <args...> or --command)")
        );

        let remote = build_add_payload(
            &[],
            Some("https://mcp.example.com"),
            &[],
            None,
            Some(McpExposureMode::Direct),
            Some("secret"),
            Some(1000),
        )
        .expect("remote config");
        let encoded = serde_json::to_value(&remote).expect("json");
        assert_eq!(encoded["type"], "remote");
        assert_eq!(encoded["url"], "https://mcp.example.com");
        assert_eq!(encoded["bearerToken"], "secret");
        assert_eq!(encoded["exposure"], "direct");
        assert_eq!(encoded["idleTimeoutMs"], 1000.0);

        let local = build_add_payload(
            &["npx".to_string(), "srv".to_string()],
            None,
            &[],
            Some("/tmp"),
            Some(McpExposureMode::Skill),
            None,
            None,
        )
        .expect("local config");
        let encoded = serde_json::to_value(&local).expect("json");
        assert_eq!(encoded["type"], "local");
        assert_eq!(encoded["command"], serde_json::json!(["npx", "srv"]));
        assert_eq!(encoded["cwd"], "/tmp");
        assert_eq!(encoded["exposure"], "skill");
    }

    #[test]
    fn parse_call_target_handles_dotted_and_positional_forms() {
        assert_eq!(
            parse_call_target("github.create_issue", Some("{\"a\":1}"), None),
            Ok(("github", "create_issue", Some("{\"a\":1}")))
        );
        assert_eq!(
            parse_call_target("github.create_issue", None, None),
            Ok(("github", "create_issue", None))
        );
        assert_eq!(
            parse_call_target("a.b", Some("tool"), Some("{}")),
            Ok(("a.b", "tool", Some("{}")))
        );
        assert_eq!(
            parse_call_target("github", Some("list"), Some("{}")),
            Ok(("github", "list", Some("{}")))
        );
        assert_eq!(
            parse_call_target("github", None, None),
            Err("Specify <server> <tool> [json] or <server.tool> [json]")
        );
        assert_eq!(
            parse_call_target("github", Some("   "), None),
            Err("Specify <server> <tool> [json] or <server.tool> [json]")
        );
    }

    #[test]
    fn transform_exec_and_call_preserve_explicit_null_values() {
        let exec_raw: Value = serde_json::from_str(
            r#"{"ok":true,"value":null,"logs":[],"calls":[],"storeWrites":{"set":{},"delete":[]},"truncated":null,"outputFile":null}"#,
        )
        .expect("parse exec");
        assert_eq!(
            serde_json::to_string(&transform_exec_result(exec_raw).expect("exec")).expect("json"),
            r#"{"ok":true,"value":null,"logs":[],"calls":[],"storeWrites":{"set":{},"delete":[]}}"#
        );

        let call_raw: Value = serde_json::from_str(
            r#"{"isError":false,"structured":null,"content":[{"type":"media","data":"AA==","mimeType":"image/png","uri":null}],"truncated":null,"outputFile":null}"#,
        )
        .expect("parse call");
        assert_eq!(
            serde_json::to_string(&transform_call_result(call_raw).expect("call")).expect("json"),
            r#"{"isError":false,"structured":null,"content":[{"type":"media","data":"AA==","mimeType":"image/png"}]}"#
        );
    }
}

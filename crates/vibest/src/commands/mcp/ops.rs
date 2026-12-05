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

use crate::commands::mcp::{transform_server_info, transform_tool_list};
use crate::commands::{current_directory, resolve_from_cwd, strip_null_fields};
use crate::rpc::{run_vibest, write_stderr_line, write_transformed_json};

const READ_RESULT_OPTIONAL_FIELDS: [&str; 2] = ["truncated", "outputFile"];
const RESOURCE_CONTENT_OPTIONAL_FIELDS: [&str; 3] = ["mimeType", "text", "blob"];
const CALL_RESULT_OPTIONAL_FIELDS: [&str; 2] = ["truncated", "outputFile"];
const CALL_CONTENT_OPTIONAL_FIELDS: [&str; 1] = ["uri"];
const EXEC_RESULT_OPTIONAL_FIELDS: [&str; 2] = ["truncated", "outputFile"];
const EXEC_ERROR_OPTIONAL_FIELDS: [&str; 2] = ["name", "stack"];
const MAX_CODEMODE_TIMEOUT_MS: i64 = 300_000;

#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct McpAddOptions {
    #[arg(help = "Server name")]
    pub server: String,
    #[arg(
        last = true,
        value_name = "COMMAND",
        help = "Local MCP server command and arguments after -- (for example: vibest mcp add fs -- npx -y @modelcontextprotocol/server-filesystem /dir)"
    )]
    pub args: Vec<String>,
    #[arg(long, help = "Remote MCP server URL")]
    pub url: Option<String>,
    #[arg(long, help = "Working directory for a local MCP server")]
    pub cwd: Option<String>,
    #[arg(
        long,
        value_parser = ["skill", "router", "direct"],
        help = "Tool exposure mode: skill, router, or direct (default skill)"
    )]
    pub exposure: Option<String>,
    #[arg(long, help = "Bearer token or !command for a remote MCP server")]
    pub bearer_token: Option<String>,
    #[arg(
        long,
        value_parser = crate::endpoint::integer,
        allow_negative_numbers = true,
        value_name = "integer",
        help = "Idle timeout in milliseconds before scale-to-zero eviction"
    )]
    pub idle_timeout: Option<i64>,
}

fn config_error(message: impl std::fmt::Display) -> ExitCode {
    write_stderr_line(&format!("McpConfigError: {message}"));
    ExitCode::FAILURE
}

fn parse_exposure(raw: &str) -> Result<McpExposureMode, ()> {
    match raw {
        "skill" => Ok(McpExposureMode::Skill),
        "router" => Ok(McpExposureMode::Router),
        "direct" => Ok(McpExposureMode::Direct),
        _ => Err(()),
    }
}

fn build_add_payload(
    opts: &McpAddOptions,
    exposure: Option<McpExposureMode>,
) -> Result<McpServerConfig, &'static str> {
    if opts.url.is_some() && !opts.args.is_empty() {
        return Err("Provide either --url or a local command, not both");
    }
    let idle_timeout_ms = opts.idle_timeout.map(|ms| ms as f64);
    if let Some(ref remote_url) = opts.url {
        return Ok(McpServerConfig::Remote {
            url: remote_url.clone(),
            headers: None,
            bearer_token: opts.bearer_token.clone(),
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
    if opts.args.is_empty() {
        return Err("Provide either --url or a local command (-- <cmd> <args...>)");
    }
    Ok(McpServerConfig::Local {
        command: opts.args.clone(),
        cwd: opts.cwd.clone(),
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

pub fn run_add(opts: &McpAddOptions) -> ExitCode {
    let Ok(parsed_exposure) = opts.exposure.as_deref().map(parse_exposure).transpose() else {
        return config_error("Invalid --exposure value");
    };
    let payload = match build_add_payload(opts, parsed_exposure) {
        Ok(payload) => payload,
        Err(message) => return config_error(message),
    };
    if opts.server.is_empty() || matches!(opts.url.as_deref(), Some("")) {
        return config_error("Server name and URL must not be empty");
    }
    let route = format!("/api/mcp/{}", encode_uri_component(&opts.server));
    run_vibest(|client, _| async move {
        let raw: Value = client.put_json(&route, &payload).await?;
        write_transformed_json(raw, transform_server_info)
    })
}

pub fn run_search(query: &str) -> ExitCode {
    let Some(directory) = current_directory() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };
    let params = McpSearchQuery {
        q: query.to_string(),
        directory: Some(directory),
    };
    run_vibest(|client, _| async move {
        let raw: Value = client
            .get_json_query(endpoints::MCP_SEARCH.path, &params)
            .await?;
        write_transformed_json(raw, transform_tool_list)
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

pub fn run_read(server: &str, uri: &str) -> ExitCode {
    if server.is_empty() {
        return config_error("Server name must not be empty");
    }
    let Some(directory) = current_directory() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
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
        write_transformed_json(raw, transform_read_result)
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

pub fn run_call(raw_server: &str, raw_tool: Option<&str>, raw_json: Option<&str>) -> ExitCode {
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
    if server.is_empty() {
        return config_error("Server name must not be empty");
    }
    let Some(directory) = current_directory() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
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
        write_transformed_json(raw, transform_call_result)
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
) -> ExitCode {
    let code = match file_path {
        Some(path_arg) => {
            let Some(resolved) = resolve_from_cwd(path_arg) else {
                write_stderr_line("IoError: could not determine current directory");
                return ExitCode::FAILURE;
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
        return config_error(format!(
            "--timeout must be between 1 and {MAX_CODEMODE_TIMEOUT_MS}"
        ));
    }

    let Some(directory) = current_directory() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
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
        write_transformed_json(raw, transform_exec_result)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_add_payload_validates_mutually_exclusive_inputs() {
        let base = McpAddOptions {
            server: "srv".to_string(),
            args: Vec::new(),
            url: None,
            cwd: None,
            exposure: None,
            bearer_token: None,
            idle_timeout: None,
        };
        let both_kinds = McpAddOptions {
            args: vec!["npx".to_string()],
            url: Some("https://example.com".to_string()),
            ..base.clone()
        };
        assert_eq!(
            build_add_payload(&both_kinds, None),
            Err("Provide either --url or a local command, not both")
        );
        assert_eq!(
            build_add_payload(&base, None),
            Err("Provide either --url or a local command (-- <cmd> <args...>)")
        );

        let remote_opts = McpAddOptions {
            url: Some("https://mcp.example.com".to_string()),
            bearer_token: Some("secret".to_string()),
            idle_timeout: Some(1000),
            ..base.clone()
        };
        let remote =
            build_add_payload(&remote_opts, Some(McpExposureMode::Direct)).expect("remote config");
        let encoded = serde_json::to_value(&remote).expect("json");
        assert_eq!(encoded["type"], "remote");
        assert_eq!(encoded["url"], "https://mcp.example.com");
        assert_eq!(encoded["bearerToken"], "secret");
        assert_eq!(encoded["exposure"], "direct");
        assert_eq!(encoded["idleTimeoutMs"], 1000.0);

        let local_opts = McpAddOptions {
            args: vec!["npx".to_string(), "srv".to_string()],
            cwd: Some("/tmp".to_string()),
            ..base
        };
        let local =
            build_add_payload(&local_opts, Some(McpExposureMode::Skill)).expect("local config");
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

use std::path::Path;
use std::process::ExitCode;

use serde_json::{Map, Value};
use vibest_sock::{Method, encode_uri_component, socket_path_in, vibest_home};

use crate::caller::CallerContext;
use crate::commands::mcp::{
    EVENT_TYPE_OPTIONAL_FIELDS, SKILL_FRONTMATTER_OPTIONAL_FIELDS, SKILL_RESOURCE_OPTIONAL_FIELDS,
    TOOL_INFO_OPTIONAL_FIELDS, transform_server_list, transform_tool_list,
};
use crate::commands::{build_query, strip_null_fields};
use crate::rpc::{
    DEFAULT_TIMEOUT, DispatchOutcome, RpcOutcome, execute_get_json, execute_get_json_line,
    request_at, write_json_line, write_stderr_line, write_stdout_line,
};

fn transform_tool_info(mut value: Value) -> Option<Value> {
    let obj = value.as_object_mut()?;
    strip_null_fields(obj, &TOOL_INFO_OPTIONAL_FIELDS);
    Some(value)
}

fn transform_event_list(mut value: Value) -> Option<Value> {
    let items = value.as_array_mut()?;
    for item in items {
        let obj = item.as_object_mut()?;
        strip_null_fields(obj, &EVENT_TYPE_OPTIONAL_FIELDS);
    }
    Some(value)
}

fn transform_skill_list(mut value: Value) -> Option<Value> {
    let items = value.as_array_mut()?;
    for item in items {
        let obj = item.as_object_mut()?;
        if let Some(frontmatter) = obj.get_mut("frontmatter").and_then(Value::as_object_mut) {
            strip_null_fields(frontmatter, &SKILL_FRONTMATTER_OPTIONAL_FIELDS);
        }
        if let Some(resources) = obj.get_mut("resources").and_then(Value::as_array_mut) {
            for res in resources {
                let res_obj = res.as_object_mut()?;
                strip_null_fields(res_obj, &SKILL_RESOURCE_OPTIONAL_FIELDS);
            }
        }
    }
    Some(value)
}

fn optional_array_get<F>(
    socket: &Path,
    headers: &[(String, String)],
    route: &str,
    transform: F,
) -> Result<Value, DispatchOutcome>
where
    F: FnOnce(Value) -> Option<Value>,
{
    match request_at(socket, Method::Get, headers, route, None, DEFAULT_TIMEOUT) {
        RpcOutcome::Success(response) => serde_json::from_slice::<Value>(&response.body)
            .ok()
            .and_then(transform)
            .ok_or_else(|| {
                write_stderr_line("InvalidResponse: unexpected response payload");
                DispatchOutcome::Exit(ExitCode::FAILURE)
            }),
        RpcOutcome::ApiFailure { .. } => Ok(Value::Array(Vec::new())),
    }
}

pub fn run_ls(
    server: Option<&str>,
    tool: Option<&str>,
    events: bool,
    skills: bool,
    types: bool,
) -> DispatchOutcome {
    let filter_count = usize::from(events) + usize::from(skills) + usize::from(types);
    if filter_count > 1 {
        write_stderr_line("McpConfigError: Specify at most one of --events, --skills, or --types");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if types && tool.is_some() {
        write_stderr_line("McpConfigError: --types cannot be combined with a <tool> argument");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if server.is_none() && !types && (events || skills) {
        write_stderr_line("McpConfigError: --events and --skills require a <server> argument");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if matches!(server, Some("")) || matches!(tool, Some("")) {
        write_stderr_line("McpConfigError: server and tool names must not be empty");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    let directory = caller.repository_root.as_str();

    if types {
        let route = build_query(
            "/api/codemode/declarations",
            &[("directory", Some(directory)), ("server", server)],
        );
        return execute_get_json(&route, |value| {
            let declarations = value.as_object()?.get("declarations")?.as_str()?;
            write_stdout_line(declarations);
            Some(())
        });
    }

    let Some(server_name) = server else {
        let route = build_query("/api/mcp", &[("directory", Some(directory))]);
        return execute_get_json_line(&route, transform_server_list);
    };

    let encoded_server = encode_uri_component(server_name);

    if let Some(tool_name) = tool {
        let route = build_query(
            &format!(
                "/api/mcp/{encoded_server}/tools/{}",
                encode_uri_component(tool_name)
            ),
            &[("directory", Some(directory))],
        );
        return execute_get_json_line(&route, transform_tool_info);
    }

    if events {
        let route = build_query(
            &format!("/api/mcp/{encoded_server}/events"),
            &[("directory", Some(directory))],
        );
        return execute_get_json_line(&route, transform_event_list);
    }

    if skills {
        let route = build_query(
            &format!("/api/mcp/{encoded_server}/skills"),
            &[("directory", Some(directory))],
        );
        return execute_get_json_line(&route, transform_skill_list);
    }

    let socket = socket_path_in(&vibest_home());
    let headers = caller.to_headers();
    let tools_route = build_query(
        "/api/mcp/tools",
        &[
            ("server", Some(server_name)),
            ("directory", Some(directory)),
        ],
    );
    let tools = match request_at(
        &socket,
        Method::Get,
        &headers,
        &tools_route,
        None,
        DEFAULT_TIMEOUT,
    ) {
        RpcOutcome::Success(response) => {
            let Some(parsed) = serde_json::from_slice::<Value>(&response.body)
                .ok()
                .and_then(transform_tool_list)
            else {
                write_stderr_line("InvalidResponse: unexpected tool list payload");
                return DispatchOutcome::Exit(ExitCode::FAILURE);
            };
            parsed
        }
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
    };

    let skills_route = build_query(
        &format!("/api/mcp/{encoded_server}/skills"),
        &[("directory", Some(directory))],
    );
    let skill_items =
        match optional_array_get(&socket, &headers, &skills_route, transform_skill_list) {
            Ok(value) => value,
            Err(outcome) => return outcome,
        };

    let events_route = build_query(
        &format!("/api/mcp/{encoded_server}/events"),
        &[("directory", Some(directory))],
    );
    let event_items =
        match optional_array_get(&socket, &headers, &events_route, transform_event_list) {
            Ok(value) => value,
            Err(outcome) => return outcome,
        };

    let mut out = Map::with_capacity(4);
    out.insert("server".to_string(), Value::String(server_name.to_string()));
    out.insert("tools".to_string(), tools);
    out.insert("skills".to_string(), skill_items);
    out.insert("events".to_string(), event_items);
    match write_json_line(&Value::Object(out)) {
        Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        None => {
            write_stderr_line("InvalidResponse: failed to encode output");
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_optional_null_fields_across_mcp_ls_payloads() {
        let servers: Value = serde_json::from_str(
            r#"[{"name":"fs","type":"local","exposure":"skill","status":{"status":"needs_auth","error":"login","requiredScope":null},"title":null,"instructions":null,"toolCount":1,"capabilities":null,"pooled":null,"codemode":true,"disabled":null,"url":null,"command":["npx"]}]"#,
        )
        .expect("parse servers");
        assert_eq!(
            serde_json::to_string(&transform_server_list(servers).expect("servers")).expect("json"),
            r#"[{"name":"fs","type":"local","exposure":"skill","status":{"status":"needs_auth","error":"login"},"toolCount":1,"codemode":true,"command":["npx"]}]"#
        );

        let tool: Value = serde_json::from_str(
            r#"{"server":"fs","name":"read","title":null,"description":"Read","signature":"read()","inputSchema":{},"outputSchema":null,"annotations":null}"#,
        )
        .expect("parse tool");
        assert_eq!(
            serde_json::to_string(&transform_tool_info(tool).expect("tool")).expect("json"),
            r#"{"server":"fs","name":"read","description":"Read","signature":"read()","inputSchema":{}}"#
        );

        let events: Value = serde_json::from_str(
            r#"[{"name":"push","description":null,"delivery":["sse"],"inputSchema":null,"payloadSchema":null}]"#,
        )
        .expect("parse events");
        assert_eq!(
            serde_json::to_string(&transform_event_list(events).expect("events")).expect("json"),
            r#"[{"name":"push","delivery":["sse"]}]"#
        );

        let skills: Value = serde_json::from_str(
            r#"[{"uri":"skill://a","frontmatter":{"name":"a","description":null},"resources":[{"uri":"skill://a/r","digest":null,"size":42}]}]"#,
        )
        .expect("parse skills");
        assert_eq!(
            serde_json::to_string(&transform_skill_list(skills).expect("skills")).expect("json"),
            r#"[{"uri":"skill://a","frontmatter":{"name":"a"},"resources":[{"uri":"skill://a/r","size":42}]}]"#
        );
    }
}

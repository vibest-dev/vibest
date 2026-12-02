use std::process::ExitCode;

use serde_json::{Map, Value, json};
use vibest_sock::{Method, encode_uri_component, socket_path_in, vibest_home};

use crate::caller::CallerContext;
use crate::commands::{build_query, execute_mutating_void, strip_null_fields};
use crate::parse::Values;
use crate::rpc::{
    DEFAULT_TIMEOUT, DispatchOutcome, FallbackPolicy, RpcOutcome, execute_get_json,
    execute_get_json_line, request_at, write_json_line, write_stderr_line, write_stdout_line,
};

const SERVER_INFO_OPTIONAL_FIELDS: [&str; 8] = [
    "title",
    "instructions",
    "capabilities",
    "pooled",
    "codemode",
    "disabled",
    "url",
    "command",
];
const SERVER_STATUS_OPTIONAL_FIELDS: [&str; 1] = ["requiredScope"];
const TOOL_INFO_OPTIONAL_FIELDS: [&str; 4] =
    ["title", "description", "outputSchema", "annotations"];
const EVENT_TYPE_OPTIONAL_FIELDS: [&str; 4] =
    ["description", "delivery", "inputSchema", "payloadSchema"];
const SKILL_FRONTMATTER_OPTIONAL_FIELDS: [&str; 1] = ["description"];
const SKILL_RESOURCE_OPTIONAL_FIELDS: [&str; 2] = ["digest", "size"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum McpCommand {
    Ls {
        server: Option<String>,
        tool: Option<String>,
        events: bool,
        skills: bool,
        types: bool,
    },
    Remove {
        server: String,
    },
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<McpCommand> {
    match subcommand {
        "ls" => Some(McpCommand::Ls {
            server: values.arg_string("server"),
            tool: values.arg_string("tool"),
            events: values.flag_bool("events"),
            skills: values.flag_bool("skills"),
            types: values.flag_bool("types"),
        }),
        "remove" => Some(McpCommand::Remove {
            server: values.arg_string("server").filter(|s| !s.is_empty())?,
        }),
        _ => None,
    }
}

fn transform_server_list(mut value: Value) -> Option<Value> {
    let items = value.as_array_mut()?;
    for item in items {
        let obj = item.as_object_mut()?;
        strip_null_fields(obj, &SERVER_INFO_OPTIONAL_FIELDS);
        if let Some(status) = obj.get_mut("status").and_then(Value::as_object_mut) {
            strip_null_fields(status, &SERVER_STATUS_OPTIONAL_FIELDS);
        }
    }
    Some(value)
}

fn transform_tool_info(mut value: Value) -> Option<Value> {
    let obj = value.as_object_mut()?;
    strip_null_fields(obj, &TOOL_INFO_OPTIONAL_FIELDS);
    Some(value)
}

fn transform_tool_list(mut value: Value) -> Option<Value> {
    let items = value.as_array_mut()?;
    for item in items {
        let obj = item.as_object_mut()?;
        strip_null_fields(obj, &TOOL_INFO_OPTIONAL_FIELDS);
    }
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
    socket: &std::path::Path,
    headers: &[(String, String)],
    route: &str,
    transform: F,
) -> Result<Value, DispatchOutcome>
where
    F: FnOnce(Value) -> Option<Value>,
{
    match request_at(
        socket,
        Method::Get,
        headers,
        route,
        None,
        DEFAULT_TIMEOUT,
        FallbackPolicy::Read,
    ) {
        RpcOutcome::Success(response) => serde_json::from_slice::<Value>(&response.body)
            .ok()
            .and_then(transform)
            .ok_or(DispatchOutcome::FallbackToBun),
        RpcOutcome::ApiFailure { .. } => Ok(Value::Array(Vec::new())),
        RpcOutcome::FallbackToBun => Err(DispatchOutcome::FallbackToBun),
    }
}

fn run_ls(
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
        return DispatchOutcome::FallbackToBun;
    }

    let Some(caller) = CallerContext::from_env() else {
        return DispatchOutcome::FallbackToBun;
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
        FallbackPolicy::Read,
    ) {
        RpcOutcome::Success(response) => {
            let Some(parsed) = serde_json::from_slice::<Value>(&response.body)
                .ok()
                .and_then(transform_tool_list)
            else {
                return DispatchOutcome::FallbackToBun;
            };
            parsed
        }
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
        RpcOutcome::FallbackToBun => return DispatchOutcome::FallbackToBun,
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
        None => DispatchOutcome::FallbackToBun,
    }
}

pub fn run(command: &McpCommand) -> DispatchOutcome {
    match command {
        McpCommand::Ls {
            server,
            tool,
            events,
            skills,
            types,
        } => run_ls(server.as_deref(), tool.as_deref(), *events, *skills, *types),
        McpCommand::Remove { server } => {
            let route = format!("/api/mcp/{}", encode_uri_component(server));
            execute_mutating_void(Method::Delete, &route, || {
                write_json_line(&json!({ "removed": server }))
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<McpCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("mcp");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::Mcp(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_mcp_ls_and_remove_variants() {
        assert_eq!(
            parse(&["ls"]),
            Some(McpCommand::Ls {
                server: None,
                tool: None,
                events: false,
                skills: false,
                types: false,
            })
        );
        assert_eq!(
            parse(&["ls", "github", "create_issue"]),
            Some(McpCommand::Ls {
                server: Some("github".to_string()),
                tool: Some("create_issue".to_string()),
                events: false,
                skills: false,
                types: false,
            })
        );
        assert_eq!(
            parse(&["ls", "github", "--events"]),
            Some(McpCommand::Ls {
                server: Some("github".to_string()),
                tool: None,
                events: true,
                skills: false,
                types: false,
            })
        );
        assert_eq!(
            parse(&["ls", "--types"]),
            Some(McpCommand::Ls {
                server: None,
                tool: None,
                events: false,
                skills: false,
                types: true,
            })
        );
        assert_eq!(
            parse(&["rm", "github"]),
            Some(McpCommand::Remove {
                server: "github".to_string(),
            })
        );
        assert_eq!(
            parse(&["remove", "github"]),
            Some(McpCommand::Remove {
                server: "github".to_string(),
            })
        );
        assert_eq!(parse(&["rm", ""]), None);
        assert_eq!(parse(&["add", "github"]), None);
    }

    #[test]
    fn strip_optional_null_fields_across_mcp_payloads() {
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

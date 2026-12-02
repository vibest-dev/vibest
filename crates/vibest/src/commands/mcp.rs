mod auth;
mod ls;
mod ops;

use serde_json::{Value, json};
use vibest_sock::{Method, encode_uri_component};

use crate::commands::{execute_mutating_void, strip_null_fields};
use crate::parse::Values;
use crate::rpc::{DispatchOutcome, write_json_line};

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
    Add {
        server: String,
        args: Vec<String>,
        url: Option<String>,
        command: Vec<String>,
        cwd: Option<String>,
        exposure: Option<String>,
        bearer_token: Option<String>,
        idle_timeout: Option<i64>,
    },
    Remove {
        server: String,
    },
    Search {
        query: String,
    },
    Read {
        server: String,
        uri: String,
    },
    Call {
        server: String,
        tool: Option<String>,
        json: Option<String>,
    },
    Exec {
        code: Option<String>,
        file: Option<String>,
        input: Option<String>,
        servers: Vec<String>,
        timeout: Option<i64>,
    },
    AuthStart {
        server: String,
    },
    AuthComplete {
        server: String,
        redirect: String,
        state: Option<String>,
    },
    AuthSetToken {
        server: String,
        token: String,
        refresh_token: Option<String>,
        scope: Option<String>,
    },
    AuthLogout {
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
        "add" => Some(McpCommand::Add {
            server: values.arg_string("server")?,
            args: values.arg_list("command"),
            url: values.flag_string("url"),
            command: values.flag_list("command"),
            cwd: values.flag_string("cwd"),
            exposure: values.flag_string("exposure"),
            bearer_token: values.flag_string("bearer-token"),
            idle_timeout: values.flag_int("idle-timeout"),
        }),
        "remove" => Some(McpCommand::Remove {
            server: values.arg_string("server").filter(|s| !s.is_empty())?,
        }),
        "search" => Some(McpCommand::Search {
            query: values.arg_string("query")?,
        }),
        "read" => Some(McpCommand::Read {
            server: values.arg_string("server")?,
            uri: values.arg_string("uri")?,
        }),
        "call" => Some(McpCommand::Call {
            server: values.arg_string("server")?,
            tool: values.arg_string("tool"),
            json: values.arg_string("json"),
        }),
        "exec" => Some(McpCommand::Exec {
            code: values.arg_string("code"),
            file: values.flag_string("file"),
            input: values.flag_string("input"),
            servers: values.flag_list("server"),
            timeout: values.flag_int("timeout"),
        }),
        _ => None,
    }
}

pub fn from_auth_values(subcommand: &str, values: &Values) -> Option<McpCommand> {
    match subcommand {
        "start" => Some(McpCommand::AuthStart {
            server: values.arg_string("server")?,
        }),
        "complete" => Some(McpCommand::AuthComplete {
            server: values.arg_string("server")?,
            redirect: values.arg_string("redirect-url-or-code")?,
            state: values.flag_string("state"),
        }),
        "set-token" => Some(McpCommand::AuthSetToken {
            server: values.arg_string("server")?,
            token: values.arg_string("token")?,
            refresh_token: values.flag_string("refresh-token"),
            scope: values.flag_string("scope"),
        }),
        "logout" => Some(McpCommand::AuthLogout {
            server: values.arg_string("server")?,
        }),
        _ => None,
    }
}

fn transform_server_info(mut value: Value) -> Option<Value> {
    let obj = value.as_object_mut()?;
    strip_null_fields(obj, &SERVER_INFO_OPTIONAL_FIELDS);
    if let Some(status) = obj.get_mut("status").and_then(Value::as_object_mut) {
        strip_null_fields(status, &SERVER_STATUS_OPTIONAL_FIELDS);
    }
    Some(value)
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

fn transform_tool_list(mut value: Value) -> Option<Value> {
    let items = value.as_array_mut()?;
    for item in items {
        let obj = item.as_object_mut()?;
        strip_null_fields(obj, &TOOL_INFO_OPTIONAL_FIELDS);
    }
    Some(value)
}

pub fn run(command: &McpCommand) -> DispatchOutcome {
    match command {
        McpCommand::Ls {
            server,
            tool,
            events,
            skills,
            types,
        } => ls::run_ls(server.as_deref(), tool.as_deref(), *events, *skills, *types),
        McpCommand::Add {
            server,
            args,
            url,
            command,
            cwd,
            exposure,
            bearer_token,
            idle_timeout,
        } => ops::run_add(
            server,
            args,
            url.as_deref(),
            command,
            cwd.as_deref(),
            exposure.as_deref(),
            bearer_token.as_deref(),
            *idle_timeout,
        ),
        McpCommand::Remove { server } => {
            let route = format!("/api/mcp/{}", encode_uri_component(server));
            execute_mutating_void(Method::Delete, &route, || {
                write_json_line(&json!({ "removed": server }))
            })
        }
        McpCommand::Search { query } => ops::run_search(query),
        McpCommand::Read { server, uri } => ops::run_read(server, uri),
        McpCommand::Call { server, tool, json } => {
            ops::run_call(server, tool.as_deref(), json.as_deref())
        }
        McpCommand::Exec {
            code,
            file,
            input,
            servers,
            timeout,
        } => ops::run_exec(
            code.as_deref(),
            file.as_deref(),
            input.as_deref(),
            servers,
            *timeout,
        ),
        McpCommand::AuthStart { server } => auth::run_start(server),
        McpCommand::AuthComplete {
            server,
            redirect,
            state,
        } => auth::run_complete(server, redirect, state.as_deref()),
        McpCommand::AuthSetToken {
            server,
            token,
            refresh_token,
            scope,
        } => auth::run_set_token(server, token, refresh_token.as_deref(), scope.as_deref()),
        McpCommand::AuthLogout { server } => auth::run_logout(server),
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
    fn parse_mcp_subcommands() {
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
            parse(&[
                "add",
                "fs",
                "--cwd",
                "/work",
                "--exposure",
                "router",
                "--idle-timeout",
                "5000",
                "--",
                "npx",
                "-y",
                "@pkg"
            ]),
            Some(McpCommand::Add {
                server: "fs".to_string(),
                args: vec!["npx".to_string(), "-y".to_string(), "@pkg".to_string()],
                url: None,
                command: Vec::new(),
                cwd: Some("/work".to_string()),
                exposure: Some("router".to_string()),
                bearer_token: None,
                idle_timeout: Some(5000),
            })
        );
        assert_eq!(
            parse(&[
                "add",
                "remote",
                "--url",
                "https://mcp.example.com",
                "--bearer-token",
                "tok_1"
            ]),
            Some(McpCommand::Add {
                server: "remote".to_string(),
                args: Vec::new(),
                url: Some("https://mcp.example.com".to_string()),
                command: Vec::new(),
                cwd: None,
                exposure: None,
                bearer_token: Some("tok_1".to_string()),
                idle_timeout: None,
            })
        );
        assert_eq!(
            parse(&["rm", "github"]),
            Some(McpCommand::Remove {
                server: "github".to_string(),
            })
        );
        assert_eq!(
            parse(&["search", "issue"]),
            Some(McpCommand::Search {
                query: "issue".to_string(),
            })
        );
        assert_eq!(
            parse(&["read", "github", "skill://github/guide"]),
            Some(McpCommand::Read {
                server: "github".to_string(),
                uri: "skill://github/guide".to_string(),
            })
        );
        assert_eq!(
            parse(&["call", "github.list_issues", "{\"state\":\"open\"}"]),
            Some(McpCommand::Call {
                server: "github.list_issues".to_string(),
                tool: Some("{\"state\":\"open\"}".to_string()),
                json: None,
            })
        );
        assert_eq!(
            parse(&[
                "exec",
                "return 1;",
                "--input",
                "{\"a\":1}",
                "--server",
                "fs",
                "--server",
                "gh",
                "--timeout",
                "5000"
            ]),
            Some(McpCommand::Exec {
                code: Some("return 1;".to_string()),
                file: None,
                input: Some("{\"a\":1}".to_string()),
                servers: vec!["fs".to_string(), "gh".to_string()],
                timeout: Some(5000),
            })
        );
        assert_eq!(
            parse(&["auth", "start", "gh"]),
            Some(McpCommand::AuthStart {
                server: "gh".to_string(),
            })
        );
        assert_eq!(
            parse(&["auth", "complete", "gh", "code_1", "--state", "st_1"]),
            Some(McpCommand::AuthComplete {
                server: "gh".to_string(),
                redirect: "code_1".to_string(),
                state: Some("st_1".to_string()),
            })
        );
        assert_eq!(
            parse(&[
                "auth",
                "set-token",
                "gh",
                "tok_1",
                "--refresh-token",
                "ref_1",
                "--scope",
                "read"
            ]),
            Some(McpCommand::AuthSetToken {
                server: "gh".to_string(),
                token: "tok_1".to_string(),
                refresh_token: Some("ref_1".to_string()),
                scope: Some("read".to_string()),
            })
        );
        assert_eq!(
            parse(&["auth", "logout", "gh"]),
            Some(McpCommand::AuthLogout {
                server: "gh".to_string(),
            })
        );
        assert_eq!(parse(&["rm", ""]), None);
    }
}

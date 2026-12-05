use std::process::ExitCode;
mod ls;
mod ops;

use serde_json::{Value, json};
use vibest_api::{Method, encode_uri_component};

use crate::commands::{execute_mutating_void, strip_null_fields};
use crate::rpc::write_json_line;

pub use self::ops::McpAddOptions;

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

#[derive(Debug, Clone, PartialEq, Eq, clap::Subcommand)]
pub enum McpCommand {
    #[command(
        about = "List MCP servers, inspect a server (tools/skills/events), or describe one tool"
    )]
    Ls {
        #[arg(help = "Optional server name")]
        server: Option<String>,
        #[arg(help = "Optional tool name to describe")]
        tool: Option<String>,
        #[arg(long, help = "List only SEP-3415 event types for the server")]
        events: bool,
        #[arg(long, help = "List only SEP-2640 skills for the server")]
        skills: bool,
        #[arg(
            long,
            help = "Print TypeScript declarations for CodeMode (all servers or one server)"
        )]
        types: bool,
    },
    #[command(about = "Add or update a local or remote MCP server in ~/.vibest/mcp.json")]
    Add(Box<McpAddOptions>),
    #[command(
        visible_alias = "rm",
        about = "Remove a configured MCP server and stop its connection"
    )]
    Remove {
        #[arg(value_parser = clap::builder::NonEmptyStringValueParser::new(), help = "Server name")]
        server: String,
    },
    #[command(about = "Search cached MCP tools across all configured servers")]
    Search {
        #[arg(help = "Search text")]
        query: String,
    },
    #[command(about = "Read a SEP-2640 skill:// URI (with SHA-256 verification) or MCP resource")]
    Read {
        #[arg(help = "Server name")]
        server: String,
        #[arg(help = "Resource or skill:// URI")]
        uri: String,
    },
    #[command(about = "Invoke an MCP tool (<server> <tool> [json] or <server.tool> [json])")]
    Call {
        #[arg(help = "Server name or server.tool")]
        server: String,
        #[arg(help = "Tool name (or JSON object when using server.tool)")]
        tool: Option<String>,
        #[arg(help = "JSON object of tool arguments")]
        json: Option<String>,
    },
    #[command(
        about = "Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools"
    )]
    Exec {
        #[arg(help = "JavaScript async body to execute")]
        code: Option<String>,
        #[arg(long, help = "Read JavaScript source from a file path")]
        file: Option<String>,
        #[arg(long, help = "JSON value bound to the global `input` variable")]
        input: Option<String>,
        #[arg(
            long = "server",
            help = "Restrict mounted MCP servers (repeat for multiple servers)"
        )]
        servers: Vec<String>,
        #[arg(
            long,
            value_parser = crate::endpoint::integer,
            allow_negative_numbers = true,
            value_name = "integer",
            help = "Execution timeout in milliseconds (default 30000)"
        )]
        timeout: Option<i64>,
    },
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

pub fn run(command: &McpCommand) -> ExitCode {
    match command {
        McpCommand::Ls {
            server,
            tool,
            events,
            skills,
            types,
        } => ls::run_ls(server.as_deref(), tool.as_deref(), *events, *skills, *types),
        McpCommand::Add(opts) => ops::run_add(opts),
        McpCommand::Remove { server } => {
            let route = format!("/api/mcp/{}", encode_uri_component(server));
            execute_mutating_void(Method::DELETE, &route, || {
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
    }
}

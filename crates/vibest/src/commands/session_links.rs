use std::process::ExitCode;

use serde_json::{Map, Value};
use vibest_api::Method;

use crate::commands::strip_null_fields;
use crate::rpc::{execute_json, write_json_line, write_stderr_line};

const SESSION_REF_OPTIONAL_FIELDS: [&str; 1] = ["machine"];

#[derive(Debug, Clone, PartialEq, Eq, clap::Subcommand)]
pub enum SessionCommand {
    #[command(
        about = "Add messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain"
    )]
    Link(SessionLinkCommand),
    #[command(
        about = "Remove messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain"
    )]
    Unlink(SessionLinkCommand),
}

#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct SessionLinkCommand {
    #[arg(
        required = true,
        help = "Session ids (ses_…), or unique prefixes of them"
    )]
    pub ids: Vec<String>,
    #[arg(long, help = "Target a session on another machine (vibest machine ls)")]
    pub machine: Option<String>,
    #[arg(
        long,
        help = "Link or unlink directed edges from the positional sessions to each --to session"
    )]
    pub to: Vec<String>,
    #[arg(
        long,
        requires = "to",
        help = "With --to: target --to sessions on another machine"
    )]
    pub to_machine: Option<String>,
    #[arg(
        long,
        conflicts_with = "to",
        help = "Link or unlink directed edges in sequence: id1 -> id2 -> id3"
    )]
    pub chain: bool,
}

fn session_ref_value(id: &str, machine: Option<&str>) -> Option<Value> {
    if id.is_empty() || matches!(machine, Some("")) {
        return None;
    }
    let mut obj = Map::with_capacity(2);
    obj.insert("id".to_string(), Value::String(id.to_string()));
    if let Some(name) = machine {
        obj.insert("machine".to_string(), Value::String(name.to_string()));
    }
    Some(Value::Object(obj))
}

fn build_spec(command: &SessionLinkCommand) -> Option<Value> {
    let ids: Vec<Value> = command
        .ids
        .iter()
        .map(|id| session_ref_value(id, command.machine.as_deref()))
        .collect::<Option<_>>()?;

    let mut spec = Map::with_capacity(3);
    if command.chain {
        spec.insert("_tag".to_string(), Value::String("Chain".to_string()));
        spec.insert("ids".to_string(), Value::Array(ids));
    } else if !command.to.is_empty() {
        let to: Vec<Value> = command
            .to
            .iter()
            .map(|id| session_ref_value(id, command.to_machine.as_deref()))
            .collect::<Option<_>>()?;
        spec.insert("_tag".to_string(), Value::String("Directed".to_string()));
        spec.insert("from".to_string(), Value::Array(ids));
        spec.insert("to".to_string(), Value::Array(to));
    } else {
        spec.insert("_tag".to_string(), Value::String("Mutual".to_string()));
        spec.insert("ids".to_string(), Value::Array(ids));
    }
    let mut payload = Map::with_capacity(1);
    payload.insert("spec".to_string(), Value::Object(spec));
    Some(Value::Object(payload))
}

fn transform_edges_response(mut value: Value) -> Option<Value> {
    let Value::Object(ref mut obj) = value else {
        return None;
    };
    let edges = obj.get_mut("edges")?.as_array_mut()?;
    for edge in edges {
        let edge_obj = edge.as_object_mut()?;
        let from = edge_obj.get_mut("from")?.as_object_mut()?;
        strip_null_fields(from, &SESSION_REF_OPTIONAL_FIELDS);
        let to = edge_obj.get_mut("to")?.as_object_mut()?;
        strip_null_fields(to, &SESSION_REF_OPTIONAL_FIELDS);
    }
    Some(value)
}

pub fn run(command: &SessionCommand) -> ExitCode {
    let (route, links) = match command {
        SessionCommand::Link(links) => ("/api/session/link", links),
        SessionCommand::Unlink(links) => ("/api/session/unlink", links),
    };
    let Some(payload) = build_spec(links) else {
        write_stderr_line("EmptyInput: session id and machine must not be empty");
        return ExitCode::FAILURE;
    };
    execute_json(Method::POST, route, Some(&payload), |value| {
        write_json_line(&transform_edges_response(value)?)
    })
}

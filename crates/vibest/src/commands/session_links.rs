use std::process::ExitCode;

use serde_json::{Value, json};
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
    #[arg(
        long,
        help = "Link or unlink directed edges from the positional sessions to each --to session"
    )]
    pub to: Vec<String>,
    #[arg(
        long,
        help = "Link or unlink directed edges in sequence: id1 -> id2 -> id3"
    )]
    pub chain: bool,
}

fn session_refs(ids: &[String]) -> Option<Value> {
    if ids.iter().any(String::is_empty) {
        return None;
    }
    Some(ids.iter().map(|id| json!({ "id": id })).collect())
}

fn build_spec(command: &SessionLinkCommand) -> Option<Value> {
    let ids = session_refs(&command.ids)?;
    let spec = if command.chain {
        json!({ "_tag": "Chain", "ids": ids })
    } else if command.to.is_empty() {
        json!({ "_tag": "Mutual", "ids": ids })
    } else {
        json!({ "_tag": "Directed", "from": ids, "to": session_refs(&command.to)? })
    };
    Some(json!({ "spec": spec }))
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
    if links.chain && !links.to.is_empty() {
        write_stderr_line("EmptyInput: give --chain or --to, not both");
        return ExitCode::FAILURE;
    }
    let Some(payload) = build_spec(links) else {
        write_stderr_line("EmptyInput: session id must not be empty");
        return ExitCode::FAILURE;
    };
    execute_json(Method::POST, route, Some(&payload), |value| {
        write_json_line(&transform_edges_response(value)?)
    })
}

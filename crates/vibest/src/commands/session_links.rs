use std::process::ExitCode;

use serde_json::{Map, Value};
use vibest_sock::Method;

use crate::commands::strip_null_fields;
use crate::parse::{Values, parse_bool};
use crate::rpc::{DispatchOutcome, execute_mutating_json_line, write_stderr_line};

const SESSION_REF_OPTIONAL_FIELDS: [&str; 1] = ["machine"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionLinkKind {
    Link,
    Unlink,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionLinkCommand {
    pub kind: SessionLinkKind,
    pub ids: Vec<String>,
    pub machine: Option<String>,
    pub to: Vec<String>,
    pub to_machine: Option<String>,
    pub chain: bool,
}

fn extract_positional_ids(args: &[&str]) -> Vec<String> {
    let mut ids = Vec::new();
    let mut index = 2;
    while index < args.len() {
        let token = args[index];
        index += 1;
        if token == "--" {
            ids.extend(args[index..].iter().map(|item| (*item).to_string()));
            break;
        }
        match token {
            "--machine" | "--to" | "--to-machine" => {
                index += 1;
            }
            "--chain" => {
                if args
                    .get(index)
                    .is_some_and(|next| parse_bool(next).is_some())
                {
                    index += 1;
                }
            }
            "--no-chain" => {}
            other
                if other.starts_with("--machine=")
                    || other.starts_with("--to=")
                    || other.starts_with("--to-machine=")
                    || other.starts_with("--chain=") => {}
            value => ids.push(value.to_string()),
        }
    }
    ids
}

pub fn from_values(subcommand: &str, values: &Values, args: &[&str]) -> Option<SessionLinkCommand> {
    let kind = match subcommand {
        "link" => SessionLinkKind::Link,
        "unlink" => SessionLinkKind::Unlink,
        _ => return None,
    };
    if args.len() < 3 || args[0] != "session" || args[1] != subcommand {
        return None;
    }
    let ids = extract_positional_ids(args);
    if ids.is_empty() {
        return None;
    }
    Some(SessionLinkCommand {
        kind,
        ids,
        machine: values.flag_string("machine"),
        to: values.flag_list("to"),
        to_machine: values.flag_string("to-machine"),
        chain: values.flag_bool("chain"),
    })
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

pub fn run(command: &SessionLinkCommand) -> DispatchOutcome {
    if command.chain && !command.to.is_empty() {
        write_stderr_line("EmptyInput: give --chain or --to, not both");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if command.to_machine.is_some() && command.to.is_empty() {
        write_stderr_line("EmptyInput: --to-machine needs --to");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    let Some(payload) = build_spec(command) else {
        write_stderr_line("EmptyInput: session id and machine must not be empty");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    let route = match command.kind {
        SessionLinkKind::Link => "/api/session/link",
        SessionLinkKind::Unlink => "/api/session/unlink",
    };
    execute_mutating_json_line(Method::Post, route, &payload, transform_edges_response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<SessionLinkCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("session");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::SessionLink(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_session_link_and_unlink_variants() {
        assert_eq!(
            parse(&["link", "ses_1", "ses_2"]),
            Some(SessionLinkCommand {
                kind: SessionLinkKind::Link,
                ids: vec!["ses_1".to_string(), "ses_2".to_string()],
                machine: None,
                to: Vec::new(),
                to_machine: None,
                chain: false,
            })
        );
        assert_eq!(
            parse(&[
                "unlink",
                "--machine",
                "mini",
                "--to",
                "ses_3",
                "--to=ses_4",
                "--to-machine=box",
                "--chain=false",
                "--",
                "-ses_1",
                "ses_2",
            ]),
            Some(SessionLinkCommand {
                kind: SessionLinkKind::Unlink,
                ids: vec!["-ses_1".to_string(), "ses_2".to_string()],
                machine: Some("mini".to_string()),
                to: vec!["ses_3".to_string(), "ses_4".to_string()],
                to_machine: Some("box".to_string()),
                chain: false,
            })
        );
        assert_eq!(
            parse(&["link", "--chain", "true", "ses_1", "ses_2"]),
            Some(SessionLinkCommand {
                kind: SessionLinkKind::Link,
                ids: vec!["ses_1".to_string(), "ses_2".to_string()],
                machine: None,
                to: Vec::new(),
                to_machine: None,
                chain: true,
            })
        );
        assert_eq!(
            parse(&["link", "--chain", "--", "true", "ses_2"]),
            Some(SessionLinkCommand {
                kind: SessionLinkKind::Link,
                ids: vec!["true".to_string(), "ses_2".to_string()],
                machine: None,
                to: Vec::new(),
                to_machine: None,
                chain: true,
            })
        );
        assert_eq!(parse(&["link"]), None);
        assert_eq!(parse(&["unlink"]), None);
        assert_eq!(parse(&["link", "ses_1", "--unknown"]), None);
    }

    #[test]
    fn build_spec_and_transform_edges_match_typescript() {
        let mutual = build_spec(&SessionLinkCommand {
            kind: SessionLinkKind::Link,
            ids: vec!["ses_1".to_string(), "ses_2".to_string()],
            machine: None,
            to: Vec::new(),
            to_machine: None,
            chain: false,
        })
        .expect("mutual");
        assert_eq!(
            serde_json::to_string(&mutual).expect("json"),
            r#"{"spec":{"_tag":"Mutual","ids":[{"id":"ses_1"},{"id":"ses_2"}]}}"#
        );

        let chain = build_spec(&SessionLinkCommand {
            kind: SessionLinkKind::Link,
            ids: vec!["ses_1".to_string(), "ses_2".to_string()],
            machine: Some("mini".to_string()),
            to: Vec::new(),
            to_machine: None,
            chain: true,
        })
        .expect("chain");
        assert_eq!(
            serde_json::to_string(&chain).expect("json"),
            r#"{"spec":{"_tag":"Chain","ids":[{"id":"ses_1","machine":"mini"},{"id":"ses_2","machine":"mini"}]}}"#
        );

        let directed = build_spec(&SessionLinkCommand {
            kind: SessionLinkKind::Unlink,
            ids: vec!["ses_1".to_string()],
            machine: Some("mini".to_string()),
            to: vec!["ses_2".to_string()],
            to_machine: Some("box".to_string()),
            chain: false,
        })
        .expect("directed");
        assert_eq!(
            serde_json::to_string(&directed).expect("json"),
            r#"{"spec":{"_tag":"Directed","from":[{"id":"ses_1","machine":"mini"}],"to":[{"id":"ses_2","machine":"box"}]}}"#
        );

        let raw: Value = serde_json::from_str(
            r#"{"edges":[{"from":{"id":"ses_1","machine":null},"to":{"id":"ses_2","machine":"mini"}}]}"#,
        )
        .expect("parse");
        let transformed = transform_edges_response(raw).expect("transform");
        assert_eq!(
            serde_json::to_string(&transformed).expect("json"),
            r#"{"edges":[{"from":{"id":"ses_1"},"to":{"id":"ses_2","machine":"mini"}}]}"#
        );
    }
}

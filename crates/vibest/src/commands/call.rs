use std::process::ExitCode;

use serde_json::{Map, Value, json};
use vibest_sock::encode_uri_component;

use crate::commands::{Command, build_query, execute_mutating_void, read_text_input};
use crate::parse::Values;
use crate::rpc::{execute_json, expect_array, expect_object, write_json_line};
use crate::spec::{Call, Out, To};

fn text(values: &Values, name: &str) -> Option<String> {
    values.flag_string(name).or_else(|| values.arg_string(name))
}

pub fn from_values(call: &'static Call, values: &Values) -> Option<Command> {
    let empty_id = call
        .wires
        .iter()
        .any(|wire| wire.to == To::Id && text(values, wire.param).is_none_or(|id| id.is_empty()));
    (!empty_id).then(|| Command::Call(call, values.clone()))
}

pub fn run(call: &Call, values: &Values) -> ExitCode {
    let mut route = call.route.to_string();
    let mut query: Vec<(&str, Option<String>)> = Vec::new();
    let mut body = Map::new();
    let mut id = String::new();
    for wire in call.wires {
        match wire.to {
            To::Path | To::Id => {
                id = text(values, wire.param).unwrap_or_default();
                route = route.replace(&format!("{{{}}}", wire.key), &encode_uri_component(&id));
            }
            To::Query => query.push((wire.key, text(values, wire.param))),
            To::QueryBool => query.push((wire.key, Some(values.flag_bool(wire.param).to_string()))),
            To::Body => {
                if let Some(value) = text(values, wire.param) {
                    body.insert(wire.key.to_string(), Value::String(value));
                }
            }
            To::BodyList => {
                let items = values.flag_list(wire.param).into_iter().map(Value::String);
                body.insert(wire.key.to_string(), Value::Array(items.collect()));
            }
            To::BodyTrue => {
                if values.flag_bool(wire.param) {
                    body.insert(wire.key.to_string(), Value::Bool(true));
                }
            }
            To::BodyStdin => {
                match read_text_input(&text(values, wire.param).unwrap_or_default(), wire.param) {
                    Ok(input) => {
                        body.insert(wire.key.to_string(), Value::String(input));
                    }
                    Err(code) => return code,
                }
            }
        }
    }
    let pairs: Vec<(&str, Option<&str>)> = query
        .iter()
        .map(|(key, value)| (*key, value.as_deref()))
        .collect();
    let route = build_query(&route, &pairs);
    let has_body = call.wires.iter().any(|wire| {
        matches!(
            wire.to,
            To::Body | To::BodyList | To::BodyTrue | To::BodyStdin
        )
    });
    let body = has_body.then_some(Value::Object(body));
    let expect = match call.out {
        Out::Object => expect_object,
        Out::Array => expect_array,
        Out::Removed => {
            return execute_mutating_void(call.method, &route, || {
                write_json_line(&json!({ "removed": id }))
            });
        }
    };
    execute_json(call.method, &route, body.as_ref(), |value| {
        write_json_line(&expect(value)?)
    })
}

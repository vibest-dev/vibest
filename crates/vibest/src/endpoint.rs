use std::process::ExitCode;

use clap::builder::{NonEmptyStringValueParser, PossibleValuesParser};
use clap::{Arg, ArgAction, ArgMatches, value_parser};
use serde_json::{Map, Value};
use vibest_api::{Client, Method, encode_uri_component};

use crate::caller::CallerContext;
use crate::commands::read_text_input;
use crate::rpc::{
    RequestedFailure, block_on, connect_api_async, dispatch_api_error, dispatch_connect_error,
    with_requested_async, write_json_line,
};
use crate::{write_stderr_line, write_stdout_line};

pub struct Endpoint {
    pub command: &'static [&'static str],
    pub method: &'static str,
    pub path: &'static str,
    pub summary: &'static str,
    pub about: &'static str,
    pub output: Output,
    pub has_body: bool,
    pub request_id: bool,
    pub params: &'static [Param],
}

pub struct Param {
    pub field: &'static str,
    pub name: &'static str,
    pub short: Option<char>,
    pub help: &'static str,
    pub place: Place,
    pub kind: Kind,
    pub list: bool,
    pub required: bool,
    pub positional: bool,
    pub stdin: bool,
    pub choices: &'static [&'static str],
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Place {
    Path,
    Query,
    Body,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Text,
    Int,
    Bool,
    Json,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Output {
    Json,
    Titled,
    Terminal,
}

include!(concat!(env!("OUT_DIR"), "/endpoints.rs"));

pub fn find(path: &[&str]) -> Option<&'static Endpoint> {
    ENDPOINTS.iter().find(|endpoint| endpoint.command == path)
}

pub fn command(endpoint: &Endpoint) -> clap::Command {
    let name = endpoint.command.last().copied().unwrap_or_default();
    endpoint.params.iter().fold(
        clap::Command::new(name)
            .about(endpoint.summary)
            .long_about(endpoint.about),
        |command, param| command.arg(arg(param)),
    )
}

fn arg(param: &Param) -> Arg {
    let mut arg = Arg::new(param.field)
        .help(param.help)
        .required(param.required);
    arg = if param.positional {
        arg.value_name(param.name)
    } else {
        let flag = arg.long(param.name);
        match param.short {
            Some(short) => flag.short(short),
            None => flag,
        }
    };
    arg = match (param.kind, param.list) {
        (Kind::Bool, _) => arg.action(ArgAction::SetTrue),
        (_, true) if param.positional => arg.action(ArgAction::Append).num_args(1..),
        (_, true) => arg.action(ArgAction::Append),
        _ => arg.action(ArgAction::Set),
    };
    if param.kind == Kind::Int {
        arg.value_parser(value_parser!(i64))
    } else if !param.choices.is_empty() {
        arg.value_parser(PossibleValuesParser::new(param.choices))
    } else if param.place == Place::Path {
        arg.value_parser(NonEmptyStringValueParser::new())
    } else {
        arg
    }
}

fn text_value(param: &Param, raw: &str) -> Result<Value, ExitCode> {
    match param.kind {
        Kind::Json => serde_json::from_str(raw).map_err(|error| {
            write_stderr_line(&format!(
                "InvalidInput: --{} is not JSON: {error}",
                param.name
            ));
            ExitCode::FAILURE
        }),
        _ if param.stdin => read_text_input(raw, param.name).map(Value::String),
        _ => Ok(Value::String(raw.to_string())),
    }
}

fn value_of(param: &Param, matches: &ArgMatches) -> Result<Option<Value>, ExitCode> {
    match param.kind {
        Kind::Bool => Ok(matches.get_flag(param.field).then_some(Value::Bool(true))),
        Kind::Int => Ok(matches.get_one::<i64>(param.field).map(|n| Value::from(*n))),
        _ if param.list => {
            let Some(items) = matches.get_many::<String>(param.field) else {
                return Ok(None);
            };
            items
                .map(|item| text_value(param, item))
                .collect::<Result<Vec<_>, _>>()
                .map(|items| Some(Value::Array(items)))
        }
        _ => matches
            .get_one::<String>(param.field)
            .map(|raw| text_value(param, raw))
            .transpose(),
    }
}

fn query_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

struct Request {
    method: Method,
    path: String,
    query: Vec<(String, String)>,
    body: Option<Map<String, Value>>,
}

fn build(endpoint: &Endpoint, matches: &ArgMatches) -> Result<Request, ExitCode> {
    let mut request = Request {
        method: Method::from_bytes(endpoint.method.as_bytes()).unwrap_or(Method::GET),
        path: endpoint.path.to_string(),
        query: Vec::new(),
        body: endpoint.has_body.then(Map::new),
    };
    for param in endpoint.params {
        let Some(value) = value_of(param, matches)? else {
            continue;
        };
        match param.place {
            Place::Path => {
                request.path = request.path.replace(
                    &format!("{{{}}}", param.field),
                    &encode_uri_component(&query_text(&value)),
                );
            }
            Place::Query => match &value {
                Value::Array(items) => request.query.extend(
                    items
                        .iter()
                        .map(|item| (param.field.to_string(), query_text(item))),
                ),
                single => request
                    .query
                    .push((param.field.to_string(), query_text(single))),
            },
            Place::Body => {
                if let Some(body) = request.body.as_mut() {
                    body.insert(param.field.to_string(), value);
                }
            }
        }
    }
    Ok(request)
}

async fn send(
    client: &Client,
    request: &Request,
    request_id: Option<String>,
) -> Result<Option<Value>, vibest_api::ApiError> {
    let body = request.body.clone().map(|mut body| {
        if let Some(id) = request_id {
            body.insert("request".to_string(), Value::String(id));
        }
        Value::Object(body)
    });
    client
        .call(
            request.method.clone(),
            &request.path,
            &request.query,
            body.as_ref(),
        )
        .await
}

fn print(output: Output, value: Option<Value>) -> ExitCode {
    let Some(value) = value else {
        return ExitCode::SUCCESS;
    };
    let shaped = match output {
        Output::Json => Some(value),
        Output::Titled => title_sessions(value),
        Output::Terminal => return print_terminal(&value),
    };
    match shaped.and_then(|value| write_json_line(&value)) {
        Some(()) => ExitCode::SUCCESS,
        None => {
            write_stderr_line("InvalidResponse: unexpected response payload");
            ExitCode::FAILURE
        }
    }
}

fn titled(value: Value) -> Value {
    let Value::Object(fields) = value else {
        return value;
    };
    Value::Object(
        fields
            .into_iter()
            .map(|(key, field)| match key.as_str() {
                "name" => ("title".to_string(), field),
                _ => (key, field),
            })
            .collect(),
    )
}

fn title_sessions(mut value: Value) -> Option<Value> {
    let Some(sessions) = value.get_mut("sessions").and_then(Value::as_array_mut) else {
        return Some(titled(value));
    };
    let renamed = sessions.drain(..).map(titled).collect();
    *sessions = renamed;
    Some(value)
}

fn terminal_target(target: &Map<String, Value>) -> String {
    let parts: Vec<(&String, &str)> = target
        .iter()
        .filter_map(|(key, value)| Some((key, value.as_str()?)))
        .collect();
    match parts.as_slice() {
        [(_, only)] => (*only).to_string(),
        many => many
            .iter()
            .map(|(key, value)| format!("{key}={value}"))
            .collect::<Vec<_>>()
            .join(" "),
    }
}

fn print_terminal(value: &Value) -> ExitCode {
    let Some(text) = value["text"].as_str() else {
        write_stderr_line("InvalidResponse: unexpected response payload");
        return ExitCode::FAILURE;
    };
    let terminal = &value["terminal"];
    if terminal["machine"].is_null()
        && let Some(target) = terminal["target"].as_object()
        && !target.is_empty()
    {
        write_stderr_line(&format!("terminal here: {}", terminal_target(target)));
    }
    if let Some(view) = value["view"].as_str() {
        write_stderr_line(&format!("not shown here: {view}"));
    }
    write_stdout_line(text);
    ExitCode::SUCCESS
}

pub fn run(endpoint: &Endpoint, matches: &ArgMatches) -> ExitCode {
    let request = match build(endpoint, matches) {
        Ok(request) => request,
        Err(code) => return code,
    };
    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };
    let request = &request;
    let outcome = block_on(async {
        if endpoint.request_id {
            return with_requested_async(&caller, |client, _, request_id| async move {
                send(&client, request, request_id)
                    .await
                    .map_err(RequestedFailure::Api)
            })
            .await;
        }
        let (client, _) = connect_api_async(&caller)
            .await
            .map_err(dispatch_connect_error)?;
        send(&client, request, None)
            .await
            .map_err(dispatch_api_error)
    });
    match outcome {
        Ok(value) => print(endpoint.output, value),
        Err(code) => code,
    }
}

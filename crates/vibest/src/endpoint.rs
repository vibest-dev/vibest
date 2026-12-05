use std::process::ExitCode;

use clap::builder::{NonEmptyStringValueParser, PossibleValuesParser};
use clap::{Arg, ArgAction, ArgMatches};
use serde_json::{Map, Value};
use vibest_api::{Client, Method, encode_uri_component};
use vibest_api_types::SessionSendResponse;

use crate::caller::CallerContext;
use crate::commands::read_text_input;
use crate::rpc::{
    RequestedFailure, block_on, call_autostart, connect_api_async, dispatch_connect_error,
    raw_error_line, with_requested_async, write_json_line,
};
use crate::{write_stderr_line, write_stdout_line};

pub struct Endpoint {
    pub command: &'static [&'static str],
    pub method: &'static str,
    pub path: &'static str,
    pub brief: &'static str,
    pub about: &'static str,
    pub output: Output,
    pub has_body: bool,
    pub request_id: bool,
    pub preflight: bool,
    pub aliases: &'static [&'static str],
    pub body: &'static [&'static str],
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
    pub index: Option<usize>,
    pub stdin: bool,
    pub choices: &'static [&'static str],
    pub default: Option<&'static str>,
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
    Queued,
    Removed,
}

const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

fn digits(text: &str, allow_empty: bool) -> bool {
    (allow_empty || !text.is_empty()) && text.bytes().all(|byte| byte.is_ascii_digit())
}

pub fn decimal(text: &str, trailing_dot: bool) -> bool {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    let (mantissa, exponent) = match unsigned.split_once(['e', 'E']) {
        Some((mantissa, exponent)) => (mantissa, Some(exponent)),
        None => (unsigned, None),
    };
    let mantissa_ok = match mantissa.split_once('.') {
        Some((whole, fraction)) => {
            digits(whole, true)
                && digits(fraction, trailing_dot)
                && !(whole.is_empty() && fraction.is_empty())
        }
        None => digits(mantissa, false),
    };
    mantissa_ok
        && exponent.is_none_or(|exponent| {
            digits(exponent.strip_prefix(['+', '-']).unwrap_or(exponent), false)
        })
}

pub fn integer(text: &str) -> Result<i64, String> {
    if !decimal(text, false) {
        return Err("Expected a string representing a finite number".to_string());
    }
    let number: f64 = text
        .parse()
        .map_err(|_| "Expected a string representing a finite number".to_string())?;
    if number.is_finite() && number.fract() == 0.0 && number.abs() <= MAX_SAFE_INTEGER {
        Ok(number as i64)
    } else {
        Err("Expected an integer".to_string())
    }
}

include!(concat!(env!("OUT_DIR"), "/endpoints.rs"));

pub fn find(path: &[&str]) -> Option<&'static Endpoint> {
    ENDPOINTS.iter().find(|endpoint| endpoint.command == path)
}

pub fn command(endpoint: &Endpoint) -> clap::Command {
    let name = endpoint.command.last().copied().unwrap_or_default();
    endpoint.params.iter().fold(
        clap::Command::new(name)
            .about(endpoint.brief)
            .long_about(endpoint.about)
            .visible_aliases(endpoint.aliases),
        |command, param| command.arg(arg(param)),
    )
}

fn arg(param: &Param) -> Arg {
    let mut arg = Arg::new(param.field)
        .help(param.help)
        .required(param.required);
    arg = if let Some(index) = param.index {
        arg.value_name(param.name).index(index + 1)
    } else {
        let flag = arg.long(param.name);
        match param.short {
            Some(short) => flag.short(short),
            None => flag,
        }
    };
    arg = match (param.kind, param.list) {
        (Kind::Bool, _) => arg.action(ArgAction::SetTrue),
        (_, true) if param.index.is_some() => arg.action(ArgAction::Append).num_args(1..),
        (_, true) => arg.action(ArgAction::Append),
        _ => arg.action(ArgAction::Set),
    };
    if param.kind == Kind::Int {
        arg.value_parser(integer)
            .allow_negative_numbers(true)
            .value_name("integer")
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

fn fallback(json: &str) -> Value {
    serde_json::from_str(json).unwrap_or(Value::Null)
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
        let Some(value) = value_of(param, matches)?.or_else(|| param.default.map(fallback)) else {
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

fn ordered(order: &[&str], mut body: Map<String, Value>) -> Value {
    Value::Object(
        order
            .iter()
            .filter_map(|field| body.shift_remove_entry(*field))
            .collect(),
    )
}

async fn send(
    client: &Client,
    endpoint: &Endpoint,
    request: &Request,
    request_id: Option<String>,
) -> Result<Option<Value>, vibest_api::ApiError> {
    let body = request.body.clone().map(|mut body| {
        if let Some(id) = request_id {
            body.insert("request".to_string(), Value::String(id));
        }
        ordered(endpoint.body, body)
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

fn queued(path: &str, value: &Value) -> Result<Value, String> {
    let sent: SessionSendResponse = serde_json::from_str(&value.to_string())
        .map_err(|error| format!("failed to decode JSON response for {path}: {error}"))?;
    let mut out = Map::new();
    out.insert("id".to_string(), Value::String(sent.id));
    if let Some(machine) = sent.machine {
        out.insert("machine".to_string(), Value::String(machine));
    }
    out.insert("queued".to_string(), Value::Bool(true));
    Ok(Value::Object(out))
}

fn print(
    endpoint: &Endpoint,
    request: &Request,
    matches: &ArgMatches,
    value: Option<Value>,
) -> ExitCode {
    if endpoint.output == Output::Removed {
        let id = endpoint
            .params
            .iter()
            .find(|param| param.place == Place::Path)
            .and_then(|param| matches.get_one::<String>(param.field));
        let _ = write_json_line(&serde_json::json!({ "removed": id }));
        return ExitCode::SUCCESS;
    }
    let Some(value) = value else {
        return ExitCode::SUCCESS;
    };
    let shaped = match endpoint.output {
        Output::Json | Output::Removed => Some(value),
        Output::Titled => title_sessions(value),
        Output::Queued => match queued(&request.path, &value) {
            Ok(shaped) => Some(shaped),
            Err(line) => {
                write_stderr_line(&line);
                return ExitCode::FAILURE;
            }
        },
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

fn titled(value: Value) -> Option<Value> {
    let Value::Object(mut fields) = value else {
        return None;
    };
    let name = fields.shift_remove("name")?;
    let mut out = Map::with_capacity(fields.len() + 1);
    out.insert("title".to_string(), name);
    out.extend(fields);
    Some(Value::Object(out))
}

fn title_sessions(mut value: Value) -> Option<Value> {
    let Some(sessions) = value.get_mut("sessions").and_then(Value::as_array_mut) else {
        return titled(value);
    };
    let renamed = sessions.drain(..).map(titled).collect::<Option<Vec<_>>>()?;
    *sessions = renamed;
    Some(value)
}

fn terminal_target(target: &Map<String, Value>) -> String {
    let mut parts: Vec<(&String, &str)> = target
        .iter()
        .filter_map(|(key, value)| Some((key, value.as_str()?)))
        .collect();
    parts.sort();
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
                send(&client, endpoint, request, request_id)
                    .await
                    .map_err(RequestedFailure::Api)
            })
            .await;
        }
        if endpoint.preflight {
            let (client, _) = connect_api_async(&caller)
                .await
                .map_err(dispatch_connect_error)?;
            return send(&client, endpoint, request, None)
                .await
                .map_err(|error| {
                    write_stderr_line(&raw_error_line(error));
                    ExitCode::FAILURE
                });
        }
        call_autostart(
            &caller,
            request.method.clone(),
            &request.path,
            &request.query,
            request
                .body
                .clone()
                .map(|body| ordered(endpoint.body, body))
                .as_ref(),
        )
        .await
        .map_err(|line| {
            write_stderr_line(&line);
            ExitCode::FAILURE
        })
    });
    match outcome {
        Ok(value) => print(endpoint, request, matches, value),
        Err(code) => code,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn titled_moves_name_to_first_title_field_preserving_remaining_key_order() {
        let raw: Value = serde_json::from_str(
            r#"{"id":"ses_1","name":"Task title","agent":"general","nested":{"z":1,"a":2}}"#,
        )
        .expect("parse sample");
        let transformed = titled(raw).expect("titled");
        assert_eq!(
            serde_json::to_string(&transformed).expect("serialize"),
            r#"{"title":"Task title","id":"ses_1","agent":"general","nested":{"z":1,"a":2}}"#
        );
        assert!(titled(json!({"id": "ses_1"})).is_none());
        assert!(titled(json!(["not-an-object"])).is_none());
    }

    #[test]
    fn parses_safe_integers_like_javascript_numbers() {
        assert_eq!(integer("0"), Ok(0));
        assert_eq!(integer("-5"), Ok(-5));
        assert_eq!(integer("+42"), Ok(42));
        assert_eq!(integer("10.0"), Ok(10));
        assert_eq!(integer("1e3"), Ok(1000));
        assert_eq!(integer("9007199254740991"), Ok(9_007_199_254_740_991));
        assert_eq!(integer("-9007199254740991"), Ok(-9_007_199_254_740_991));
        let not_integer = Err("Expected an integer".to_string());
        assert_eq!(integer("9007199254740992"), not_integer);
        assert_eq!(integer("-9007199254740992"), not_integer);
        assert_eq!(integer("1.5"), not_integer);
        assert_eq!(integer("1e309"), not_integer);
        let not_number = Err("Expected a string representing a finite number".to_string());
        for text in ["1.", "abc", "", "0x10"] {
            assert_eq!(integer(text), not_number, "{text}");
        }
    }
}

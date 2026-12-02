use std::process::ExitCode;

use serde_json::Value;
use vibest_sock::encode_uri_component;

use crate::caller::{format_json_line, titled};
use crate::commands::{ReadCommand, parse_option_value};
use crate::rpc::{DispatchOutcome, execute_get_json, write_stdout_bytes};

pub fn parse(args: &[&str]) -> Option<ReadCommand> {
    let mut id: Option<String> = None;
    let mut machine: Option<String> = None;
    let mut after_double_dash = false;
    let mut index = 0;

    while index < args.len() {
        let arg = args[index];
        if !after_double_dash {
            if arg == "--" {
                after_double_dash = true;
                index += 1;
                continue;
            }
            if let Some(parsed) = parse_option_value(args, &mut index, "--machine", None) {
                if machine.is_some() {
                    return None;
                }
                machine = Some(parsed?.to_string());
                continue;
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if id.is_some() {
            return None;
        }
        id = Some(arg.to_string());
        index += 1;
    }

    Some(ReadCommand::Result { id: id?, machine })
}

pub fn build_route(id: &str, machine: Option<&str>) -> String {
    let encoded_id = encode_uri_component(id);
    match machine {
        Some(name) => format!(
            "/api/session/{encoded_id}?machine={}",
            encode_uri_component(name)
        ),
        None => format!("/api/session/{encoded_id}"),
    }
}

pub fn format_response(value: Value) -> Option<String> {
    let transformed = titled(value)?;
    format_json_line(&transformed)
}

pub fn run(id: &str, machine: Option<&str>) -> DispatchOutcome {
    let route = build_route(id, machine);
    execute_get_json(&route, |value| {
        let output = format_response(value)?;
        write_stdout_bytes(output.as_bytes());
        Some(DispatchOutcome::Exit(ExitCode::SUCCESS))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_result_handles_positional_machine_and_double_dash() {
        assert_eq!(
            parse(&["ses_123"]),
            Some(ReadCommand::Result {
                id: "ses_123".to_string(),
                machine: None,
            })
        );
        assert_eq!(
            parse(&["--machine", "mini", "ses_123"]),
            Some(ReadCommand::Result {
                id: "ses_123".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["ses_123", "--machine=mini"]),
            Some(ReadCommand::Result {
                id: "ses_123".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["--", "-weird"]),
            Some(ReadCommand::Result {
                id: "-weird".to_string(),
                machine: None,
            })
        );
        assert_eq!(parse(&[]), None);
        assert_eq!(parse(&["-m", "mini", "ses_123"]), None);
        assert_eq!(parse(&["ses_1", "ses_2"]), None);
        assert_eq!(parse(&["--machine=", "ses_1"]), None);
        assert_eq!(parse(&["--machine", "a", "--machine", "b", "ses_1"]), None);
    }

    #[test]
    fn build_route_encodes_id_and_machine() {
        assert_eq!(build_route("ses_1", None), "/api/session/ses_1");
        assert_eq!(
            build_route("ses/1", Some("my box")),
            "/api/session/ses%2F1?machine=my%20box"
        );
    }
}

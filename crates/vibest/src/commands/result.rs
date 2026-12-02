use vibest_sock::encode_uri_component;

use crate::caller::titled;
use crate::commands::{Command, SessionArgSpec, parse_session_args};
use crate::rpc::{DispatchOutcome, execute_get_json_line};

pub fn parse(args: &[&str]) -> Option<Command> {
    let parsed = parse_session_args(args, SessionArgSpec::default())?;
    Some(Command::Result {
        id: parsed.id,
        machine: parsed.machine,
    })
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

pub fn run(id: &str, machine: Option<&str>) -> DispatchOutcome {
    let route = build_route(id, machine);
    execute_get_json_line(&route, titled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_result_handles_positional_machine_and_double_dash() {
        assert_eq!(
            parse(&["ses_123"]),
            Some(Command::Result {
                id: "ses_123".to_string(),
                machine: None,
            })
        );
        assert_eq!(
            parse(&["--machine", "mini", "ses_123"]),
            Some(Command::Result {
                id: "ses_123".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["ses_123", "--machine=mini"]),
            Some(Command::Result {
                id: "ses_123".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["--", "-weird"]),
            Some(Command::Result {
                id: "-weird".to_string(),
                machine: None,
            })
        );
        assert_eq!(parse(&[]), None);
        assert_eq!(parse(&["-m", "mini", "ses_123"]), None);
        assert_eq!(parse(&["ses_1", "ses_2"]), None);
        assert_eq!(parse(&["ses_1", "--machine"]), None);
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

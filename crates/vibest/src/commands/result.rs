use vibest_sock::encode_uri_component;

use crate::caller::titled;
use crate::commands::{Command, build_query, non_empty_machine, non_empty_session_id};
use crate::parse::Values;
use crate::rpc::{DispatchOutcome, execute_get_json_line};

pub fn from_values(values: &Values) -> Option<Command> {
    Some(Command::Result {
        id: non_empty_session_id(values)?,
        machine: non_empty_machine(values)?,
    })
}

fn build_route(id: &str, machine: Option<&str>) -> String {
    build_query(
        &format!("/api/session/{}", encode_uri_component(id)),
        &[("machine", machine)],
    )
}

pub fn run(id: &str, machine: Option<&str>) -> DispatchOutcome {
    let route = build_route(id, machine);
    execute_get_json_line(&route, titled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::parse;

    #[test]
    fn parse_result_handles_positional_machine_and_double_dash() {
        assert_eq!(
            parse(&["result", "ses_123"]),
            Some(Command::Result {
                id: "ses_123".to_string(),
                machine: None,
            })
        );
        assert_eq!(
            parse(&["result", "--machine", "mini", "ses_123"]),
            Some(Command::Result {
                id: "ses_123".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["result", "ses_123", "--machine=mini"]),
            Some(Command::Result {
                id: "ses_123".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["result", "--", "-weird"]),
            Some(Command::Result {
                id: "-weird".to_string(),
                machine: None,
            })
        );
        assert_eq!(parse(&["result"]), None);
        assert_eq!(parse(&["result", "-m", "mini", "ses_123"]), None);
        assert_eq!(parse(&["result", "ses_1", "ses_2"]), None);
        assert_eq!(parse(&["result", "ses_1", "--machine"]), None);
        assert_eq!(parse(&["result", "--machine=", "ses_1"]), None);
        assert_eq!(
            parse(&["result", "--machine", "a", "--machine", "b", "ses_1"]),
            None
        );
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

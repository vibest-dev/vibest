use std::process::ExitCode;
use vibest_sock::encode_uri_component;

use crate::caller::titled;
use crate::commands::{Command, non_empty_id};
use crate::parse::Values;
use crate::rpc::execute_get_json_line;

pub fn from_values(values: &Values) -> Option<Command> {
    Some(Command::Result {
        id: non_empty_id(values)?,
    })
}

fn build_route(id: &str) -> String {
    format!("/api/session/{}", encode_uri_component(id))
}

pub fn run(id: &str) -> ExitCode {
    let route = build_route(id);
    execute_get_json_line(&route, titled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::parse;

    #[test]
    fn parse_result_handles_positional_and_double_dash() {
        assert_eq!(
            parse(&["result", "ses_123"]),
            Some(Command::Result {
                id: "ses_123".to_string(),
            })
        );
        assert_eq!(
            parse(&["result", "--", "-weird"]),
            Some(Command::Result {
                id: "-weird".to_string(),
            })
        );
        assert_eq!(parse(&["result"]), None);
        assert_eq!(parse(&["result", "--machine", "mini", "ses_123"]), None);
        assert_eq!(parse(&["result", "ses_1", "ses_2"]), None);
    }

    #[test]
    fn build_route_encodes_id() {
        assert_eq!(build_route("ses_1"), "/api/session/ses_1");
        assert_eq!(build_route("ses/1"), "/api/session/ses%2F1");
    }
}

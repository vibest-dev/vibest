use serde_json::Value;
use std::process::ExitCode;

use crate::caller::titled;
use crate::rpc::execute_get_json_line;

pub fn transform_response(mut value: Value) -> Option<Value> {
    let Value::Object(ref mut map) = value else {
        return None;
    };
    let sessions = map.get_mut("sessions")?.as_array_mut()?;
    let transformed: Option<Vec<Value>> = sessions.drain(..).map(titled).collect();
    *sessions = transformed?;
    Some(value)
}

pub fn run(all: bool) -> ExitCode {
    let route = if all {
        "/api/session?stopped=true"
    } else {
        "/api/session?stopped=false"
    };
    execute_get_json_line(route, transform_response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{Command, parse};

    #[test]
    fn parse_ls_supports_boolean_forms_and_rejects_invalid_args() {
        assert_eq!(parse(&["ls"]), Some(Command::Ls { all: false }));
        assert_eq!(parse(&["ls", "-a"]), Some(Command::Ls { all: true }));
        assert_eq!(parse(&["ls", "--all"]), Some(Command::Ls { all: true }));
        assert_eq!(
            parse(&["ls", "--all=true"]),
            Some(Command::Ls { all: true })
        );
        assert_eq!(
            parse(&["ls", "--all=false"]),
            Some(Command::Ls { all: false })
        );
        assert_eq!(parse(&["ls", "--no-all"]), Some(Command::Ls { all: false }));
        assert_eq!(parse(&["ls", "-a", "--all"]), None);
        assert_eq!(parse(&["ls", "--all=True"]), None);
        assert_eq!(parse(&["ls", "extra"]), None);
        assert_eq!(parse(&["ls", "--unknown"]), None);
    }

    #[test]
    fn transform_response_updates_sessions_in_place_preserving_key_order() {
        let raw: Value = serde_json::from_str(
            r#"{"sessions":[{"id":"ses_1","name":"One","agent":"general"}],"machines":[{"name":"mini","state":"connected"}]}"#,
        )
        .expect("parse");
        let transformed = transform_response(raw).expect("transform");
        assert_eq!(
            serde_json::to_string(&transformed).expect("serialize"),
            r#"{"sessions":[{"title":"One","id":"ses_1","agent":"general"}],"machines":[{"name":"mini","state":"connected"}]}"#
        );
    }
}

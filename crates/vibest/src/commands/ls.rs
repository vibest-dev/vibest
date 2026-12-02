use serde_json::Value;

use crate::caller::titled;
use crate::commands::ReadCommand;
use crate::rpc::{DispatchOutcome, execute_get_json_line};

pub fn parse(args: &[&str]) -> Option<ReadCommand> {
    match args {
        [] => Some(ReadCommand::Ls { all: false }),
        ["-a"] | ["--all"] => Some(ReadCommand::Ls { all: true }),
        _ => None,
    }
}

pub fn transform_response(mut value: Value) -> Option<Value> {
    let Value::Object(ref mut map) = value else {
        return None;
    };
    let sessions = map.get_mut("sessions")?.as_array_mut()?;
    let transformed: Option<Vec<Value>> = sessions.drain(..).map(titled).collect();
    *sessions = transformed?;
    Some(value)
}

pub fn run(all: bool) -> DispatchOutcome {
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

    #[test]
    fn parse_ls_accepts_default_and_all_flags_only() {
        assert_eq!(parse(&[]), Some(ReadCommand::Ls { all: false }));
        assert_eq!(parse(&["-a"]), Some(ReadCommand::Ls { all: true }));
        assert_eq!(parse(&["--all"]), Some(ReadCommand::Ls { all: true }));
        assert_eq!(parse(&["-a", "--all"]), None);
        assert_eq!(parse(&["--all=true"]), None);
        assert_eq!(parse(&["extra"]), None);
        assert_eq!(parse(&["--unknown"]), None);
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

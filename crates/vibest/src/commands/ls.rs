use std::process::ExitCode;

use serde_json::Value;

use crate::caller::{format_json_line, titled};
use crate::commands::ReadCommand;
use crate::rpc::{DispatchOutcome, execute_get_json, write_stdout_bytes};

pub fn parse(args: &[&str]) -> Option<ReadCommand> {
    match args {
        [] => Some(ReadCommand::Ls { all: false }),
        ["-a"] | ["--all"] => Some(ReadCommand::Ls { all: true }),
        _ => None,
    }
}

pub fn format_response(mut value: Value) -> Option<String> {
    let Value::Object(ref mut map) = value else {
        return None;
    };
    let sessions = map.get_mut("sessions")?.as_array_mut()?;
    let transformed: Option<Vec<Value>> = sessions.drain(..).map(titled).collect();
    *sessions = transformed?;
    format_json_line(&value)
}

pub fn run(all: bool) -> DispatchOutcome {
    let route = if all {
        "/api/session?stopped=true"
    } else {
        "/api/session?stopped=false"
    };
    execute_get_json(route, |value| {
        let output = format_response(value)?;
        write_stdout_bytes(output.as_bytes());
        Some(DispatchOutcome::Exit(ExitCode::SUCCESS))
    })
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
    fn format_response_transforms_sessions_in_place_preserving_key_order() {
        let raw: Value = serde_json::from_str(
            r#"{"sessions":[{"id":"ses_1","name":"One","agent":"general"}],"machines":[{"name":"mini","state":"connected"}]}"#,
        )
        .expect("parse");
        assert_eq!(
            format_response(raw).expect("format"),
            "{\"sessions\":[{\"title\":\"One\",\"id\":\"ses_1\",\"agent\":\"general\"}],\"machines\":[{\"name\":\"mini\",\"state\":\"connected\"}]}\n"
        );
    }
}

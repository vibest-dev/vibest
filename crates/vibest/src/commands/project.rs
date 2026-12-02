use std::process::ExitCode;

use serde_json::Value;

use crate::caller::{check_user_only, format_json_line};
use crate::commands::ReadCommand;
use crate::rpc::{DispatchOutcome, execute_get_json, write_stderr_line, write_stdout_bytes};

pub fn parse(args: &[&str]) -> Option<ReadCommand> {
    match args {
        ["ls"] => Some(ReadCommand::ProjectLs { all: false }),
        ["ls", "--all"] => Some(ReadCommand::ProjectLs { all: true }),
        ["get"] => Some(ReadCommand::ProjectGet),
        _ => None,
    }
}

pub fn run_ls(all: bool) -> DispatchOutcome {
    if let Err(refusal) = check_user_only("project ls") {
        write_stderr_line(&refusal);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    let route = if all {
        "/api/project/list?all=true"
    } else {
        "/api/project/list?all=false"
    };
    execute_get_json(route, |value| {
        if !matches!(value, Value::Array(_)) {
            return None;
        }
        let output = format_json_line(&value)?;
        write_stdout_bytes(output.as_bytes());
        Some(DispatchOutcome::Exit(ExitCode::SUCCESS))
    })
}

pub fn run_get() -> DispatchOutcome {
    execute_get_json("/api/project/info", |value| {
        if !matches!(value, Value::Object(_)) {
            return None;
        }
        let output = format_json_line(&value)?;
        write_stdout_bytes(output.as_bytes());
        Some(DispatchOutcome::Exit(ExitCode::SUCCESS))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_project_read_subcommands() {
        assert_eq!(parse(&["ls"]), Some(ReadCommand::ProjectLs { all: false }));
        assert_eq!(
            parse(&["ls", "--all"]),
            Some(ReadCommand::ProjectLs { all: true })
        );
        assert_eq!(parse(&["get"]), Some(ReadCommand::ProjectGet));
        assert_eq!(parse(&["ls", "-a"]), None);
        assert_eq!(parse(&["ls", "extra"]), None);
        assert_eq!(parse(&["get", "prj_1"]), None);
        assert_eq!(parse(&["search", "foo"]), None);
        assert_eq!(parse(&[]), None);
    }
}

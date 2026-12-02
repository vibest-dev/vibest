use std::process::ExitCode;

use crate::caller::check_user_only;
use crate::commands::ReadCommand;
use crate::rpc::{DispatchOutcome, execute_get_json_line, write_stderr_line};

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
    execute_get_json_line(route, |value| value.is_array().then_some(value))
}

pub fn run_get() -> DispatchOutcome {
    execute_get_json_line("/api/project/info", |value| {
        value.is_object().then_some(value)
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

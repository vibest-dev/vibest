use std::process::ExitCode;

use crate::caller::check_user_only;
use crate::rpc::{
    DispatchOutcome, execute_get_json_line, expect_array, expect_object, write_stderr_line,
};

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
    execute_get_json_line(route, expect_array)
}

pub fn run_get() -> DispatchOutcome {
    execute_get_json_line("/api/project/info", expect_object)
}

#[cfg(test)]
mod tests {
    use crate::commands::{Command, parse};

    #[test]
    fn parse_project_read_subcommands() {
        assert_eq!(
            parse(&["project", "ls"]),
            Some(Command::ProjectLs { all: false })
        );
        assert_eq!(
            parse(&["project", "ls", "--all"]),
            Some(Command::ProjectLs { all: true })
        );
        assert_eq!(
            parse(&["project", "ls", "--no-all"]),
            Some(Command::ProjectLs { all: false })
        );
        assert_eq!(parse(&["project", "get"]), Some(Command::ProjectGet));
        assert_eq!(parse(&["project", "ls", "-a"]), None);
        assert_eq!(parse(&["project", "ls", "extra"]), None);
        assert_eq!(parse(&["project", "get", "prj_1"]), None);
        assert_eq!(parse(&["project", "search", "foo"]), None);
        assert_eq!(parse(&["project"]), None);
    }
}

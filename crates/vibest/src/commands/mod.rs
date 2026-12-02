pub mod attention;
pub mod ls;
pub mod peek;
pub mod project;
pub mod resources;
pub mod result;
pub mod session_actions;
pub mod task;

use vibest_sock::encode_uri_component;

use crate::parse::{ParsedCommand, Values, parse_command};
use crate::rpc::DispatchOutcome;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Ls {
        all: bool,
    },
    Result {
        id: String,
        machine: Option<String>,
    },
    Peek {
        id: String,
        machine: Option<String>,
        lines: Option<i64>,
    },
    ProjectLs {
        all: bool,
    },
    ProjectGet,
    Send {
        id: String,
        machine: Option<String>,
        message: String,
    },
    Interrupt {
        id: String,
        machine: Option<String>,
    },
    Stop {
        id: String,
        machine: Option<String>,
    },
    Archive {
        id: String,
        machine: Option<String>,
        keep_worktree: bool,
    },
    Task(task::TaskCommand),
    Attention(attention::AttentionCommand),
    Resource(resources::ResourceCommand),
}

pub fn from_parsed(parsed: &ParsedCommand) -> Option<Command> {
    let names = parsed.subcommand_names();
    let values = &parsed.values;
    match names.as_slice() {
        ["ls"] => Some(Command::Ls {
            all: values.flag_bool("all"),
        }),
        ["result"] => result::from_values(values),
        ["peek"] => peek::from_values(values),
        ["project", "ls"] => Some(Command::ProjectLs {
            all: values.flag_bool("all"),
        }),
        ["project", "get"] => Some(Command::ProjectGet),
        ["send"] => session_actions::send_from_values(values),
        ["interrupt"] => session_actions::interrupt_from_values(values),
        ["stop"] => session_actions::stop_from_values(values),
        ["archive"] => session_actions::archive_from_values(values),
        ["task", sub] => task::from_values(sub, values).map(Command::Task),
        ["attention", sub] => attention::from_values(sub, values).map(Command::Attention),
        [group @ ("harness" | "agent" | "plugin" | "worktree"), "ls"] => {
            resources::from_values(group, values).map(Command::Resource)
        }
        _ => None,
    }
}

pub fn parse(args: &[&str]) -> Option<Command> {
    from_parsed(&parse_command(args)?)
}

pub fn run(command: &Command) -> DispatchOutcome {
    match command {
        Command::Ls { all } => ls::run(*all),
        Command::Result { id, machine } => result::run(id, machine.as_deref()),
        Command::Peek { id, machine, lines } => peek::run(id, machine.as_deref(), *lines),
        Command::ProjectLs { all } => project::run_ls(*all),
        Command::ProjectGet => project::run_get(),
        Command::Send {
            id,
            machine,
            message,
        } => session_actions::run_send(id, machine.as_deref(), message),
        Command::Interrupt { id, machine } => {
            session_actions::run_interrupt(id, machine.as_deref())
        }
        Command::Stop { id, machine } => session_actions::run_stop(id, machine.as_deref()),
        Command::Archive {
            id,
            machine,
            keep_worktree,
        } => session_actions::run_archive(id, machine.as_deref(), *keep_worktree),
        Command::Task(cmd) => task::run(cmd),
        Command::Attention(cmd) => attention::run(cmd),
        Command::Resource(cmd) => resources::run(cmd),
    }
}

pub(crate) fn non_empty_session_id(values: &Values) -> Option<String> {
    values.arg_string("id").filter(|id| !id.is_empty())
}

pub(crate) fn non_empty_machine(values: &Values) -> Option<Option<String>> {
    match values.flag_string("machine") {
        Some(name) if name.is_empty() => None,
        other => Some(other),
    }
}

pub(crate) fn build_query(base: &str, params: &[(&str, Option<&str>)]) -> String {
    let mut route = base.to_string();
    let mut sep = '?';
    for (key, value) in params {
        if let Some(val) = value {
            route.push(sep);
            route.push_str(key);
            route.push('=');
            route.push_str(&encode_uri_component(val));
            sep = '&';
        }
    }
    route
}

pub mod ls;
pub mod peek;
pub mod project;
pub mod result;

use crate::rpc::DispatchOutcome;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReadCommand {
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
}

pub fn parse(args: &[&str]) -> Option<ReadCommand> {
    let (&first, rest) = args.split_first()?;
    match first {
        "ls" => ls::parse(rest),
        "result" => result::parse(rest),
        "peek" => peek::parse(rest),
        "project" => project::parse(rest),
        _ => None,
    }
}

pub fn run(command: &ReadCommand) -> DispatchOutcome {
    match command {
        ReadCommand::Ls { all } => ls::run(*all),
        ReadCommand::Result { id, machine } => result::run(id, machine.as_deref()),
        ReadCommand::Peek { id, machine, lines } => peek::run(id, machine.as_deref(), *lines),
        ReadCommand::ProjectLs { all } => project::run_ls(*all),
        ReadCommand::ProjectGet => project::run_get(),
    }
}

pub(crate) fn parse_option_value<'a>(
    args: &'a [&'a str],
    index: &mut usize,
    long: &str,
    short: Option<&str>,
) -> Option<Option<&'a str>> {
    let arg = args[*index];
    if arg == long || short.is_some_and(|flag| arg == flag) {
        let next = args.get(*index + 1)?;
        if next.is_empty() || next.starts_with('-') {
            return Some(None);
        }
        *index += 2;
        return Some(Some(next));
    }
    if let Some(value) = arg
        .strip_prefix(long)
        .and_then(|rest| rest.strip_prefix('='))
    {
        *index += 1;
        return Some(if value.is_empty() { None } else { Some(value) });
    }
    if let Some(flag) = short
        && let Some(value) = arg
            .strip_prefix(flag)
            .and_then(|rest| rest.strip_prefix('='))
    {
        *index += 1;
        return Some(if value.is_empty() { None } else { Some(value) });
    }
    None
}

pub mod attention;
pub mod ls;
pub mod peek;
pub mod project;
pub mod resources;
pub mod result;
pub mod task;

use crate::rpc::DispatchOutcome;

const MAX_SAFE_INT: i64 = (1i64 << 53) - 1;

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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionArgs {
    pub id: String,
    pub machine: Option<String>,
    pub lines: Option<i64>,
}

pub(crate) enum OptionMatch<'a> {
    NoMatch,
    Matched(&'a str),
    Invalid,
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

fn parse_non_negative_int(text: &str) -> Option<i64> {
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse::<i64>().ok().filter(|&n| n <= MAX_SAFE_INT)
}

pub(crate) fn parse_single_positional(args: &[&str]) -> Option<String> {
    match args {
        [value] if !value.starts_with('-') => Some((*value).to_string()),
        ["--", value] => Some((*value).to_string()),
        _ => None,
    }
}

pub(crate) fn match_option_value<'a>(
    args: &'a [&'a str],
    index: &mut usize,
    long: &str,
    short: Option<&str>,
) -> OptionMatch<'a> {
    let arg = args[*index];
    let flags = [Some(long), short];
    if flags.into_iter().flatten().any(|flag| arg == flag) {
        let Some(next) = args.get(*index + 1) else {
            return OptionMatch::Invalid;
        };
        if next.is_empty() || next.starts_with('-') {
            return OptionMatch::Invalid;
        }
        *index += 2;
        return OptionMatch::Matched(next);
    }
    for flag in flags.into_iter().flatten() {
        if let Some(value) = arg
            .strip_prefix(flag)
            .and_then(|rest| rest.strip_prefix('='))
        {
            *index += 1;
            return if value.is_empty() {
                OptionMatch::Invalid
            } else {
                OptionMatch::Matched(value)
            };
        }
    }
    OptionMatch::NoMatch
}

pub fn parse_session_args(args: &[&str], allow_lines: bool) -> Option<SessionArgs> {
    let mut id: Option<String> = None;
    let mut machine: Option<String> = None;
    let mut lines: Option<i64> = None;
    let mut after_double_dash = false;
    let mut index = 0;

    while index < args.len() {
        let arg = args[index];
        if !after_double_dash {
            if arg == "--" {
                after_double_dash = true;
                index += 1;
                continue;
            }
            match match_option_value(args, &mut index, "--machine", None) {
                OptionMatch::Matched(value) => {
                    if machine.is_some() {
                        return None;
                    }
                    machine = Some(value.to_string());
                    continue;
                }
                OptionMatch::Invalid => return None,
                OptionMatch::NoMatch => {}
            }
            if allow_lines {
                match match_option_value(args, &mut index, "--lines", Some("-n")) {
                    OptionMatch::Matched(value) => {
                        if lines.is_some() {
                            return None;
                        }
                        lines = Some(parse_non_negative_int(value)?);
                        continue;
                    }
                    OptionMatch::Invalid => return None,
                    OptionMatch::NoMatch => {}
                }
            }
            if arg.starts_with('-') {
                return None;
            }
        }
        if id.is_some() {
            return None;
        }
        id = Some(arg.to_string());
        index += 1;
    }

    Some(SessionArgs {
        id: id?,
        machine,
        lines,
    })
}

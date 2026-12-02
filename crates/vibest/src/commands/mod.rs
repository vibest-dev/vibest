pub mod attention;
pub mod ls;
pub mod peek;
pub mod project;
pub mod resources;
pub mod result;
pub mod session_actions;
pub mod task;

use vibest_sock::encode_uri_component;

use crate::rpc::DispatchOutcome;

const MAX_SAFE_INT: i64 = (1i64 << 53) - 1;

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

#[derive(Debug, Clone, Copy, Default)]
pub struct SessionArgSpec {
    pub allow_lines: bool,
    pub allow_keep_worktree: bool,
    pub expect_message: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionArgs {
    pub id: String,
    pub machine: Option<String>,
    pub lines: Option<i64>,
    pub keep_worktree: bool,
    pub message: Option<String>,
}

pub(crate) enum OptionMatch<'a> {
    NoMatch,
    Matched(&'a str),
    Invalid,
}

pub fn parse(args: &[&str]) -> Option<Command> {
    let (&first, rest) = args.split_first()?;
    match first {
        "ls" => ls::parse(rest),
        "result" => result::parse(rest),
        "peek" => peek::parse(rest),
        "project" => project::parse(rest),
        "send" => session_actions::parse_send(rest),
        "interrupt" => session_actions::parse_interrupt(rest),
        "stop" => session_actions::parse_stop(rest),
        "archive" => session_actions::parse_archive(rest),
        "task" => task::parse(rest).map(Command::Task),
        "attention" => attention::parse(rest).map(Command::Attention),
        "harness" | "agent" | "plugin" | "worktree" => {
            resources::parse(first, rest).map(Command::Resource)
        }
        _ => None,
    }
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

pub(crate) fn take_option_once(
    args: &[&str],
    index: &mut usize,
    long: &str,
    short: Option<&str>,
    slot: &mut Option<String>,
) -> Option<bool> {
    match match_option_value(args, index, long, short) {
        OptionMatch::Matched(value) => {
            if slot.is_some() {
                return None;
            }
            *slot = Some(value.to_string());
            Some(true)
        }
        OptionMatch::Invalid => None,
        OptionMatch::NoMatch => Some(false),
    }
}

pub(crate) fn take_option_many(
    args: &[&str],
    index: &mut usize,
    long: &str,
    slot: &mut Vec<String>,
) -> Option<bool> {
    match match_option_value(args, index, long, None) {
        OptionMatch::Matched(value) => {
            slot.push(value.to_string());
            Some(true)
        }
        OptionMatch::Invalid => None,
        OptionMatch::NoMatch => Some(false),
    }
}

pub(crate) fn parse_single_option(args: &[&str], long: &str) -> Option<Option<String>> {
    let mut value = None;
    let mut index = 0;
    while index < args.len() {
        if !take_option_once(args, &mut index, long, None, &mut value)? {
            return None;
        }
    }
    Some(value)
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

pub fn parse_session_args(args: &[&str], spec: SessionArgSpec) -> Option<SessionArgs> {
    let mut id: Option<String> = None;
    let mut message: Option<String> = None;
    let mut machine: Option<String> = None;
    let mut lines: Option<i64> = None;
    let mut keep_worktree = false;
    let mut saw_keep_worktree = false;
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
            if spec.allow_keep_worktree && arg == "--keep-worktree" {
                if saw_keep_worktree {
                    return None;
                }
                saw_keep_worktree = true;
                keep_worktree = true;
                index += 1;
                continue;
            }
            if take_option_once(args, &mut index, "--machine", None, &mut machine)? {
                continue;
            }
            if spec.allow_lines {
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
            if arg.starts_with('-') && !(spec.expect_message && id.is_some() && arg == "-") {
                return None;
            }
        }
        if id.is_none() {
            id = Some(arg.to_string());
        } else if spec.expect_message && message.is_none() {
            message = Some(arg.to_string());
        } else {
            return None;
        }
        index += 1;
    }

    let id = id.filter(|value| !value.is_empty())?;
    if spec.expect_message && message.is_none() {
        return None;
    }

    Some(SessionArgs {
        id,
        machine,
        lines,
        keep_worktree,
        message,
    })
}

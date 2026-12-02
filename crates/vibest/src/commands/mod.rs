pub mod attention;
pub mod automation;
pub mod default;
pub mod event;
pub mod harness_setup;
pub mod ls;
pub mod machine;
pub mod mcp;
pub mod onboard;
pub mod peek;
pub mod project;
pub mod resources;
pub mod result;
pub mod session_actions;
pub mod session_links;
pub mod skill;
pub mod status;
pub mod task;

use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{Map, Value};
use vibest_sock::{Method, PROTOCOL, encode_uri_component, get};

use crate::parse::{ParsedCommand, Values, parse_command};
use crate::rpc::{DispatchOutcome, FallbackPolicy, RpcOutcome, request_json, write_stderr_line};

const PING_TIMEOUT: Duration = Duration::from_secs(1);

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
    SessionLink(session_links::SessionLinkCommand),
    EventLs(event::EventLsCommand),
    Automation(automation::AutomationCommand),
    Mcp(mcp::McpCommand),
    Machine(machine::MachineCommand),
    Task(task::TaskCommand),
    Attention(attention::AttentionCommand),
    Resource(resources::ResourceCommand),
    Skill(skill::SkillCommand),
    Status,
    Default(default::DefaultCommand),
    Onboard,
    HarnessSetup {
        harness: Option<String>,
    },
    HarnessUpdate {
        harness: Option<String>,
    },
}

pub fn from_parsed(parsed: &ParsedCommand) -> Option<Command> {
    from_parsed_with_args(parsed, &[])
}

pub fn from_parsed_with_args(parsed: &ParsedCommand, args: &[&str]) -> Option<Command> {
    let names = parsed.subcommand_names();
    let values = &parsed.values;
    match names.as_slice() {
        [] => Some(Command::Default(default::from_values(values))),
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
        ["session", sub] => session_links::from_values(sub, values, args).map(Command::SessionLink),
        ["event", sub] => event::from_values(sub, values).map(Command::EventLs),
        ["automation", sub] => automation::from_values(sub, values).map(Command::Automation),
        ["mcp", sub] => mcp::from_values(sub, values).map(Command::Mcp),
        ["machine", sub] => machine::from_values(sub, values).map(Command::Machine),
        ["task", sub] => task::from_values(sub, values).map(Command::Task),
        ["attention", sub] => attention::from_values(sub, values).map(Command::Attention),
        [group @ ("harness" | "agent" | "plugin" | "worktree"), "ls"] => {
            resources::from_values(group, values).map(Command::Resource)
        }
        ["skill", sub] => skill::from_values(sub, values).map(Command::Skill),
        ["status"] => Some(Command::Status),
        ["onboard"] => Some(Command::Onboard),
        ["harness", "setup"] => Some(Command::HarnessSetup {
            harness: values.arg_string("harness"),
        }),
        ["harness", "update"] => Some(Command::HarnessUpdate {
            harness: values.arg_string("harness"),
        }),
        _ => None,
    }
}

pub fn parse(args: &[&str]) -> Option<Command> {
    from_parsed_with_args(&parse_command(args)?, args)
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
        Command::SessionLink(cmd) => session_links::run(cmd),
        Command::EventLs(cmd) => event::run(cmd),
        Command::Automation(cmd) => automation::run(cmd),
        Command::Mcp(cmd) => mcp::run(cmd),
        Command::Machine(cmd) => machine::run(cmd),
        Command::Task(cmd) => task::run(cmd),
        Command::Attention(cmd) => attention::run(cmd),
        Command::Resource(cmd) => resources::run(cmd),
        Command::Skill(cmd) => skill::run(cmd),
        Command::Status => status::run(),
        Command::Default(cmd) => default::run(cmd),
        Command::Onboard => onboard::run(),
        Command::HarnessSetup { harness } => harness_setup::run_setup(harness.as_deref()),
        Command::HarnessUpdate { harness } => harness_setup::run_update(harness.as_deref()),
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

pub(crate) fn strip_null_fields(obj: &mut Map<String, Value>, keys: &[&str]) {
    for &key in keys {
        if obj.get(key).is_some_and(Value::is_null) {
            obj.shift_remove(key);
        }
    }
}

pub(crate) fn probe_ping(socket: &Path) -> Option<Map<String, Value>> {
    let response = get(socket, "/api/daemon/ping", &[], PING_TIMEOUT).ok()?;
    if !response.is_success() {
        return None;
    }
    let Value::Object(obj) = serde_json::from_slice::<Value>(&response.body).ok()? else {
        return None;
    };
    obj.get("version").and_then(Value::as_str)?;
    Some(obj)
}

pub(crate) fn probe_ping_capability(socket: &Path, capability: &str) -> Option<bool> {
    let obj = probe_ping(socket)?;
    if obj.get("protocol").and_then(Value::as_u64) != Some(u64::from(PROTOCOL)) {
        return None;
    }
    Some(
        obj.get("capabilities")
            .and_then(Value::as_object)
            .and_then(|caps| caps.get(capability))
            .and_then(Value::as_bool)
            .unwrap_or(false),
    )
}

pub(crate) fn execute_mutating_void<F>(
    method: Method,
    route: &str,
    on_success: F,
) -> DispatchOutcome
where
    F: FnOnce() -> Option<()>,
{
    match request_json(method, route, None, FallbackPolicy::Mutating) {
        RpcOutcome::Success(_) => match on_success() {
            Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
            None => {
                write_stderr_line("InvalidResponse: failed to encode output");
                DispatchOutcome::Exit(ExitCode::FAILURE)
            }
        },
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
        RpcOutcome::FallbackToBun => DispatchOutcome::FallbackToBun,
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

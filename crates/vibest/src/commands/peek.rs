use std::collections::BTreeMap;
use std::process::ExitCode;

use serde::Deserialize;
use vibest_sock::encode_uri_component;

use crate::commands::{ReadCommand, parse_option_value};
use crate::rpc::{DispatchOutcome, execute_get_json, write_stderr_line, write_stdout_bytes};

#[derive(Debug, Deserialize)]
struct PeekTerminal {
    machine: Option<String>,
    target: BTreeMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct PeekPayload {
    text: String,
    terminal: Option<PeekTerminal>,
    view: Option<String>,
}

fn parse_non_negative_int(text: &str) -> Option<i64> {
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse::<i64>().ok()
}

pub fn parse(args: &[&str]) -> Option<ReadCommand> {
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
            if let Some(parsed) = parse_option_value(args, &mut index, "--machine", None) {
                if machine.is_some() {
                    return None;
                }
                machine = Some(parsed?.to_string());
                continue;
            }
            if let Some(parsed) = parse_option_value(args, &mut index, "--lines", Some("-n")) {
                if lines.is_some() {
                    return None;
                }
                lines = Some(parse_non_negative_int(parsed?)?);
                continue;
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

    Some(ReadCommand::Peek {
        id: id?,
        machine,
        lines,
    })
}

pub fn build_route(id: &str, machine: Option<&str>, lines: Option<i64>) -> String {
    let encoded_id = encode_uri_component(id);
    let mut route = format!("/api/session/{encoded_id}/peek");
    let mut sep = '?';
    if let Some(name) = machine {
        route.push(sep);
        route.push_str("machine=");
        route.push_str(&encode_uri_component(name));
        sep = '&';
    }
    if let Some(count) = lines {
        route.push(sep);
        route.push_str("lines=");
        route.push_str(&count.to_string());
    }
    route
}

pub fn format_terminal_target(target: &BTreeMap<String, String>) -> String {
    if target.len() == 1 {
        return target.values().next().cloned().unwrap_or_default();
    }
    target
        .iter()
        .map(|(key, value)| format!("{key}={value}"))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn run(id: &str, machine: Option<&str>, lines: Option<i64>) -> DispatchOutcome {
    let route = build_route(id, machine, lines);
    execute_get_json(&route, |value| {
        let payload: PeekPayload = serde_json::from_value(value).ok()?;
        if let Some(terminal) = &payload.terminal
            && terminal.machine.is_none()
            && !terminal.target.is_empty()
        {
            write_stderr_line(&format!(
                "terminal here: {}",
                format_terminal_target(&terminal.target)
            ));
        }
        if let Some(view) = &payload.view {
            write_stderr_line(&format!("not shown here: {view}"));
        }
        let mut stdout = payload.text;
        stdout.push('\n');
        write_stdout_bytes(stdout.as_bytes());
        Some(DispatchOutcome::Exit(ExitCode::SUCCESS))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_peek_accepts_machine_and_lines_variants() {
        assert_eq!(
            parse(&["ses_1"]),
            Some(ReadCommand::Peek {
                id: "ses_1".to_string(),
                machine: None,
                lines: None,
            })
        );
        assert_eq!(
            parse(&["-n", "50", "--machine", "mini", "ses_1"]),
            Some(ReadCommand::Peek {
                id: "ses_1".to_string(),
                machine: Some("mini".to_string()),
                lines: Some(50),
            })
        );
        assert_eq!(
            parse(&["ses_1", "--lines=12", "--machine=box"]),
            Some(ReadCommand::Peek {
                id: "ses_1".to_string(),
                machine: Some("box".to_string()),
                lines: Some(12),
            })
        );
        assert_eq!(
            parse(&["ses_1", "-n=0"]),
            Some(ReadCommand::Peek {
                id: "ses_1".to_string(),
                machine: None,
                lines: Some(0),
            })
        );
        assert_eq!(parse(&[]), None);
        assert_eq!(parse(&["ses_1", "-m", "mini"]), None);
        assert_eq!(parse(&["ses_1", "-n", "abc"]), None);
        assert_eq!(parse(&["ses_1", "-n", "-5"]), None);
        assert_eq!(parse(&["ses_1", "-n", "10", "--lines", "20"]), None);
    }

    #[test]
    fn build_route_and_format_terminal_target_match_typescript() {
        assert_eq!(build_route("ses_1", None, None), "/api/session/ses_1/peek");
        assert_eq!(
            build_route("ses_1", Some("box"), Some(40)),
            "/api/session/ses_1/peek?machine=box&lines=40"
        );
        assert_eq!(
            build_route("ses_1", None, Some(15)),
            "/api/session/ses_1/peek?lines=15"
        );

        let mut single = BTreeMap::new();
        single.insert("pane".to_string(), "%42".to_string());
        assert_eq!(format_terminal_target(&single), "%42");

        let mut multi = BTreeMap::new();
        multi.insert("workspace".to_string(), "ws1".to_string());
        multi.insert("pane".to_string(), "p2".to_string());
        assert_eq!(format_terminal_target(&multi), "pane=p2 workspace=ws1");
    }
}

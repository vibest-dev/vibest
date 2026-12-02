use std::process::ExitCode;

use serde_json::Value;
use vibest_sock::{Method, socket_path_in, vibest_home};

use crate::caller::{CallerContext, check_user_only};
use crate::commands::{build_query, probe_ping_capability};
use crate::parse::Values;
use crate::rpc::{
    DEFAULT_TIMEOUT, DispatchOutcome, FallbackPolicy, RpcOutcome, request_at, write_json_line,
    write_stderr_line,
};

const NO_EVENTS_HERE: &str =
    "LaunchFailed: this vibestd does not serve events; run vibest daemon restart";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventLsCommand {
    pub session: Option<String>,
    pub after: Option<i64>,
    pub follow: bool,
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<EventLsCommand> {
    if subcommand != "ls" {
        return None;
    }
    Some(EventLsCommand {
        session: values.flag_string("session"),
        after: values.flag_int("after"),
        follow: values.flag_bool("follow"),
    })
}

fn split_sse_lines(input: &str) -> Vec<&str> {
    let text = input.strip_prefix('\u{feff}').unwrap_or(input);
    let bytes = text.as_bytes();
    let mut lines = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\r' => {
                lines.push(&text[start..i]);
                i += if bytes.get(i + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                start = i;
            }
            b'\n' => {
                lines.push(&text[start..i]);
                i += 1;
                start = i;
            }
            _ => i += 1,
        }
    }
    if start < bytes.len() {
        lines.push(&text[start..]);
    }
    lines
}

pub fn parse_sse_json_events(body: &[u8]) -> Option<Vec<Value>> {
    let text = std::str::from_utf8(body).ok()?;
    let mut events = Vec::new();
    let mut data_lines: Vec<&str> = Vec::new();

    for line in split_sse_lines(text) {
        if line.is_empty() {
            if !data_lines.is_empty() {
                let joined = data_lines.join("\n");
                data_lines.clear();
                let parsed: Value = serde_json::from_str(&joined).ok()?;
                if !parsed.is_object() {
                    return None;
                }
                events.push(parsed);
            }
            continue;
        }
        if line.starts_with(':') {
            continue;
        }
        let (field, raw_value) = match line.split_once(':') {
            Some((name, value)) => (name, value.strip_prefix(' ').unwrap_or(value)),
            None => (line, ""),
        };
        if field == "data" {
            data_lines.push(raw_value);
        }
    }

    Some(events)
}

pub fn run(command: &EventLsCommand) -> DispatchOutcome {
    if let Err(refusal) = check_user_only("event ls") {
        write_stderr_line(&refusal);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if command.follow || command.after.is_some_and(|seq| seq < 0) {
        return DispatchOutcome::FallbackToBun;
    }
    let Some(caller) = CallerContext::from_env() else {
        return DispatchOutcome::FallbackToBun;
    };
    let socket = socket_path_in(&vibest_home());
    let Some(serves_events) = probe_ping_capability(&socket, "events") else {
        return DispatchOutcome::FallbackToBun;
    };
    if !serves_events {
        write_stderr_line(NO_EVENTS_HERE);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let after_str = command.after.map(|seq| seq.to_string());
    let route = build_query(
        "/api/event",
        &[
            ("session", command.session.as_deref()),
            ("after", after_str.as_deref()),
            ("follow", Some("false")),
        ],
    );
    let headers = caller.to_headers();
    match request_at(
        &socket,
        Method::Get,
        &headers,
        &route,
        None,
        DEFAULT_TIMEOUT,
        FallbackPolicy::Read,
    ) {
        RpcOutcome::Success(response) => {
            let Some(events) = parse_sse_json_events(&response.body) else {
                return DispatchOutcome::FallbackToBun;
            };
            for event in &events {
                if write_json_line(event).is_none() {
                    return DispatchOutcome::FallbackToBun;
                }
            }
            DispatchOutcome::Exit(ExitCode::SUCCESS)
        }
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
        RpcOutcome::FallbackToBun => DispatchOutcome::FallbackToBun,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<EventLsCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("event");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::EventLs(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_event_ls_variants() {
        assert_eq!(
            parse(&["ls"]),
            Some(EventLsCommand {
                session: None,
                after: None,
                follow: false,
            })
        );
        assert_eq!(
            parse(&["ls", "--session", "ses_1", "--after", "5", "--follow"]),
            Some(EventLsCommand {
                session: Some("ses_1".to_string()),
                after: Some(5),
                follow: true,
            })
        );
        assert_eq!(
            parse(&["ls", "--session=ses_2", "--after=0", "--no-follow"]),
            Some(EventLsCommand {
                session: Some("ses_2".to_string()),
                after: Some(0),
                follow: false,
            })
        );
        assert_eq!(parse(&["ls", "extra"]), None);
        assert_eq!(parse(&["ls", "--after", "abc"]), None);
    }

    #[test]
    fn parse_sse_json_events_handles_keepalive_crlf_and_multiline_data() {
        let stream = concat!(
            "\u{feff}: keepalive\r\n\r\n",
            "event: message\r\n",
            "data: {\"id\":\"evt_1\",\"type\":\"project.added\",\"created\":1,\"durable\":{\"aggregateId\":\"prj_1\",\"seq\":1,\"version\":1},\"data\":{}}\r\n",
            "\r\n",
            "data: {\"id\":\"evt_2\",\n",
            "data: \"type\":\"session.created\",\"created\":2,\"durable\":{\"aggregateId\":\"ses_1\",\"seq\":1,\"version\":1},\"data\":{}}\n",
            "\n",
        );
        let parsed = parse_sse_json_events(stream.as_bytes()).expect("parse sse");
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0]["id"], "evt_1");
        assert_eq!(parsed[1]["id"], "evt_2");
        assert_eq!(parse_sse_json_events(b"").expect("empty").len(), 0);
        assert!(parse_sse_json_events(b"data: not-json\n\n").is_none());
        assert!(parse_sse_json_events(b"data: [1,2]\n\n").is_none());
    }
}

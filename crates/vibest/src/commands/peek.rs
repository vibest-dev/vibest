use std::collections::BTreeMap;

use serde_json::Value;
use vibest_sock::encode_uri_component;

use crate::commands::{Command, build_query, non_empty_machine, non_empty_session_id};
use crate::parse::Values;
use crate::rpc::{DispatchOutcome, execute_get_json, write_stderr_line, write_stdout_line};

pub fn from_values(values: &Values) -> Option<Command> {
    Some(Command::Peek {
        id: non_empty_session_id(values)?,
        machine: non_empty_machine(values)?,
        lines: values.flag_int("lines"),
    })
}

fn build_route(id: &str, machine: Option<&str>, lines: Option<i64>) -> String {
    let lines_str = lines.map(|count| count.to_string());
    build_query(
        &format!("/api/session/{}/peek", encode_uri_component(id)),
        &[("machine", machine), ("lines", lines_str.as_deref())],
    )
}

pub fn format_terminal_target(target: &BTreeMap<&str, &str>) -> String {
    if target.len() == 1 {
        return (*target.values().next().unwrap_or(&"")).to_string();
    }
    target
        .iter()
        .map(|(key, value)| format!("{key}={value}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn write_peek_output(value: Value) -> Option<()> {
    let obj = value.as_object()?;
    let text = obj.get("text")?.as_str()?;

    if let Some(terminal_val) = obj.get("terminal")
        && !terminal_val.is_null()
    {
        let terminal = terminal_val.as_object()?;
        let has_machine = terminal.get("machine").is_some_and(|m| !m.is_null());
        if !has_machine {
            let target_obj = terminal.get("target")?.as_object()?;
            let mut target = BTreeMap::new();
            for (key, val) in target_obj {
                target.insert(key.as_str(), val.as_str()?);
            }
            if !target.is_empty() {
                write_stderr_line(&format!(
                    "terminal here: {}",
                    format_terminal_target(&target)
                ));
            }
        }
    }

    if let Some(view_val) = obj.get("view")
        && !view_val.is_null()
    {
        let view = view_val.as_str()?;
        write_stderr_line(&format!("not shown here: {view}"));
    }

    write_stdout_line(text);
    Some(())
}

pub fn run(id: &str, machine: Option<&str>, lines: Option<i64>) -> DispatchOutcome {
    let route = build_route(id, machine, lines);
    execute_get_json(&route, write_peek_output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::parse;

    #[test]
    fn parse_peek_accepts_machine_and_lines_variants() {
        assert_eq!(
            parse(&["peek", "ses_1"]),
            Some(Command::Peek {
                id: "ses_1".to_string(),
                machine: None,
                lines: None,
            })
        );
        assert_eq!(
            parse(&["peek", "-n", "50", "--machine", "mini", "ses_1"]),
            Some(Command::Peek {
                id: "ses_1".to_string(),
                machine: Some("mini".to_string()),
                lines: Some(50),
            })
        );
        assert_eq!(
            parse(&["peek", "ses_1", "--lines=12", "--machine=box"]),
            Some(Command::Peek {
                id: "ses_1".to_string(),
                machine: Some("box".to_string()),
                lines: Some(12),
            })
        );
        assert_eq!(
            parse(&["peek", "ses_1", "-n=0"]),
            Some(Command::Peek {
                id: "ses_1".to_string(),
                machine: None,
                lines: Some(0),
            })
        );
        assert_eq!(
            parse(&["peek", "ses_1", "-n", "-5"]),
            Some(Command::Peek {
                id: "ses_1".to_string(),
                machine: None,
                lines: Some(-5),
            })
        );
        assert_eq!(
            parse(&["peek", "ses_1", "-n", "9007199254740991"]),
            Some(Command::Peek {
                id: "ses_1".to_string(),
                machine: None,
                lines: Some(9_007_199_254_740_991),
            })
        );
        assert_eq!(parse(&["peek", "ses_1", "-n", "9007199254740992"]), None);
        assert_eq!(parse(&["peek"]), None);
        assert_eq!(parse(&["peek", "ses_1", "-n"]), None);
        assert_eq!(parse(&["peek", "ses_1", "-m", "mini"]), None);
        assert_eq!(parse(&["peek", "ses_1", "-n", "abc"]), None);
        assert_eq!(parse(&["peek", "ses_1", "-n", "10", "--lines", "20"]), None);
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
        single.insert("pane", "%42");
        assert_eq!(format_terminal_target(&single), "%42");

        let mut multi = BTreeMap::new();
        multi.insert("workspace", "ws1");
        multi.insert("pane", "p2");
        assert_eq!(format_terminal_target(&multi), "pane=p2 workspace=ws1");
    }
}

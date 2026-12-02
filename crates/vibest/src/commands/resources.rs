use std::env;
use std::path::Path;

use serde_json::{Map, Value};
use vibest_sock::encode_uri_component;

use crate::commands::{OptionMatch, match_option_value};
use crate::rpc::{DispatchOutcome, execute_get_json_line};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResourceCommand {
    HarnessLs {
        machine: Option<String>,
    },
    AgentLs {
        machine: Option<String>,
    },
    PluginLs,
    WorktreeLs {
        project: Option<String>,
        machine: Option<String>,
    },
}

fn parse_optional_machine(args: &[&str]) -> Option<Option<String>> {
    let mut machine: Option<String> = None;
    let mut index = 0;

    while index < args.len() {
        match match_option_value(args, &mut index, "--machine", None) {
            OptionMatch::Matched(value) => {
                if machine.is_some() {
                    return None;
                }
                machine = Some(value.to_string());
            }
            OptionMatch::Invalid | OptionMatch::NoMatch => return None,
        }
    }

    Some(machine)
}

fn parse_worktree_ls(args: &[&str]) -> Option<ResourceCommand> {
    let mut project: Option<String> = None;
    let mut machine: Option<String> = None;
    let mut index = 0;

    while index < args.len() {
        match match_option_value(args, &mut index, "--project", None) {
            OptionMatch::Matched(value) => {
                if project.is_some() {
                    return None;
                }
                project = Some(value.to_string());
                continue;
            }
            OptionMatch::Invalid => return None,
            OptionMatch::NoMatch => {}
        }
        match match_option_value(args, &mut index, "--machine", None) {
            OptionMatch::Matched(value) => {
                if machine.is_some() {
                    return None;
                }
                machine = Some(value.to_string());
                continue;
            }
            OptionMatch::Invalid | OptionMatch::NoMatch => return None,
        }
    }

    Some(ResourceCommand::WorktreeLs { project, machine })
}

pub fn parse(args: &[&str]) -> Option<ResourceCommand> {
    let [group, subcommand, tail @ ..] = args else {
        return None;
    };
    if *subcommand != "ls" {
        return None;
    }
    match *group {
        "harness" => Some(ResourceCommand::HarnessLs {
            machine: parse_optional_machine(tail)?,
        }),
        "agent" => Some(ResourceCommand::AgentLs {
            machine: parse_optional_machine(tail)?,
        }),
        "plugin" if tail.is_empty() => Some(ResourceCommand::PluginLs),
        "worktree" => parse_worktree_ls(tail),
        _ => None,
    }
}

pub fn is_project_prefix(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("prj_") else {
        return false;
    };
    (8..=26).contains(&rest.len()) && rest.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

pub fn resolve_relative_path(cwd: &Path, raw: &str) -> Option<String> {
    let cwd_str = cwd.to_str()?;
    let mut parts: Vec<&str> = cwd_str
        .split('/')
        .filter(|segment| !segment.is_empty() && *segment != ".")
        .collect();
    for segment in raw.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        Some("/".to_string())
    } else {
        Some(format!("/{}", parts.join("/")))
    }
}

pub fn resolve_worktree_project(
    cwd: &Path,
    raw: Option<&str>,
    machine: Option<&str>,
) -> Option<Option<String>> {
    let Some(value) = raw else {
        return Some(None);
    };
    if machine.is_some() || is_project_prefix(value) || value.starts_with('/') {
        return Some(Some(value.to_string()));
    }
    Some(Some(resolve_relative_path(cwd, value)?))
}

pub fn build_machine_route(base: &str, machine: Option<&str>) -> String {
    match machine {
        Some(name) => format!("{base}?machine={}", encode_uri_component(name)),
        None => base.to_string(),
    }
}

pub fn build_worktree_route(project: Option<&str>, machine: Option<&str>) -> String {
    let mut route = "/api/worktree".to_string();
    let mut sep = '?';
    if let Some(proj) = project {
        route.push(sep);
        route.push_str("project=");
        route.push_str(&encode_uri_component(proj));
        sep = '&';
    }
    if let Some(name) = machine {
        route.push(sep);
        route.push_str("machine=");
        route.push_str(&encode_uri_component(name));
    }
    route
}

pub fn transform_harness_list(value: Value) -> Option<Value> {
    let Value::Array(items) = value else {
        return None;
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let Value::Object(mut obj) = item else {
            return None;
        };
        let harness = obj.shift_remove("harness")?;
        if !harness.is_string() {
            return None;
        }
        let binary = obj.shift_remove("binary")?;
        if !binary.is_string() {
            return None;
        }
        let problem = obj.shift_remove("problem")?;
        if !(problem.is_null() || problem.is_string()) {
            return None;
        }
        let available = Value::Bool(problem.is_null());
        let Value::Array(models) = obj.shift_remove("models")? else {
            return None;
        };
        let mut default_model = Value::Null;
        for model in models {
            let Value::Object(mut entry) = model else {
                return None;
            };
            let is_default = entry.get("default")?.as_bool()?;
            let model_name = entry.shift_remove("model")?;
            if !model_name.is_string() {
                return None;
            }
            if is_default && default_model.is_null() {
                default_model = model_name;
            }
        }
        let version = match obj.shift_remove("version") {
            Some(val) if val.is_string() || val.is_null() => val,
            Some(_) => return None,
            None => Value::Null,
        };
        let min_version = match obj.shift_remove("minVersion") {
            Some(val) if val.is_string() || val.is_null() => val,
            Some(_) => return None,
            None => Value::Null,
        };

        let mut row = Map::with_capacity(7);
        row.insert("harness".to_string(), harness);
        row.insert("binary".to_string(), binary);
        row.insert("available".to_string(), available);
        row.insert("defaultModel".to_string(), default_model);
        row.insert("error".to_string(), problem);
        row.insert("version".to_string(), version);
        row.insert("minVersion".to_string(), min_version);
        out.push(Value::Object(row));
    }
    Some(Value::Array(out))
}

pub fn transform_agent_list(value: Value) -> Option<Value> {
    let Value::Object(mut obj) = value else {
        return None;
    };
    let Value::Array(raw_agents) = obj.shift_remove("agents")? else {
        return None;
    };
    let invalid = obj.shift_remove("invalid")?;
    if !invalid.is_array() {
        return None;
    }
    let mut agents = Vec::with_capacity(raw_agents.len());
    for item in raw_agents {
        let Value::Object(mut agent) = item else {
            return None;
        };
        agent.shift_remove("system");
        agents.push(Value::Object(agent));
    }
    let mut out = Map::with_capacity(2);
    out.insert("agents".to_string(), Value::Array(agents));
    out.insert("invalid".to_string(), invalid);
    Some(Value::Object(out))
}

pub fn transform_plugin_list(value: Value) -> Option<Value> {
    let Value::Array(items) = value else {
        return None;
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let Value::Object(mut plugin) = item else {
            return None;
        };
        if plugin.get("error").is_some_and(Value::is_null) {
            plugin.shift_remove("error");
        }
        if plugin.get("lastError").is_some_and(Value::is_null) {
            plugin.shift_remove("lastError");
        }
        out.push(Value::Object(plugin));
    }
    Some(Value::Array(out))
}

pub fn run(command: &ResourceCommand) -> DispatchOutcome {
    match command {
        ResourceCommand::HarnessLs { machine } => {
            let route = build_machine_route("/api/harness", machine.as_deref());
            execute_get_json_line(&route, transform_harness_list)
        }
        ResourceCommand::AgentLs { machine } => {
            let route = build_machine_route("/api/agent", machine.as_deref());
            execute_get_json_line(&route, transform_agent_list)
        }
        ResourceCommand::PluginLs => execute_get_json_line("/api/plugin", transform_plugin_list),
        ResourceCommand::WorktreeLs { project, machine } => {
            let Ok(cwd) = env::current_dir() else {
                return DispatchOutcome::FallbackToBun;
            };
            let Some(resolved) =
                resolve_worktree_project(&cwd, project.as_deref(), machine.as_deref())
            else {
                return DispatchOutcome::FallbackToBun;
            };
            let route = build_worktree_route(resolved.as_deref(), machine.as_deref());
            execute_get_json_line(&route, |value| value.is_object().then_some(value))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_resource_list_commands_and_guardrails() {
        assert_eq!(
            parse(&["harness", "ls"]),
            Some(ResourceCommand::HarnessLs { machine: None })
        );
        assert_eq!(
            parse(&["harness", "ls", "--machine", "mini"]),
            Some(ResourceCommand::HarnessLs {
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["harness", "ls", "--machine=box"]),
            Some(ResourceCommand::HarnessLs {
                machine: Some("box".to_string()),
            })
        );
        assert_eq!(parse(&["harness", "ls", "-m", "mini"]), None);
        assert_eq!(parse(&["harness", "ls", "extra"]), None);
        assert_eq!(parse(&["harness", "models"]), None);

        assert_eq!(
            parse(&["agent", "ls"]),
            Some(ResourceCommand::AgentLs { machine: None })
        );
        assert_eq!(
            parse(&["agent", "ls", "--machine", "studio"]),
            Some(ResourceCommand::AgentLs {
                machine: Some("studio".to_string()),
            })
        );
        assert_eq!(parse(&["agent", "ls", "-m", "studio"]), None);
        assert_eq!(parse(&["agent", "get", "general"]), None);

        assert_eq!(parse(&["plugin", "ls"]), Some(ResourceCommand::PluginLs));
        assert_eq!(parse(&["plugin", "ls", "--all"]), None);

        assert_eq!(
            parse(&["worktree", "ls"]),
            Some(ResourceCommand::WorktreeLs {
                project: None,
                machine: None,
            })
        );
        assert_eq!(
            parse(&["worktree", "ls", "--machine", "mini", "--project=."]),
            Some(ResourceCommand::WorktreeLs {
                project: Some(".".to_string()),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse(&["worktree", "ls", "--project", "prj_12345678"]),
            Some(ResourceCommand::WorktreeLs {
                project: Some("prj_12345678".to_string()),
                machine: None,
            })
        );
        assert_eq!(parse(&["worktree", "ls", "-p", "."]), None);
        assert_eq!(parse(&["worktree", "ls", "extra"]), None);
    }

    #[test]
    fn resolve_worktree_project_matches_typescript_rules() {
        let cwd = Path::new("/Users/dinq/work/repo");
        assert_eq!(resolve_worktree_project(cwd, None, None), Some(None));
        assert_eq!(
            resolve_worktree_project(cwd, Some("."), None),
            Some(Some("/Users/dinq/work/repo".to_string()))
        );
        assert_eq!(
            resolve_worktree_project(cwd, Some("../other/sub/"), None),
            Some(Some("/Users/dinq/work/other/sub".to_string()))
        );
        assert_eq!(
            resolve_worktree_project(cwd, Some("prj_12345678"), None),
            Some(Some("prj_12345678".to_string()))
        );
        assert_eq!(
            resolve_worktree_project(cwd, Some("prj_1234567"), None),
            Some(Some("/Users/dinq/work/repo/prj_1234567".to_string()))
        );
        assert_eq!(
            resolve_worktree_project(cwd, Some("/abs/path/"), None),
            Some(Some("/abs/path/".to_string()))
        );
        assert_eq!(
            resolve_worktree_project(cwd, Some("relative/remote"), Some("mini")),
            Some(Some("relative/remote".to_string()))
        );
    }

    #[test]
    fn transform_harness_and_agent_lists_match_typescript_json() {
        let raw_harnesses: Value = serde_json::from_str(
            r#"[
                {"harness":"claude","binary":"claude","problem":null,"models":[{"provider":null,"model":"sonnet","name":"Sonnet","default":false},{"provider":null,"model":"opus","name":"Opus","default":true}],"version":"2.1.0","minVersion":"2.0.0","update":["claude","update"]},
                {"harness":"pi","binary":"pi","problem":"not found","models":[]}
            ]"#,
        )
        .expect("parse harnesses");
        let transformed = transform_harness_list(raw_harnesses).expect("transform harnesses");
        assert_eq!(
            serde_json::to_string(&transformed).expect("serialize"),
            r#"[{"harness":"claude","binary":"claude","available":true,"defaultModel":"opus","error":null,"version":"2.1.0","minVersion":"2.0.0"},{"harness":"pi","binary":"pi","available":false,"defaultModel":null,"error":"not found","version":null,"minVersion":null}]"#
        );

        let raw_agents: Value = serde_json::from_str(
            r#"{"agents":[{"id":"general","description":"Does work","plugin":null,"harness":"claude","system":"SECRET PROMPT"}],"invalid":[{"id":"bad","source":"/x","error":"boom","plugin":null}]}"#,
        )
        .expect("parse agents");
        let transformed_agents = transform_agent_list(raw_agents).expect("transform agents");
        assert_eq!(
            serde_json::to_string(&transformed_agents).expect("serialize"),
            r#"{"agents":[{"id":"general","description":"Does work","plugin":null,"harness":"claude"}],"invalid":[{"id":"bad","source":"/x","error":"boom","plugin":null}]}"#
        );

        let raw_plugins: Value = serde_json::from_str(
            r#"[{"id":"vibest.agent","source":"builtin","status":"active","error":null,"calls":0,"lastError":null},{"id":"vibest.bad","source":"file","status":"failed","error":"boom","calls":1,"lastError":"err"}]"#,
        )
        .expect("parse plugins");
        let transformed_plugins = transform_plugin_list(raw_plugins).expect("transform plugins");
        assert_eq!(
            serde_json::to_string(&transformed_plugins).expect("serialize"),
            r#"[{"id":"vibest.agent","source":"builtin","status":"active","calls":0},{"id":"vibest.bad","source":"file","status":"failed","error":"boom","calls":1,"lastError":"err"}]"#
        );
    }
}

use std::env;
use std::path::Path;

use serde_json::{Map, Value};

use crate::commands::{build_query, parse_single_option, take_option_once};
use crate::rpc::{DispatchOutcome, execute_get_json_line, expect_object};

const AGENT_OPTIONAL_FIELDS: [&str; 5] = ["harness", "provider", "model", "mcpServers", "warnings"];
const INVALID_AGENT_OPTIONAL_FIELDS: [&str; 1] = ["id"];
const PLUGIN_OPTIONAL_FIELDS: [&str; 2] = ["error", "lastError"];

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

fn parse_worktree_ls(args: &[&str]) -> Option<ResourceCommand> {
    let mut project = None;
    let mut machine = None;
    let mut index = 0;

    while index < args.len() {
        if !(take_option_once(args, &mut index, "--project", None, &mut project)?
            || take_option_once(args, &mut index, "--machine", None, &mut machine)?)
        {
            return None;
        }
    }

    Some(ResourceCommand::WorktreeLs { project, machine })
}

pub fn parse(group: &str, args: &[&str]) -> Option<ResourceCommand> {
    let ["ls", tail @ ..] = args else {
        return None;
    };
    match group {
        "harness" => Some(ResourceCommand::HarnessLs {
            machine: parse_single_option(tail, "--machine")?,
        }),
        "agent" => Some(ResourceCommand::AgentLs {
            machine: parse_single_option(tail, "--machine")?,
        }),
        "plugin" if tail.is_empty() => Some(ResourceCommand::PluginLs),
        "worktree" => parse_worktree_ls(tail),
        _ => None,
    }
}

fn is_project_prefix(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("prj_") else {
        return false;
    };
    (8..=26).contains(&rest.len()) && rest.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn resolve_relative_path(cwd: &Path, raw: &str) -> Option<String> {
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

fn resolve_worktree_project(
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

fn strip_null_fields(obj: &mut Map<String, Value>, keys: &[&str]) {
    for &key in keys {
        if obj.get(key).is_some_and(Value::is_null) {
            obj.shift_remove(key);
        }
    }
}

fn take_optional_str(obj: &mut Map<String, Value>, key: &str) -> Option<Value> {
    match obj.shift_remove(key) {
        Some(val) if val.is_string() || val.is_null() => Some(val),
        Some(_) => None,
        None => Some(Value::Null),
    }
}

fn transform_harness_list(value: Value) -> Option<Value> {
    let Value::Array(items) = value else {
        return None;
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let Value::Object(mut obj) = item else {
            return None;
        };
        let harness = obj.shift_remove("harness")?;
        let binary = obj.shift_remove("binary")?;
        let problem = obj.shift_remove("problem")?;
        if !harness.is_string()
            || !binary.is_string()
            || !(problem.is_null() || problem.is_string())
        {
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
        let version = take_optional_str(&mut obj, "version")?;
        let min_version = take_optional_str(&mut obj, "minVersion")?;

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

fn transform_agent_list(value: Value) -> Option<Value> {
    let Value::Object(mut obj) = value else {
        return None;
    };
    let Value::Array(raw_agents) = obj.shift_remove("agents")? else {
        return None;
    };
    let Value::Array(raw_invalid) = obj.shift_remove("invalid")? else {
        return None;
    };
    let mut agents = Vec::with_capacity(raw_agents.len());
    for item in raw_agents {
        let Value::Object(mut agent) = item else {
            return None;
        };
        agent.shift_remove("system");
        strip_null_fields(&mut agent, &AGENT_OPTIONAL_FIELDS);
        agents.push(Value::Object(agent));
    }
    let mut invalid = Vec::with_capacity(raw_invalid.len());
    for item in raw_invalid {
        let Value::Object(mut entry) = item else {
            return None;
        };
        strip_null_fields(&mut entry, &INVALID_AGENT_OPTIONAL_FIELDS);
        invalid.push(Value::Object(entry));
    }
    let mut out = Map::with_capacity(2);
    out.insert("agents".to_string(), Value::Array(agents));
    out.insert("invalid".to_string(), Value::Array(invalid));
    Some(Value::Object(out))
}

fn transform_plugin_list(value: Value) -> Option<Value> {
    let Value::Array(items) = value else {
        return None;
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let Value::Object(mut plugin) = item else {
            return None;
        };
        strip_null_fields(&mut plugin, &PLUGIN_OPTIONAL_FIELDS);
        out.push(Value::Object(plugin));
    }
    Some(Value::Array(out))
}

pub fn run(command: &ResourceCommand) -> DispatchOutcome {
    match command {
        ResourceCommand::HarnessLs { machine } => {
            let route = build_query("/api/harness", &[("machine", machine.as_deref())]);
            execute_get_json_line(&route, transform_harness_list)
        }
        ResourceCommand::AgentLs { machine } => {
            let route = build_query("/api/agent", &[("machine", machine.as_deref())]);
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
            let route = build_query(
                "/api/worktree",
                &[
                    ("project", resolved.as_deref()),
                    ("machine", machine.as_deref()),
                ],
            );
            execute_get_json_line(&route, expect_object)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_resource_list_commands_and_guardrails() {
        assert_eq!(
            parse("harness", &["ls"]),
            Some(ResourceCommand::HarnessLs { machine: None })
        );
        assert_eq!(
            parse("harness", &["ls", "--machine", "mini"]),
            Some(ResourceCommand::HarnessLs {
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse("harness", &["ls", "--machine=box"]),
            Some(ResourceCommand::HarnessLs {
                machine: Some("box".to_string()),
            })
        );
        assert_eq!(parse("harness", &["ls", "-m", "mini"]), None);
        assert_eq!(parse("harness", &["ls", "extra"]), None);
        assert_eq!(parse("harness", &["models"]), None);

        assert_eq!(
            parse("agent", &["ls"]),
            Some(ResourceCommand::AgentLs { machine: None })
        );
        assert_eq!(
            parse("agent", &["ls", "--machine", "studio"]),
            Some(ResourceCommand::AgentLs {
                machine: Some("studio".to_string()),
            })
        );
        assert_eq!(parse("agent", &["ls", "-m", "studio"]), None);
        assert_eq!(parse("agent", &["get", "general"]), None);

        assert_eq!(parse("plugin", &["ls"]), Some(ResourceCommand::PluginLs));
        assert_eq!(parse("plugin", &["ls", "--all"]), None);

        assert_eq!(
            parse("worktree", &["ls"]),
            Some(ResourceCommand::WorktreeLs {
                project: None,
                machine: None,
            })
        );
        assert_eq!(
            parse("worktree", &["ls", "--machine", "mini", "--project=."]),
            Some(ResourceCommand::WorktreeLs {
                project: Some(".".to_string()),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            parse("worktree", &["ls", "--project", "prj_12345678"]),
            Some(ResourceCommand::WorktreeLs {
                project: Some("prj_12345678".to_string()),
                machine: None,
            })
        );
        assert_eq!(parse("worktree", &["ls", "-p", "."]), None);
        assert_eq!(parse("worktree", &["ls", "extra"]), None);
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
    fn transform_harness_agent_and_plugin_lists_match_typescript_json() {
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
            r#"{"agents":[{"id":"general","description":"Does work","plugin":"builtin","harness":"claude","provider":null,"model":null,"mcpServers":null,"warnings":null,"system":"SECRET PROMPT"}],"invalid":[{"id":null,"source":"/bad.md","error":"missing id","plugin":"vibest.agent-files"},{"id":"broken","source":"/x.md","error":"boom","plugin":"vibest.agent-files"}]}"#,
        )
        .expect("parse agents");
        let transformed_agents = transform_agent_list(raw_agents).expect("transform agents");
        assert_eq!(
            serde_json::to_string(&transformed_agents).expect("serialize"),
            r#"{"agents":[{"id":"general","description":"Does work","plugin":"builtin","harness":"claude"}],"invalid":[{"source":"/bad.md","error":"missing id","plugin":"vibest.agent-files"},{"id":"broken","source":"/x.md","error":"boom","plugin":"vibest.agent-files"}]}"#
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

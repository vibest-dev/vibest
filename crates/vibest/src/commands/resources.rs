use std::process::ExitCode;

use serde_json::{Map, Value};

use crate::commands::{build_query, strip_null_fields};
use crate::rpc::execute_get_json_line;

const AGENT_OPTIONAL_FIELDS: [&str; 5] = ["harness", "provider", "model", "mcpServers", "warnings"];
const INVALID_AGENT_OPTIONAL_FIELDS: [&str; 1] = ["id"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResourceCommand {
    HarnessLs { machine: Option<String> },
    AgentLs { machine: Option<String> },
}

fn harness_data(value: Value) -> Option<Value> {
    let Value::Object(mut obj) = value else {
        return None;
    };
    obj.shift_remove("data").filter(Value::is_array)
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

pub fn run(command: &ResourceCommand) -> ExitCode {
    match command {
        ResourceCommand::HarnessLs { machine } => {
            let route = build_query("/api/harness", &[("machine", machine.as_deref())]);
            execute_get_json_line(&route, harness_data)
        }
        ResourceCommand::AgentLs { machine } => {
            let route = build_query("/api/agent", &[("machine", machine.as_deref())]);
            execute_get_json_line(&route, transform_agent_list)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transform_harness_and_agent_lists_match_typescript_json() {
        let raw_harnesses: Value = serde_json::from_str(
            r#"{"data":[{"id":"pi","binary":"pi","status":{"type":"missing","message":"pi is not on PATH"},"listing":{"type":"pending"}}]}"#,
        )
        .expect("parse harnesses");
        assert_eq!(
            serde_json::to_string(&harness_data(raw_harnesses).expect("data")).expect("serialize"),
            r#"[{"id":"pi","binary":"pi","status":{"type":"missing","message":"pi is not on PATH"},"listing":{"type":"pending"}}]"#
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
    }
}

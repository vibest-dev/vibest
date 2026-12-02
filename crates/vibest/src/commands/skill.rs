use std::process::ExitCode;

use serde_json::{Map, Value};

use crate::parse::Values;
use crate::rpc::{DispatchOutcome, write_json_line, write_stderr_line, write_stdout_line};

include!(concat!(env!("OUT_DIR"), "/builtin_skills.rs"));

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkillCommand {
    Ls,
    Get { name: String },
}

pub fn from_values(sub: &str, values: &Values) -> Option<SkillCommand> {
    match sub {
        "ls" => Some(SkillCommand::Ls),
        "get" => values
            .arg_string("name")
            .map(|name| SkillCommand::Get { name }),
        _ => None,
    }
}

fn is_plain_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    first.is_ascii_alphanumeric()
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn list_skills_json() -> Value {
    let items = BUILTIN_SKILLS
        .iter()
        .map(|skill| {
            let mut obj = Map::with_capacity(2);
            obj.insert("name".to_string(), Value::String(skill.name.to_string()));
            obj.insert(
                "description".to_string(),
                Value::String(skill.description.to_string()),
            );
            Value::Object(obj)
        })
        .collect();
    Value::Array(items)
}

pub fn find_skill(name: &str) -> Option<&'static BuiltinSkill> {
    if !is_plain_name(name) {
        return None;
    }
    BUILTIN_SKILLS.iter().find(|skill| skill.name == name)
}

pub fn unknown_skill_error(name: &str) -> String {
    let quoted = serde_json::to_string(name).unwrap_or_else(|_| format!("\"{name}\""));
    let known = BUILTIN_SKILLS
        .iter()
        .map(|skill| skill.name)
        .collect::<Vec<_>>()
        .join(", ");
    format!("UnknownSkill: no built-in skill {quoted}; the skills are {known}")
}

pub fn run(cmd: &SkillCommand) -> DispatchOutcome {
    match cmd {
        SkillCommand::Ls => match write_json_line(&list_skills_json()) {
            Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
            None => {
                write_stderr_line("InvalidResponse: failed to encode output");
                DispatchOutcome::Exit(ExitCode::FAILURE)
            }
        },
        SkillCommand::Get { name } => match find_skill(name) {
            Some(skill) => {
                write_stdout_line(skill.body.trim_end());
                DispatchOutcome::Exit(ExitCode::SUCCESS)
            }
            None => {
                write_stderr_line(&unknown_skill_error(name));
                DispatchOutcome::Exit(ExitCode::FAILURE)
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_skills_embed_all_four_sorted_skills() {
        let names: Vec<&str> = BUILTIN_SKILLS.iter().map(|skill| skill.name).collect();
        assert_eq!(names, vec!["core", "delegate", "mcp", "pipeline"]);
        for skill in BUILTIN_SKILLS {
            assert!(
                !skill.description.is_empty(),
                "empty desc for {}",
                skill.name
            );
            assert!(
                skill.body.starts_with("---\n"),
                "missing frontmatter for {}",
                skill.name
            );
        }
    }

    #[test]
    fn find_skill_rejects_traversal_and_invalid_names() {
        assert!(find_skill("core").is_some());
        assert!(find_skill("../core").is_none());
        assert!(find_skill("").is_none());
        assert!(find_skill("-core").is_none());
        assert!(find_skill("nonexistent").is_none());
    }

    #[test]
    fn unknown_skill_error_matches_typescript_format() {
        assert_eq!(
            unknown_skill_error("../core"),
            "UnknownSkill: no built-in skill \"../core\"; the skills are core, delegate, mcp, pipeline"
        );
    }
}

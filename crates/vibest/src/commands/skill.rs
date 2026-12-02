use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use vibest_sock::vibest_home;

use crate::parse::Values;
use crate::rpc::{DispatchOutcome, write_json_line, write_stderr_line, write_stdout_line};

include!(concat!(env!("OUT_DIR"), "/builtin_skills.rs"));

const READY_MARKER: &str = ".ready";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkillCommand {
    Ls,
    Get { name: String },
    Path { name: Option<String> },
}

pub fn from_values(sub: &str, values: &Values) -> Option<SkillCommand> {
    match sub {
        "ls" => Some(SkillCommand::Ls),
        "get" => values
            .arg_string("name")
            .map(|name| SkillCommand::Get { name }),
        "path" => Some(SkillCommand::Path {
            name: values.arg_string("name"),
        }),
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

fn list_skills_json() -> Value {
    Value::Array(
        BUILTIN_SKILLS
            .iter()
            .map(|skill| json!({ "name": skill.name, "description": skill.description }))
            .collect(),
    )
}

fn find_skill(name: &str) -> Option<&'static BuiltinSkill> {
    if !is_plain_name(name) {
        return None;
    }
    BUILTIN_SKILLS.iter().find(|skill| skill.name == name)
}

fn unknown_skill_error(name: &str) -> String {
    let quoted = serde_json::to_string(name).unwrap_or_else(|_| format!("\"{name}\""));
    let known = BUILTIN_SKILLS
        .iter()
        .map(|skill| skill.name)
        .collect::<Vec<_>>()
        .join(", ");
    format!("UnknownSkill: no built-in skill {quoted}; the skills are {known}")
}

fn has_matching_builtin_skills(skills_dir: &Path) -> bool {
    BUILTIN_SKILLS.iter().all(|skill| {
        fs::read_to_string(skills_dir.join(skill.name).join("SKILL.md"))
            .ok()
            .as_deref()
            == Some(skill.body)
    })
}

fn find_materialized_asset_skills(home: &Path) -> Option<PathBuf> {
    let assets_root = home.join("cache").join("assets");
    let entries = fs::read_dir(assets_root).ok()?;
    let prefix = format!("{}-", crate::VERSION);

    let mut best: Option<(SystemTime, String, PathBuf)> = None;
    for entry in entries.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Some(suffix) = name.strip_prefix(&prefix) else {
            continue;
        };
        if suffix.is_empty() {
            continue;
        }
        let dir = entry.path();
        let ready = dir.join(READY_MARKER);
        let Ok(meta) = fs::metadata(&ready) else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let skills_dir = dir.join("skills");
        if !has_matching_builtin_skills(&skills_dir) {
            continue;
        }
        let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
        let replace = match &best {
            None => true,
            Some((best_mtime, best_name, _)) => (mtime, &name) > (*best_mtime, best_name),
        };
        if replace {
            best = Some((mtime, name, skills_dir));
        }
    }

    best.map(|(_, _, path)| path)
}

fn unique_tmp_dir(cache_root: &Path, tag: &str) -> PathBuf {
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    cache_root.join(format!(".tmp-{tag}-{}-{nanos:x}-{seq}", std::process::id()))
}

fn write_builtin_skills_dir(dir: &Path, tag: &str) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    for skill in BUILTIN_SKILLS {
        let skill_dir = dir.join(skill.name);
        fs::create_dir_all(&skill_dir)?;
        fs::write(skill_dir.join("SKILL.md"), skill.body)?;
    }
    fs::write(dir.join(READY_MARKER), format!("{tag}\n"))
}

fn materialize_builtin_skills(home: &Path) -> io::Result<PathBuf> {
    let cache_root = home.join("cache").join("skills");
    let tag = format!("{}-{BUILTIN_SKILLS_HASH}", crate::VERSION);
    let target = cache_root.join(&tag);
    let ready = target.join(READY_MARKER);

    if ready.is_file() && has_matching_builtin_skills(&target) {
        return Ok(target);
    }

    fs::create_dir_all(&cache_root)?;
    let tmp = unique_tmp_dir(&cache_root, &tag);
    if let Err(error) = write_builtin_skills_dir(&tmp, &tag) {
        let _ = fs::remove_dir_all(&tmp);
        return Err(error);
    }

    if let Err(error) = fs::rename(&tmp, &target) {
        let _ = fs::remove_dir_all(&tmp);
        if ready.is_file() && has_matching_builtin_skills(&target) {
            return Ok(target);
        }
        return Err(error);
    }

    Ok(target)
}

pub fn resolve_skills_root(home: &Path) -> io::Result<PathBuf> {
    if let Some(existing) = find_materialized_asset_skills(home) {
        return Ok(existing);
    }
    materialize_builtin_skills(home)
}

pub fn resolve_skill_path(home: &Path, name: Option<&str>) -> Result<PathBuf, String> {
    if let Some(skill_name) = name
        && find_skill(skill_name).is_none()
    {
        return Err(unknown_skill_error(skill_name));
    }
    let root = resolve_skills_root(home)
        .map_err(|error| format!("SystemError: failed to materialize built-in skills: {error}"))?;
    Ok(match name {
        Some(skill_name) => root.join(skill_name),
        None => root,
    })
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
        SkillCommand::Path { name } => match resolve_skill_path(&vibest_home(), name.as_deref()) {
            Ok(path) => {
                write_stdout_line(&path.to_string_lossy());
                DispatchOutcome::Exit(ExitCode::SUCCESS)
            }
            Err(message) => {
                write_stderr_line(&message);
                DispatchOutcome::Exit(ExitCode::FAILURE)
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = PathBuf::from(format!("/tmp/vb-skill-{}-{label}-{id}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn write_asset_skills(dir: &Path, version: &str, hash: &str, body_override: Option<&str>) {
        let root = dir
            .join("cache")
            .join("assets")
            .join(format!("{version}-{hash}"));
        let skills = root.join("skills");
        for skill in BUILTIN_SKILLS {
            let skill_dir = skills.join(skill.name);
            fs::create_dir_all(&skill_dir).expect("mkdir skill");
            let content = body_override.unwrap_or(skill.body);
            fs::write(skill_dir.join("SKILL.md"), content).expect("write SKILL.md");
        }
        fs::write(root.join(READY_MARKER), format!("{version}-{hash}\n")).expect("write .ready");
    }

    #[test]
    fn builtin_skills_embed_all_four_sorted_skills() {
        let names: Vec<&str> = BUILTIN_SKILLS.iter().map(|skill| skill.name).collect();
        assert_eq!(names, vec!["core", "delegate", "mcp", "pipeline"]);
        assert_eq!(BUILTIN_SKILLS_HASH.len(), 16);
        assert!(
            BUILTIN_SKILLS_HASH
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        );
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

    #[test]
    fn resolve_skill_path_materializes_builtin_skills_idempotently() {
        let home = TempDir::new("materialize");

        let root = resolve_skill_path(&home.0, None).expect("resolve root");
        let expected_root = home
            .0
            .join("cache")
            .join("skills")
            .join(format!("{}-{BUILTIN_SKILLS_HASH}", crate::VERSION));
        assert_eq!(root, expected_root);
        assert!(root.join(READY_MARKER).is_file());

        for skill in BUILTIN_SKILLS {
            let dir = resolve_skill_path(&home.0, Some(skill.name)).expect("resolve skill");
            assert_eq!(dir, expected_root.join(skill.name));
            let disk = fs::read_to_string(dir.join("SKILL.md")).expect("read materialized skill");
            assert_eq!(disk, skill.body);
        }

        let second = resolve_skill_path(&home.0, None).expect("idempotent second call");
        assert_eq!(second, expected_root);
    }

    #[test]
    fn resolve_skill_path_prefers_matching_materialized_assets_cache() {
        let home = TempDir::new("assets-cache");
        write_asset_skills(&home.0, "0.0.0-old", "1111111111111111", None);
        write_asset_skills(
            &home.0,
            crate::VERSION,
            "2222222222222222",
            Some("stale content"),
        );
        write_asset_skills(&home.0, crate::VERSION, "3333333333333333", None);

        let expected = home
            .0
            .join("cache")
            .join("assets")
            .join(format!("{}-3333333333333333", crate::VERSION))
            .join("skills");
        assert_eq!(
            resolve_skill_path(&home.0, None).expect("root from assets"),
            expected
        );
        assert_eq!(
            resolve_skill_path(&home.0, Some("core")).expect("core from assets"),
            expected.join("core")
        );
        assert!(!home.0.join("cache").join("skills").exists());
    }

    #[test]
    fn resolve_skill_path_rejects_unknown_names_without_touching_disk() {
        let home = TempDir::new("unknown");
        for bad in ["nonexistent", "../core", ""] {
            let err = resolve_skill_path(&home.0, Some(bad)).expect_err("expected error");
            assert_eq!(err, unknown_skill_error(bad));
        }
        assert!(!home.0.join("cache").exists());
    }
}

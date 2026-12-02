use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

fn extract_json_string_field(json: &str, field: &str) -> Option<String> {
    let needle = format!("\"{field}\"");
    let mut rest = json;
    while let Some(pos) = rest.find(&needle) {
        rest = &rest[pos + needle.len()..];
        let after_key = rest.trim_start();
        let Some(after_colon) = after_key.strip_prefix(':') else {
            continue;
        };
        let after_ws = after_colon.trim_start();
        let Some(after_quote) = after_ws.strip_prefix('"') else {
            continue;
        };
        if let Some(end) = after_quote.find('"') {
            return Some(after_quote[..end].to_string());
        }
    }
    None
}

fn frontmatter_field(markdown: &str, field: &str) -> String {
    let Some(after_open) = markdown.strip_prefix("---\n") else {
        return String::new();
    };
    let Some((frontmatter, _)) = after_open.split_once("\n---") else {
        return String::new();
    };
    let prefix = format!("{field}:");
    frontmatter
        .split('\n')
        .find_map(|line| line.strip_prefix(&prefix))
        .map(|rest| rest.trim().to_string())
        .unwrap_or_default()
}

fn fnv1a_hex_16(input: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &byte in input {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn generate_builtin_skills(skills_dir: &Path, out_dir: &Path) {
    println!("cargo:rerun-if-env-changed=VIBEST_SKILLS_DIR");
    println!("cargo:rerun-if-changed={}", skills_dir.display());

    let mut names: Vec<String> = fs::read_dir(skills_dir)
        .unwrap_or_else(|error| panic!("read skills dir {}: {error}", skills_dir.display()))
        .map(|entry| {
            entry
                .expect("read skills dir entry")
                .file_name()
                .into_string()
                .expect("non-UTF-8 skill entry name")
        })
        .collect();
    names.sort();

    let mut generated = String::from(
        "pub struct BuiltinSkill {\n    pub name: &'static str,\n    pub description: &'static str,\n    pub body: &'static str,\n}\n\npub const BUILTIN_SKILLS: &[BuiltinSkill] = &[\n",
    );
    let mut hash_input = Vec::new();
    let mut count = 0usize;

    for name in names {
        let skill_md = skills_dir.join(&name).join("SKILL.md");
        if !skill_md.is_file() {
            continue;
        }
        println!("cargo:rerun-if-changed={}", skill_md.display());
        let body = fs::read_to_string(&skill_md)
            .unwrap_or_else(|error| panic!("read {}: {error}", skill_md.display()));
        let description = frontmatter_field(&body, "description");
        hash_input.extend_from_slice(&(name.len() as u64).to_be_bytes());
        hash_input.extend_from_slice(name.as_bytes());
        hash_input.extend_from_slice(&(body.len() as u64).to_be_bytes());
        hash_input.extend_from_slice(body.as_bytes());
        let _ = writeln!(
            generated,
            "    BuiltinSkill {{\n        name: {name:?},\n        description: {description:?},\n        body: {body:?},\n    }},"
        );
        count += 1;
    }

    assert!(
        count > 0,
        "no built-in skills found in {}",
        skills_dir.display()
    );
    let hash = fnv1a_hex_16(&hash_input);
    let _ = writeln!(
        generated,
        "];\n\npub const BUILTIN_SKILLS_HASH: &str = {hash:?};"
    );

    let out_file = out_dir.join("builtin_skills.rs");
    fs::write(&out_file, generated)
        .unwrap_or_else(|error| panic!("write {}: {error}", out_file.display()));
}

fn main() {
    println!("cargo:rerun-if-env-changed=VIBEST_VERSION");
    println!("cargo:rerun-if-changed=../../packages/cli/package.json");

    let version = env::var("VIBEST_VERSION")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| {
            let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("manifest dir"));
            let package_json_path = manifest_dir.join("../../packages/cli/package.json");
            let content = fs::read_to_string(&package_json_path)
                .expect("read packages/cli/package.json for VIBEST_VERSION");
            extract_json_string_field(&content, "version")
                .expect("extract version from packages/cli/package.json")
        });

    println!("cargo:rustc-env=VIBEST_VERSION={version}");

    let skills_dir = PathBuf::from(
        env::var("VIBEST_SKILLS_DIR")
            .expect("VIBEST_SKILLS_DIR must be set (configured in .cargo/config.toml)"),
    );
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    generate_builtin_skills(&skills_dir, &out_dir);
}

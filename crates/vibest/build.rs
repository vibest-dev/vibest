use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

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
    generated.push_str("];\n");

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
            serde_json::from_str::<Value>(&content)
                .ok()
                .and_then(|json| json["version"].as_str().map(str::to_string))
                .expect("extract version from packages/cli/package.json")
        });

    println!("cargo:rustc-env=VIBEST_VERSION={version}");

    let skills_dir = PathBuf::from(
        env::var("VIBEST_SKILLS_DIR")
            .expect("VIBEST_SKILLS_DIR must be set (configured in .cargo/config.toml)"),
    );
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    generate_builtin_skills(&skills_dir, &out_dir);
    generate_endpoints(&out_dir);
}

fn resolve<'a>(root: &'a Value, schema: &'a Value) -> &'a Value {
    let schema = match schema["$ref"].as_str() {
        Some(reference) => {
            &root["openapi"]["components"]["schemas"]
                [reference.rsplit('/').next().expect("schema ref name")]
        }
        None => schema,
    };
    match schema["anyOf"].as_array() {
        Some(options) => options
            .iter()
            .map(|option| resolve(root, option))
            .find(|option| option["type"] != "null")
            .expect("a non-null schema"),
        None => schema,
    }
}

fn field_kind(root: &Value, schema: &Value) -> (&'static str, bool, Vec<String>) {
    let schema = resolve(root, schema);
    if let Some(values) = schema["enum"].as_array() {
        let choices: Vec<String> = values
            .iter()
            .map(|value| value.as_str().expect("string enum").to_string())
            .collect();
        if choices == ["true", "false"] {
            return ("Bool", false, Vec::new());
        }
        return ("Text", false, choices);
    }
    match schema["type"].as_str() {
        Some("string") => ("Text", false, Vec::new()),
        Some("integer" | "number") => ("Int", false, Vec::new()),
        Some("boolean") => ("Bool", false, Vec::new()),
        Some("object") => ("Json", false, Vec::new()),
        Some("array") => {
            let (kind, _, choices) = field_kind(root, &schema["items"]);
            (kind, true, choices)
        }
        other => panic!("x-cli cannot express a field of type {other:?}"),
    }
}

fn hint<'a>(cli: &'a Value, field: &str) -> (Option<&'a str>, &'a Value) {
    let entry = &cli["fields"][field];
    match entry.as_str() {
        Some(help) => (Some(help), &Value::Null),
        None => (entry["help"].as_str(), entry),
    }
}

fn endpoint_params(root: &Value, operation: &Value, cli: &Value) -> (String, bool, bool, String) {
    let mut fields: Vec<(String, &str, bool, &Value)> = Vec::new();
    for parameter in operation["parameters"].as_array().into_iter().flatten() {
        let place = if parameter["in"] == "path" {
            "Path"
        } else {
            "Query"
        };
        fields.push((
            parameter["name"]
                .as_str()
                .expect("parameter name")
                .to_string(),
            place,
            parameter["required"].as_bool().unwrap_or(false),
            &parameter["schema"],
        ));
    }
    let body = resolve(
        root,
        &operation["requestBody"]["content"]["application/json"]["schema"],
    );
    let has_body = body.is_object();
    let required: Vec<&str> = body["required"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let empty = Map::new();
    for (name, schema) in body["properties"].as_object().unwrap_or(&empty) {
        fields.push((
            name.clone(),
            "Body",
            required.contains(&name.as_str()),
            schema,
        ));
    }
    let hidden: Vec<&str> = cli["hide"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let args: Vec<&str> = cli["args"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let mut request_id = false;
    let body_order: Vec<&str> = fields
        .iter()
        .filter(|(_, place, _, _)| *place == "Body")
        .map(|(field, _, _, _)| field.as_str())
        .collect();
    let mut rendered = Vec::new();
    for (field, place, required, schema) in &fields {
        if place == &"Body" && field == "request" {
            request_id = true;
            continue;
        }
        if hidden.contains(&field.as_str()) {
            continue;
        }
        let (help, entry) = hint(cli, field);
        let (kind, list, choices) = match field_kind(root, schema) {
            (_, list, choices) if entry["integer"] == true => ("Int", list, choices),
            typed => typed,
        };
        let name = entry["name"]
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| kebab(field));
        let short = entry["short"]
            .as_str()
            .and_then(|short| short.chars().next());
        let position = args.iter().position(|arg| arg == field);
        rendered.push(format!(
            "Param {{ field: {field:?}, name: {name:?}, short: {short:?}, help: {help:?}, place: Place::{place}, kind: Kind::{kind}, list: {list}, required: {required}, index: {position:?}, stdin: {stdin}, non_empty: {non_empty}, choices: &{choices:?}, default: {default} }}",
            help = help.unwrap_or(""),
            stdin = entry["stdin"].as_bool().unwrap_or(false),
            non_empty = entry["nonEmpty"].as_bool().unwrap_or(*place == "Path"),
            default = match &entry["default"] {
                Value::Null => "None".to_string(),
                json => format!("Some({:?})", json.to_string()),
            },
        ));
    }
    let params = rendered.join(", ");
    (params, has_body, request_id, format!("{body_order:?}"))
}

fn kebab(field: &str) -> String {
    field.chars().fold(String::new(), |mut out, ch| {
        if ch.is_ascii_uppercase() {
            out.push('-');
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
        out
    })
}

fn generate_endpoints(out_dir: &Path) {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("manifest dir"));
    let contract_path = manifest_dir.join("../../packages/protocol/openapi.json");
    println!("cargo:rerun-if-changed={}", contract_path.display());
    let root: Value = serde_json::from_str(
        &fs::read_to_string(&contract_path)
            .unwrap_or_else(|error| panic!("read {}: {error}", contract_path.display())),
    )
    .expect("parse openapi.json");

    let mut generated = String::from("pub const ENDPOINTS: &[Endpoint] = &[\n");
    for (path, methods) in root["openapi"]["paths"].as_object().expect("openapi paths") {
        for (method, operation) in methods.as_object().expect("path methods") {
            let cli = &operation["x-cli"];
            if cli.is_null() {
                continue;
            }
            let command: Vec<&str> = cli["command"]
                .as_str()
                .expect("x-cli command")
                .split(' ')
                .collect();
            let (params, has_body, request_id, body) = endpoint_params(&root, operation, cli);
            let about = cli["about"].as_str().expect("x-cli about");
            let preflight = cli["preflight"].as_bool().unwrap_or(false);
            let aliases: Vec<&str> = cli["aliases"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let output = match cli["output"].as_str() {
                Some("titled") => "Titled",
                Some("sessions") => "Sessions",
                Some("terminal") => "Terminal",
                Some("queued") => "Queued",
                Some("removed") => "Removed",
                Some("array") => "Array",
                Some("object") => "Object",
                _ => "Json",
            };
            let _ = writeln!(
                generated,
                "    Endpoint {{ command: &{command:?}, method: {method:?}, path: {path:?}, brief: {brief:?}, about: {about:?}, output: Output::{output}, has_body: {has_body}, request_id: {request_id}, preflight: {preflight}, aliases: &{aliases:?}, body: &{body}, params: &[{params}] }},",
                method = method.to_ascii_uppercase(),
                brief = cli["brief"].as_str().unwrap_or(about),
            );
        }
    }
    generated.push_str("];\n");
    let out_file = out_dir.join("endpoints.rs");
    fs::write(&out_file, generated)
        .unwrap_or_else(|error| panic!("write {}: {error}", out_file.display()));
}

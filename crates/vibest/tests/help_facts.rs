mod common;

use std::process::{Command, Output};

use common::{BIN, TempDir};
use serde_json::Value;

fn vibest(argv: &[&str], home: &TempDir) -> Output {
    Command::new(BIN)
        .args(argv)
        .env("HOME", &home.0)
        .env("VIBEST_HOME", home.0.join("vibest"))
        .env("VIBEST_SERVER_EXEC", home.0.join("no-vibestd"))
        .env("TERM", "xterm-256color")
        .env_remove("NO_COLOR")
        .env_remove("CLICOLOR_FORCE")
        .env_remove("FORCE_COLOR")
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run vibest")
}

fn help_page(home: &TempDir, argv: &[&str]) -> String {
    let out = vibest(argv, home);
    assert_eq!(
        out.status.code(),
        Some(0),
        "{argv:?} {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!has_escape(&out), "{argv:?}");
    String::from_utf8_lossy(&out.stdout).into_owned()
}

struct Pages {
    home: TempDir,
    cache: std::collections::BTreeMap<String, String>,
    failures: Vec<String>,
}

impl Pages {
    fn new() -> Self {
        Self {
            home: TempDir::new("help-facts"),
            cache: std::collections::BTreeMap::new(),
            failures: Vec::new(),
        }
    }

    fn page(&mut self, path: &[&str]) -> String {
        let key = path.join(" ");
        if let Some(page) = self.cache.get(&key) {
            return page.clone();
        }
        let mut argv: Vec<&str> = path.to_vec();
        argv.push("--help");
        let out = vibest(&argv, &self.home);
        if out.status.code() != Some(0) || has_escape(&out) {
            self.failures.push(format!(
                "{argv:?}: exit {:?}, escape {}",
                out.status.code(),
                has_escape(&out)
            ));
        }
        let page = String::from_utf8_lossy(&out.stdout).into_owned();
        self.cache.insert(key, page.clone());
        page
    }

    fn require(&mut self, path: &[&str], fact: &str, what: &str) {
        if fact.is_empty() {
            return;
        }
        let page = self.page(path);
        if !plain(page.as_bytes()).contains(&plain(fact.as_bytes())) {
            let shown = if path.is_empty() {
                "vibest".to_string()
            } else {
                path.join(" ")
            };
            self.failures.push(format!("{shown} lost {what}: {fact}"));
        }
    }
}

fn plain(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn has_escape(output: &Output) -> bool {
    output.stdout.contains(&0x1b) || output.stderr.contains(&0x1b)
}

const RUN_FLAGS: &[&str] = &[
    "--title",
    "--provider",
    "--model",
    "--env",
    "--worktree",
    "--split",
    "--runtime",
    "--machine",
    "--project",
    "--agent",
    "--file",
    "--from",
    "--to",
    "--with",
    "--issue",
    "--session",
];

#[test]
fn help_pages_match_the_protocol_cli_metadata() {
    let root: Value = serde_json::from_str(include_str!("../../../packages/protocol/openapi.json"))
        .expect("openapi.json");
    let mut pages = Pages::new();
    let mut saw = 0;
    for methods in root["openapi"]["paths"]
        .as_object()
        .expect("paths")
        .values()
    {
        for operation in methods.as_object().expect("methods").values() {
            let cli = &operation["x-cli"];
            if cli.is_null() {
                continue;
            }
            saw += 1;
            let command = cli["command"].as_str().expect("x-cli command");
            let path: Vec<&str> = command.split_whitespace().collect();
            let about = cli["about"].as_str().expect("x-cli about");
            let brief = cli["brief"].as_str().unwrap_or(about);
            pages.require(&path, about, "description");
            pages.require(&path[..path.len() - 1], brief, "listing");
            pages.require(
                &path[..path.len() - 1],
                path.last().copied().unwrap_or(""),
                "command",
            );
            for alias in cli["aliases"].as_array().into_iter().flatten() {
                pages.require(&path, alias.as_str().expect("alias"), "alias");
            }
            let hidden: Vec<&str> = cli["hide"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let positionals: Vec<&str> = cli["args"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            for (field, schema) in fields_of(&root, operation) {
                if hidden.contains(&field.as_str()) {
                    continue;
                }
                let (help, entry) = hint(cli, &field);
                if let Some(help) = help {
                    pages.require(&path, help, "argument help");
                }
                let owned = entry["name"]
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| kebab(&field));
                if positionals.contains(&field.as_str()) {
                    pages.require(&path, &owned, "argument");
                } else {
                    pages.require(&path, &format!("--{owned}"), "flag");
                    if let Some(short) = entry["short"].as_str() {
                        pages.require(&path, &format!("-{short}"), "short flag");
                    }
                }
                if let Some(default) = entry["default"].as_str() {
                    pages.require(&path, default, "default");
                }
                for choice in choices(&root, schema) {
                    pages.require(&path, &choice, "choice");
                }
            }
        }
    }
    assert!(saw > 10, "openapi had no x-cli commands");
    for flag in RUN_FLAGS {
        pages.require(&["run"], flag, "run flag");
    }
    for fact in ["PATHS", "FOR AI AGENTS", "vibest skill get core"] {
        pages.require(&[], fact, "root footer");
    }
    let root_page = pages.page(&[]);
    let short_flag = help_page(&pages.home, &["ls", "-h"]);
    let long_flag = pages.page(&["ls"]);
    for page in [&root_page, &short_flag, &long_flag] {
        let shown = plain(page.as_bytes());
        if shown.contains("see a summary") || shown.contains("see more with") {
            pages
                .failures
                .push(format!("help flag describes a short page: {shown}"));
        }
        if !shown.contains("print help") {
            pages
                .failures
                .push(format!("help flag text missing: {shown}"));
        }
    }
    let long_about = plain(b"vibest result has the full task");
    if !plain(short_flag.as_bytes()).contains(&long_about)
        || !plain(long_flag.as_bytes()).contains(&long_about)
    {
        pages
            .failures
            .push("-h and --help are not the same long page".to_string());
    }
    assert!(pages.failures.is_empty(), "{}", pages.failures.join("\n"));
}

fn fields_of<'a>(root: &'a Value, operation: &'a Value) -> Vec<(String, &'a Value)> {
    let mut fields = Vec::new();
    for parameter in operation["parameters"].as_array().into_iter().flatten() {
        fields.push((
            parameter["name"]
                .as_str()
                .expect("parameter name")
                .to_string(),
            &parameter["schema"],
        ));
    }
    let body = resolve(
        root,
        &operation["requestBody"]["content"]["application/json"]["schema"],
    );
    if let Some(properties) = body["properties"].as_object() {
        for (name, schema) in properties {
            if name != "request" {
                fields.push((name.clone(), schema));
            }
        }
    }
    fields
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

fn hint<'a>(cli: &'a Value, field: &str) -> (Option<&'a str>, &'a Value) {
    let entry = &cli["fields"][field];
    match entry.as_str() {
        Some(help) => (Some(help), &Value::Null),
        None => (entry["help"].as_str(), entry),
    }
}

fn choices(root: &Value, schema: &Value) -> Vec<String> {
    let schema = resolve(root, schema);
    if let Some(values) = schema["enum"].as_array() {
        let choices: Vec<String> = values
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect();
        if choices == ["true", "false"] {
            return Vec::new();
        }
        return choices;
    }
    if schema["type"] == "array" {
        return choices(root, &schema["items"]);
    }
    Vec::new()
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
            .unwrap_or(schema),
        None => schema,
    }
}

#[test]
fn usage_errors_name_the_problem_and_the_usage_on_stderr_with_exit_2_and_no_colour() {
    let home = TempDir::new("usage-errors");
    let mut failures = Vec::new();
    for line in include_str!("argv_parity.jsonl")
        .lines()
        .filter(|line| !line.trim().is_empty())
    {
        let case: Value = serde_json::from_str(line).expect("argv_parity row");
        if case["code"] != 2 {
            continue;
        }
        let argv: Vec<&str> = case["argv"]
            .as_array()
            .expect("argv")
            .iter()
            .map(|word| word.as_str().expect("argv word"))
            .collect();
        let out = vibest(&argv, &home);
        let stderr = String::from_utf8_lossy(&out.stderr);
        if out.status.code() != Some(2) || !stderr.contains("\nUsage: ") || has_escape(&out) {
            failures.push(format!(
                "{argv:?}: exit {:?} stderr {stderr:?}",
                out.status.code()
            ));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn misspelled_commands_and_flags_get_a_suggestion() {
    let home = TempDir::new("suggestions");
    for (argv, suggestion) in [
        (&["sned", "ses_1", "hi"][..], "'send'"),
        (&["skill", "list"], "'ls'"),
        (&["ls", "--al"], "'--all'"),
        (&["run", "--titel", "x", "hi"], "'--title'"),
    ] {
        let out = vibest(argv, &home);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(2), "{argv:?}");
        assert!(stderr.contains(suggestion), "{argv:?}: {stderr}");
    }
}

#[test]
fn completion_scripts_carry_no_escape_sequences() {
    let home = TempDir::new("completion-plain");
    for shell in ["bash", "zsh", "fish"] {
        let out = vibest(&["completion", shell], &home);
        assert_eq!(out.status.code(), Some(0), "{shell}");
        assert!(!has_escape(&out), "{shell}");
    }
}

const BASH_CANDIDATES: &str = r#"
source "$1"
while IFS= read -r line; do
  COMP_LINE="$line"; COMP_POINT=${#line}
  read -ra COMP_WORDS <<< "$line"
  [[ "$line" == *" " ]] && COMP_WORDS+=("")
  COMP_CWORD=$(( ${#COMP_WORDS[@]} - 1 ))
  COMPREPLY=()
  _vibest vibest "${COMP_WORDS[COMP_CWORD]}" "${COMP_WORDS[COMP_CWORD-1]}" 2>/dev/null
  printf '%s|%s\n' "$line" "$(printf '%s\n' "${COMPREPLY[@]}" | sort -u | tr '\n' ' ')"
done
"#;

#[test]
fn bash_completion_offers_the_candidates_half_offered() {
    let home = TempDir::new("completion-bash");
    let script = home.0.join("vibest.bash");
    let driver = home.0.join("candidates.sh");
    std::fs::write(&script, vibest(&["completion", "bash"], &home).stdout).expect("script");
    std::fs::write(&driver, BASH_CANDIDATES).expect("driver");
    let expected = [
        ("vibest ls --all --a", " "),
        ("vibest ls --", "--all --issue --no-all "),
        ("vibest ls --all --", "--issue "),
        ("vibest ls -a --no-", " "),
        (
            "vibest issue ls --status ",
            "backlog blocked canceled done in_progress in_review todo ",
        ),
        (
            "vibest issue update I-1 --add-session x --add-",
            "--add-artifact --add-session ",
        ),
        ("vibest automation r", "remove resume rm run-now "),
        ("vibest ls ", " "),
        ("vibest run --title ", " "),
    ];
    let lines: String = expected
        .iter()
        .map(|(line, _)| format!("{line}\n"))
        .collect();
    let mut child = Command::new("bash")
        .arg(&driver)
        .arg(&script)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("run bash");
    std::io::Write::write_all(&mut child.stdin.take().expect("stdin"), lines.as_bytes())
        .expect("write lines");
    let out = child.wait_with_output().expect("bash output");
    let shown = String::from_utf8_lossy(&out.stdout);
    let got: Vec<(&str, &str)> = shown
        .lines()
        .filter_map(|line| line.split_once('|'))
        .collect();
    assert_eq!(got, expected);
}

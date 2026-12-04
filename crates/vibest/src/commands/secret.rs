use std::io::{self, IsTerminal, Read};
use std::process::ExitCode;

use serde_json::{Map, Value, json};
use vibest_sock::{Method, encode_uri_component};

use crate::ask::{ask_confirm, is_interactive};
use crate::caller::{command_line, refuse_to_agent};
use crate::commands::Format;
use crate::commands::auth::read_secret;
use crate::rpc::{RpcOutcome, request_json, write_stderr_line, write_stdout_line};

const MIN_IMPORT_LENGTH: usize = 8;

#[derive(Debug, Clone, PartialEq, Eq, clap::Subcommand)]
pub enum SecretCommand {
    #[command(about = "list secret names, never values")]
    List {
        #[arg(long, value_enum, default_value_t, help = "Output format")]
        format: Format,
    },
    #[command(about = "check that secrets exist (exit 0 only when all do)")]
    Has {
        #[arg(required = true, help = "Secret names")]
        names: Vec<String>,
        #[arg(long, value_enum, default_value_t, help = "Output format")]
        format: Format,
    },
    #[command(about = "show a secret's description; --reveal prints the value")]
    Get {
        #[arg(help = NAME_HELP)]
        name: String,
        #[arg(
            long,
            help = "Print the value (the user only; refused in agent sessions)"
        )]
        reveal: bool,
    },
    #[command(about = "store a secret, read with echo off or from stdin")]
    Set {
        #[arg(help = NAME_HELP)]
        name: String,
        #[arg(long, help = "What the secret is for")]
        description: Option<String>,
    },
    #[command(name = "rm", about = "remove a secret")]
    Remove {
        #[arg(help = NAME_HELP)]
        name: String,
    },
    #[command(about = "import the values of a .env file")]
    Import {
        #[arg(help = ".env file to import")]
        file: String,
    },
    #[command(about = "print a file with stored values shown as <vibest-secret:NAME> placeholders")]
    Read {
        #[arg(help = "File to read")]
        file: String,
    },
    #[command(
        about = "write a file, replacing <vibest-secret:NAME> placeholders with stored values"
    )]
    Write {
        #[arg(help = "File to write")]
        file: String,
        #[arg(
            long,
            help = "Content with <vibest-secret:NAME> placeholders (default: stdin)"
        )]
        content: Option<String>,
    },
}

const NAME_HELP: &str =
    "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)";

pub fn run(command: &SecretCommand) -> ExitCode {
    let outcome = match command {
        SecretCommand::List { format } => list(format.is_json()),
        SecretCommand::Has { names, format } => return has(names, format.is_json()),
        SecretCommand::Get { name, reveal } => get(name, *reveal),
        SecretCommand::Set { name, description } => set(name, description.as_deref()),
        SecretCommand::Remove { name } => remove(name),
        SecretCommand::Import { file } => import(file),
        SecretCommand::Read { file } => read(file),
        SecretCommand::Write { file, content } => write(file, content.as_deref()),
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

fn call(method: Method, route: &str, body: Option<&Value>) -> Result<Value, String> {
    match request_json(method, route, body) {
        RpcOutcome::Success(response) if response.body.is_empty() => Ok(Value::Null),
        RpcOutcome::Success(response) => serde_json::from_slice(&response.body)
            .map_err(|_| "InvalidResponse: malformed JSON response".to_string()),
        RpcOutcome::ApiFailure { stderr_line } => Err(stderr_line),
    }
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn route(name: &str) -> String {
    format!("/api/secret/{}", encode_uri_component(name))
}

fn load() -> Result<Vec<Value>, String> {
    let listed = call(Method::Get, "/api/secret", None)?;
    Ok(match listed.get("data") {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    })
}

fn find<'a>(secrets: &'a [Value], name: &str) -> Option<&'a Value> {
    secrets.iter().find(|secret| text(secret, "name") == name)
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_default()
}

fn list(as_json: bool) -> Result<(), String> {
    let secrets = load()?;
    if as_json {
        write_stdout_line(&pretty(&Value::Array(secrets)));
        return Ok(());
    }
    if secrets.is_empty() {
        write_stdout_line("No secrets");
        return Ok(());
    }
    let width = secrets
        .iter()
        .map(|secret| text(secret, "name").chars().count())
        .max()
        .unwrap_or_default()
        + 2;
    for secret in &secrets {
        let name = text(secret, "name");
        write_stdout_line(format!("{name:<width$}{}", text(secret, "description")).trim_end());
    }
    Ok(())
}

fn has(names: &[String], as_json: bool) -> ExitCode {
    let secrets = match load() {
        Ok(secrets) => secrets,
        Err(message) => {
            write_stderr_line(&message);
            return ExitCode::FAILURE;
        }
    };
    let found: Vec<(&str, bool)> = names
        .iter()
        .map(|name| (name.as_str(), find(&secrets, name).is_some()))
        .collect();
    if as_json {
        let shown: Map<String, Value> = found
            .iter()
            .map(|(name, exists)| ((*name).to_string(), Value::Bool(*exists)))
            .collect();
        write_stdout_line(&pretty(&Value::Object(shown)));
    } else if let [(_, exists)] = found.as_slice() {
        write_stdout_line(&exists.to_string());
    } else {
        for (name, exists) in &found {
            write_stdout_line(&format!("{name} {exists}"));
        }
    }
    if found.iter().all(|(_, exists)| *exists) {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

fn get(name: &str, reveal: bool) -> Result<(), String> {
    if !reveal {
        let secrets = load()?;
        let found = find(&secrets, name).ok_or_else(|| missing(name))?;
        write_stdout_line(&pretty(found));
        return Ok(());
    }
    refuse_to_agent(
        "vibest secret get --reveal",
        &format!("vibest secret get {name} --reveal"),
    )?;
    let revealed = call(Method::Get, &format!("{}/value", route(name)), None)?;
    write_stdout_line(text(&revealed, "value"));
    Ok(())
}

fn missing(name: &str) -> String {
    format!(
        "Secret not found: {name}. Ask the user to run in a terminal of their own: vibest secret set {name}"
    )
}

fn read_value(name: &str) -> Result<String, String> {
    if io::stdin().is_terminal() {
        return read_secret(&format!("Value for {name}"));
    }
    let mut value = String::new();
    io::stdin()
        .read_to_string(&mut value)
        .map_err(|error| format!("Could not read the value from stdin: {error}"))?;
    let value = value.trim_end_matches(['\r', '\n']).to_string();
    if value.is_empty() {
        return Err("No value on stdin".to_string());
    }
    Ok(value)
}

fn confirmed(prompt: &str) -> bool {
    !is_interactive() || ask_confirm(prompt, false)
}

fn store(name: &str, value: &str, description: Option<&str>) -> Result<(), String> {
    let mut body = json!({ "value": value });
    if let Some(description) = description {
        body["description"] = Value::String(description.to_string());
    }
    call(Method::Put, &route(name), Some(&body)).map(|_| ())
}

fn set(name: &str, description: Option<&str>) -> Result<(), String> {
    refuse_to_agent(
        "vibest secret set",
        &command_line("vibest secret set", &[Some(name)]),
    )?;
    let exists = find(&load()?, name).is_some();
    let value = read_value(name)?;
    if exists && !confirmed(&format!("Overwrite the value of {name}?")) {
        return Err("Cancelled".to_string());
    }
    store(name, &value, description)?;
    write_stdout_line(&format!("Saved {name}"));
    Ok(())
}

fn remove(name: &str) -> Result<(), String> {
    refuse_to_agent("vibest secret rm", &format!("vibest secret rm {name}"))?;
    if !confirmed(&format!("Remove {name}?")) {
        return Err("Cancelled".to_string());
    }
    call(Method::Delete, &route(name), None)?;
    write_stdout_line(&format!("Removed {name}"));
    Ok(())
}

fn env_name(key: &str) -> String {
    key.to_ascii_lowercase().replace('_', "-")
}

fn unquote(value: &str) -> &str {
    let value = value.trim();
    ['"', '\'']
        .iter()
        .find_map(|quote| {
            value
                .strip_prefix(*quote)
                .and_then(|rest| rest.strip_suffix(*quote))
        })
        .unwrap_or(value)
}

fn parse_env(content: &str) -> Vec<(String, String)> {
    content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .filter_map(|line| {
            let line = line.strip_prefix("export ").unwrap_or(line);
            let (key, value) = line.split_once('=')?;
            Some((env_name(key.trim()), unquote(value).to_string()))
        })
        .collect()
}

fn import(file: &str) -> Result<(), String> {
    refuse_to_agent(
        "vibest secret import",
        &format!("vibest secret import {file}"),
    )?;
    let content =
        std::fs::read_to_string(file).map_err(|error| format!("Could not read {file}: {error}"))?;
    let (kept, skipped): (Vec<_>, Vec<_>) = parse_env(&content)
        .into_iter()
        .partition(|(_, value)| value.chars().count() >= MIN_IMPORT_LENGTH);
    for (name, _) in &skipped {
        write_stdout_line(&format!(
            "Skip {name} (shorter than {MIN_IMPORT_LENGTH} characters)"
        ));
    }
    if kept.is_empty() {
        write_stdout_line("Nothing to import");
        return Ok(());
    }
    for (name, _) in &kept {
        write_stdout_line(&format!("Import {name}"));
    }
    if !confirmed(&format!("Import {} secrets?", kept.len())) {
        return Err("Cancelled".to_string());
    }
    for (name, value) in &kept {
        store(name, value, None)?;
    }
    write_stdout_line(&format!("Imported {} secrets", kept.len()));
    Ok(())
}

fn absolute(file: &str) -> Result<String, String> {
    std::path::absolute(file)
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| format!("Could not resolve {file}: {error}"))
}

fn numbered(content: &str) -> String {
    let lines: Vec<&str> = content
        .strip_suffix('\n')
        .unwrap_or(content)
        .split('\n')
        .collect();
    let width = lines.len().to_string().len().max(6);
    lines
        .iter()
        .enumerate()
        .map(|(index, line)| format!("{:>width$}\t{line}", index + 1))
        .collect::<Vec<_>>()
        .join("\n")
}

fn read(file: &str) -> Result<(), String> {
    let body = json!({ "path": absolute(file)? });
    let read = call(Method::Post, "/api/secret/read", Some(&body))?;
    write_stdout_line(&numbered(text(&read, "content")));
    Ok(())
}

fn write(file: &str, content: Option<&str>) -> Result<(), String> {
    let content = match content {
        Some(content) => content.to_string(),
        None if !io::stdin().is_terminal() => {
            let mut content = String::new();
            io::stdin()
                .read_to_string(&mut content)
                .map_err(|error| format!("Could not read the content from stdin: {error}"))?;
            content
        }
        None => return Err("Provide the content with --content or on stdin".to_string()),
    };
    let body = json!({ "path": absolute(file)?, "content": content });
    let written = call(Method::Post, "/api/secret/write", Some(&body))?;
    let restored = written
        .get("restored")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    write_stdout_line(&format!("Wrote {file} ({restored} secrets restored)"));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_lines_like_cat_n() {
        assert_eq!(numbered("a\nb\n"), "     1\ta\n     2\tb");
        assert_eq!(numbered("a"), "     1\ta");
    }

    #[test]
    fn parses_env_files_into_secret_names() {
        let parsed = parse_env(
            "# comment\nexport STRIPE_KEY=\"sk_live_123\"\nEMPTY=\nDB_URL='postgres://x'\nnot a line\n",
        );
        assert_eq!(
            parsed,
            vec![
                ("stripe-key".to_string(), "sk_live_123".to_string()),
                ("empty".to_string(), String::new()),
                ("db-url".to_string(), "postgres://x".to_string()),
            ]
        );
    }
}

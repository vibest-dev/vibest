use std::io::{self, Write};
use std::os::fd::AsRawFd;
use std::process::ExitCode;

use serde_json::{Value, json};
use vibest_sock::{Method, encode_uri_component};

use crate::ask::{ask_choice, is_interactive};
use crate::caller::agent_session_from_env;
use crate::parse::Values;
use crate::rpc::{RpcOutcome, request_json, write_stderr_line, write_stdout_line};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthCommand {
    List {
        json: bool,
    },
    Login {
        target: Option<String>,
        method: Option<String>,
        answers: Vec<String>,
    },
    Logout {
        target: Option<String>,
        credential: Option<String>,
    },
    Switch {
        target: Option<String>,
        credential: Option<String>,
    },
}

pub fn from_values(sub: &str, values: &Values) -> Option<AuthCommand> {
    match sub {
        "list" => Some(AuthCommand::List {
            json: values.flag_string("format").as_deref() == Some("json"),
        }),
        "login" => Some(login_from_values(values)),
        "logout" => Some(AuthCommand::Logout {
            target: values.arg_string("target"),
            credential: values.arg_string("credential"),
        }),
        "switch" => Some(AuthCommand::Switch {
            target: values.arg_string("target"),
            credential: values.arg_string("credential"),
        }),
        _ => None,
    }
}

pub fn login_from_values(values: &Values) -> AuthCommand {
    AuthCommand::Login {
        target: values.arg_string("target"),
        method: values.flag_string("method"),
        answers: values.flag_list("answer"),
    }
}

pub fn run(command: &AuthCommand) -> ExitCode {
    let outcome = match command {
        AuthCommand::List { json } => list(*json),
        AuthCommand::Login {
            target,
            method,
            answers,
        } => login(target.as_deref(), method.as_deref(), answers),
        AuthCommand::Logout { target, credential } => {
            account(Account::Logout, target.as_deref(), credential.as_deref())
        }
        AuthCommand::Switch { target, credential } => {
            account(Account::Switch, target.as_deref(), credential.as_deref())
        }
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

fn data(value: Value) -> Vec<Value> {
    match value.get("data") {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    }
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn connections(integration: &Value) -> Vec<Value> {
    match integration.get("connections") {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    }
}

fn credentials_of(integration: &Value) -> Vec<Value> {
    connections(integration)
        .into_iter()
        .filter(|connection| text(connection, "type") == "credential")
        .collect()
}

fn load_integrations() -> Result<Vec<Value>, String> {
    call(Method::Get, "/api/integration", None).map(data)
}

fn require_interactive(message: &str) -> Result<(), String> {
    if is_interactive() {
        Ok(())
    } else {
        Err(message.to_string())
    }
}

fn resolve_integration(integrations: &[Value], target: &str) -> Result<Value, String> {
    let normalized = target.trim_end_matches('/');
    if let Some(found) = integrations
        .iter()
        .find(|integration| text(integration, "id") == normalized)
    {
        return Ok(found.clone());
    }
    let matches: Vec<&Value> = integrations
        .iter()
        .filter(|integration| text(integration, "name").eq_ignore_ascii_case(normalized))
        .collect();
    match matches.as_slice() {
        [one] => Ok((*one).clone()),
        [] => Err(format!("Integration not found: {target}")),
        many => Err(format!(
            "Integration name \"{target}\" is ambiguous: {}",
            many.iter()
                .map(|integration| text(integration, "id"))
                .collect::<Vec<_>>()
                .join(", ")
        )),
    }
}

fn list(as_json: bool) -> Result<(), String> {
    let integrations = load_integrations()?;
    if as_json {
        let shown: Vec<Value> = integrations
            .iter()
            .map(|integration| {
                json!({
                    "id": integration["id"],
                    "name": integration["name"],
                    "methods": integration["methods"],
                    "connections": integration["connections"],
                })
            })
            .collect();
        write_stdout_line(&pretty(&Value::Array(shown)));
        return Ok(());
    }
    let rows: Vec<(String, String, &str)> = integrations
        .iter()
        .flat_map(|integration| {
            let name = text(integration, "name").to_string();
            let found = connections(integration);
            if found.is_empty() {
                return vec![(name, text(integration, "id").to_string(), "not connected")];
            }
            found
                .into_iter()
                .map(|connection| {
                    let stored = text(&connection, "type") == "credential";
                    let source =
                        text(&connection, if stored { "label" } else { "name" }).to_string();
                    (
                        name.clone(),
                        source,
                        if stored { "stored" } else { "environment" },
                    )
                })
                .collect()
        })
        .collect();
    if rows.is_empty() {
        write_stdout_line("No integrations");
        return Ok(());
    }
    let width = rows
        .iter()
        .map(|(name, _, _)| name.chars().count())
        .max()
        .unwrap_or_default()
        + 2;
    for (name, source, kind) in rows {
        write_stdout_line(&format!("{name:<width$}{source:<28}{kind}"));
    }
    Ok(())
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_default()
}

fn agent_login_refusal(target: Option<&str>) -> String {
    let run = target.map_or_else(
        || "vibest auth login".to_string(),
        |target| format!("vibest auth login {target}"),
    );
    format!(
        "Forbidden: vibest auth login is for the user, and agents never handle secret values.\nTell the user to run this in a terminal of their own:\n  {run}"
    )
}

fn login(target: Option<&str>, method: Option<&str>, answers: &[String]) -> Result<(), String> {
    if agent_session_from_env().is_some() {
        return Err(agent_login_refusal(target));
    }
    if target.is_none() {
        require_interactive(
            "Pass an integration ID or name when running without an interactive terminal",
        )?;
    }
    write_stdout_line("Connect an integration");
    let integrations = load_integrations()?;
    let integration = match target {
        Some(target) => resolve_integration(&integrations, target)?,
        None => pick_login_integration(&integrations)?,
    };
    let name = text(&integration, "name").to_string();
    let chosen = choose_method(&integration, &name, method)?;
    if let Some(answer) = answers.first() {
        return Err(match answer.find('=') {
            Some(index) if index > 0 => format!("Unknown form field: {}", &answer[..index]),
            _ => "Expected --answer key=value".to_string(),
        });
    }
    if text(&chosen, "type") == "oauth" {
        return login_oauth(&integration, &name);
    }
    require_interactive("API key input requires an interactive terminal")?;
    let prompt = chosen
        .get("label")
        .and_then(Value::as_str)
        .map_or_else(|| format!("Enter your {name} API key"), str::to_string);
    let key = read_secret(&prompt)?;
    write_stdout_line("Saving credential...");
    let route = format!(
        "/api/integration/{}/connect/key",
        encode_uri_component(text(&integration, "id"))
    );
    call(Method::Post, &route, Some(&json!({ "key": key }))).inspect_err(|_| {
        write_stderr_line("Authentication failed");
    })?;
    write_stdout_line(&format!("Connected to {name}"));
    write_stdout_line("Done");
    Ok(())
}

fn method_name(method: &Value) -> &str {
    method
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or_else(|| text(method, "type"))
}

fn choose_method(integration: &Value, name: &str, wanted: Option<&str>) -> Result<Value, String> {
    let methods: Vec<Value> = match integration.get("methods") {
        Some(Value::Array(items)) => items
            .iter()
            .filter(|item| matches!(text(item, "type"), "key" | "oauth"))
            .cloned()
            .collect(),
        _ => Vec::new(),
    };
    if methods.is_empty() {
        return Err(format!("{name} has no interactive login methods"));
    }
    if let Some(wanted) = wanted {
        return methods
            .iter()
            .find(|method| {
                text(method, "type").eq_ignore_ascii_case(wanted)
                    || method_name(method).eq_ignore_ascii_case(wanted)
            })
            .cloned()
            .ok_or_else(|| {
                let available: Vec<&str> = methods.iter().map(|m| text(m, "type")).collect();
                format!(
                    "Authentication method not found: {wanted}. Available: {}",
                    available.join(", ")
                )
            });
    }
    if let [only] = methods.as_slice() {
        return Ok(only.clone());
    }
    require_interactive("Pass --method when running without an interactive terminal")?;
    let labels: Vec<String> = methods.iter().map(|m| method_name(m).to_string()).collect();
    let picked = ask_choice("Select login method", &labels).ok_or("Cancelled")?;
    Ok(methods[picked].clone())
}

fn open_in_browser(url: &str) {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let _ = std::process::Command::new(opener)
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
}

fn pasted_lines() -> std::sync::mpsc::Receiver<String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in io::stdin().lines() {
            let Ok(line) = line else { break };
            let line = line.trim().to_string();
            if !line.is_empty() && sender.send(line).is_err() {
                break;
            }
        }
    });
    receiver
}

fn login_oauth(integration: &Value, name: &str) -> Result<(), String> {
    let route = format!(
        "/api/integration/{}/connect/oauth",
        encode_uri_component(text(integration, "id"))
    );
    let attempt = call(Method::Post, &route, None)?;
    let url = text(&attempt, "url");
    write_stdout_line(&format!("Go to: {url}"));
    write_stdout_line(text(&attempt, "instructions"));
    if is_interactive() {
        open_in_browser(url);
    }
    let attempt_route = format!(
        "{route}/{}",
        encode_uri_component(text(&attempt, "attemptID"))
    );
    let pasted = pasted_lines();
    loop {
        if let Ok(code) = pasted.try_recv()
            && let Err(message) = call(
                Method::Post,
                &format!("{attempt_route}/complete"),
                Some(&json!({ "code": code })),
            )
        {
            write_stderr_line(&message);
        }
        let status = call(Method::Get, &attempt_route, None)?;
        match text(&status, "status") {
            "complete" => {
                write_stdout_line(&format!("Connected to {name}"));
                write_stdout_line("Done");
                return Ok(());
            }
            "failed" => {
                return Err(format!(
                    "Authentication failed: {}",
                    text(&status, "message")
                ));
            }
            "expired" => return Err("Authentication expired".to_string()),
            _ => std::thread::sleep(std::time::Duration::from_millis(300)),
        }
    }
}

fn pick_login_integration(integrations: &[Value]) -> Result<Value, String> {
    let choices: Vec<&Value> = integrations
        .iter()
        .filter(|integration| match integration.get("methods") {
            Some(Value::Array(items)) => items.iter().any(|item| text(item, "type") != "env"),
            _ => false,
        })
        .collect();
    if choices.is_empty() {
        return Err("No authentication integrations are available".to_string());
    }
    let labels: Vec<String> = choices
        .iter()
        .map(|integration| text(integration, "name").to_string())
        .collect();
    let picked = ask_choice("Select integration", &labels).ok_or("Cancelled")?;
    Ok(choices[picked].clone())
}

fn read_secret(prompt: &str) -> Result<String, String> {
    let fd = io::stdin().as_raw_fd();
    let mut original = std::mem::MaybeUninit::<libc::termios>::uninit();
    let saved = unsafe { libc::tcgetattr(fd, original.as_mut_ptr()) } == 0;
    let original = unsafe { original.assume_init() };
    if saved {
        let mut hidden = original;
        hidden.c_lflag &= !libc::ECHO;
        unsafe { libc::tcsetattr(fd, libc::TCSANOW, &hidden) };
    }
    let mut line = String::new();
    let read = loop {
        print!("{prompt}: ");
        let _ = io::stdout().flush();
        line.clear();
        let read = io::stdin().read_line(&mut line);
        println!();
        match read {
            Ok(0) | Err(_) => break None,
            Ok(_) if line.trim_end_matches(['\r', '\n']).is_empty() => {
                write_stderr_line("Required");
            }
            Ok(_) => break Some(line.trim_end_matches(['\r', '\n']).to_string()),
        }
    };
    if saved {
        unsafe { libc::tcsetattr(fd, libc::TCSANOW, &original) };
    }
    read.ok_or_else(|| "Cancelled".to_string())
}

#[derive(Clone, Copy)]
enum Account {
    Logout,
    Switch,
}

fn account(kind: Account, target: Option<&str>, credential: Option<&str>) -> Result<(), String> {
    let interactive_needed =
        "Pass an integration ID or name when running without an interactive terminal";
    if target.is_none() {
        require_interactive(interactive_needed)?;
    }
    if credential.is_none() {
        require_interactive(
            "Pass a credential ID or label when running without an interactive terminal",
        )?;
    }
    let (intro, action, working, done, failed) = match kind {
        Account::Logout => (
            "Log out of an account",
            "log out",
            "Removing credential...",
            "Removed account from",
            "Failed to remove credential",
        ),
        Account::Switch => (
            "Switch account",
            "switch to",
            "Switching account...",
            "Switched account for",
            "Failed to switch account",
        ),
    };
    write_stdout_line(intro);
    let integrations = load_integrations()?;
    let integration = match target {
        Some(target) => resolve_integration(&integrations, target)?,
        None => pick_stored_integration(&integrations)?,
    };
    let credential_id = choose_credential(&integration, kind, action, credential)?;
    write_stdout_line(working);
    let encoded = encode_uri_component(&credential_id);
    let result = match kind {
        Account::Logout => call(Method::Delete, &format!("/api/credential/{encoded}"), None),
        Account::Switch => call(
            Method::Post,
            &format!("/api/credential/{encoded}/activate"),
            None,
        ),
    };
    result.inspect_err(|_| {
        write_stderr_line(failed);
    })?;
    write_stdout_line(&format!("{done} {}", text(&integration, "name")));
    write_stdout_line("Done");
    Ok(())
}

fn pick_stored_integration(integrations: &[Value]) -> Result<Value, String> {
    let configured: Vec<&Value> = integrations
        .iter()
        .filter(|integration| !credentials_of(integration).is_empty())
        .collect();
    if configured.is_empty() {
        return Err("No stored credentials found".to_string());
    }
    let labels: Vec<String> = configured
        .iter()
        .map(|integration| {
            let accounts: Vec<String> = credentials_of(integration)
                .iter()
                .map(|credential| text(credential, "label").to_string())
                .collect();
            format!("{} ({})", text(integration, "name"), accounts.join(", "))
        })
        .collect();
    let picked = ask_choice("Select integration", &labels).ok_or("Cancelled")?;
    Ok(configured[picked].clone())
}

fn choose_credential(
    integration: &Value,
    kind: Account,
    action: &str,
    target: Option<&str>,
) -> Result<String, String> {
    let name = text(integration, "name");
    let credentials = credentials_of(integration);
    if credentials.is_empty() {
        let environment: Vec<String> = connections(integration)
            .iter()
            .filter(|connection| text(connection, "type") == "env")
            .map(|connection| text(connection, "name").to_string())
            .collect();
        if !environment.is_empty() && matches!(kind, Account::Logout) {
            return Err(format!(
                "{name} is authenticated through {}; unset the environment variable to disconnect",
                environment.join(", ")
            ));
        }
        return Err(format!("No stored credentials for {name}"));
    }
    if let Some(target) = target {
        if let Some(found) = credentials
            .iter()
            .find(|credential| text(credential, "id") == target)
        {
            return Ok(text(found, "id").to_string());
        }
        let matches: Vec<&Value> = credentials
            .iter()
            .filter(|credential| text(credential, "label").to_lowercase() == target.to_lowercase())
            .collect();
        return match matches.as_slice() {
            [one] => Ok(text(one, "id").to_string()),
            [] => Err(format!("Credential not found for {name}: {target}")),
            many => Err(format!(
                "Credential label \"{target}\" is ambiguous. Use an ID: {}",
                many.iter()
                    .map(|credential| text(credential, "id"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )),
        };
    }
    let labels: Vec<String> = credentials
        .iter()
        .enumerate()
        .map(|(index, credential)| {
            let label = text(credential, "label");
            let id = text(credential, "id");
            if index == 0 {
                format!("{label} (active) {id}")
            } else {
                format!("{label} {id}")
            }
        })
        .collect();
    let picked =
        ask_choice(&format!("Select {name} account to {action}"), &labels).ok_or("Cancelled")?;
    Ok(text(&credentials[picked], "id").to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn integration(id: &str, name: &str) -> Value {
        json!({ "id": id, "name": name, "methods": [], "connections": [] })
    }

    #[test]
    fn resolves_integrations_by_id_then_unique_name() {
        let list = [
            integration("typesafe-ai", "Typesafe"),
            integration("a", "Same"),
            integration("b", "Same"),
        ];
        assert_eq!(
            text(&resolve_integration(&list, "typesafe-ai/").unwrap(), "id"),
            "typesafe-ai"
        );
        assert_eq!(
            text(&resolve_integration(&list, "typesafe").unwrap(), "id"),
            "typesafe-ai"
        );
        assert_eq!(
            resolve_integration(&list, "same").unwrap_err(),
            "Integration name \"same\" is ambiguous: a, b"
        );
        assert_eq!(
            resolve_integration(&list, "x").unwrap_err(),
            "Integration not found: x"
        );
    }
}

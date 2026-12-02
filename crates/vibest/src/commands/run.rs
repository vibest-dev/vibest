use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::process::ExitCode;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Map, Value};
use uuid::Uuid;
use vibest_api::{ApiError, Client};
use vibest_api_types::{
    HarnessListResponse, PingResult, SessionSpawnRequest, SessionSpawnRequestFilesItem,
    SessionSpawnRequestFromItem, SessionSpawnRequestToItem, SessionSpawnRequestWithItem,
    SessionSpawnResponse, capabilities, endpoints,
};

use crate::caller::{CallerContext, agent_session_from_env};
use crate::commands::non_empty_machine;
use crate::parse::Values;
use crate::rpc::{
    DispatchOutcome, await_daemon_ping_async, block_on, connect_api_async, dispatch_api_error,
    dispatch_connect_error, ping_has_capability, ping_matches_protocol, write_json_line,
    write_stderr_line,
};

pub const FILE_CAP: u64 = 10 * 1024 * 1024;

const NO_CALLING_SESSION: &str = "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal";
const NO_SPAWN_RUNTIME: &str =
    "LaunchFailed: this vibestd does not take --runtime on vibest run; run vibest update";
const NO_REMOTE_SPAWN_PROJECT: &str =
    "LaunchFailed: this vibestd does not take --project on vibest run; run vibest update";
const NO_SPAWN_TASK: &str =
    "LaunchFailed: this vibestd does not take --task on vibest run; run vibest update";
const NO_SPAWN_FILES: &str =
    "LaunchFailed: this vibestd does not take --file on vibest run; run vibest update";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunCommand {
    pub harness: Option<String>,
    pub prompt: String,
    pub title: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub env: Option<BTreeMap<String, String>>,
    pub share: Option<String>,
    pub runtime: Option<String>,
    pub machine: Option<String>,
    pub project: Option<String>,
    pub agent: String,
    pub files: Vec<String>,
    pub from: Vec<String>,
    pub to: Vec<String>,
    pub with: Vec<String>,
    pub task: Option<String>,
    pub session: Option<String>,
}

pub fn from_values(values: &Values) -> Option<RunCommand> {
    let mut words = values.arg_list("harness and prompt");
    let (harness, prompt) = match words.len() {
        1 => (None, words.remove(0)),
        2 => {
            let prompt = words.remove(1);
            let harness = words.remove(0);
            (Some(harness), prompt)
        }
        _ => return None,
    };

    let raw_env = values.flag_list("env");
    let env = if raw_env.is_empty() {
        None
    } else {
        let mut map = BTreeMap::new();
        for item in raw_env {
            let (key, value) = item.split_once('=')?;
            map.insert(key.to_string(), value.to_string());
        }
        Some(map)
    };

    Some(RunCommand {
        harness,
        prompt,
        title: values.flag_string("title"),
        provider: values.flag_string("provider"),
        model: values.flag_string("model"),
        env,
        share: values.flag_string("share"),
        runtime: values.flag_string("runtime"),
        machine: non_empty_machine(values)?,
        project: values.flag_string("project"),
        agent: values.flag_string("agent")?,
        files: values.flag_list("file"),
        from: values.flag_list("from"),
        to: values.flag_list("to"),
        with: values.flag_list("with"),
        task: values.flag_string("task"),
        session: values.flag_string("session"),
    })
}

fn is_js_whitespace(ch: char) -> bool {
    ch.is_whitespace() || ch == '\u{FEFF}'
}

fn is_empty_prompt(text: &str) -> bool {
    text.trim_matches(is_js_whitespace).is_empty()
}

fn is_single_word(text: &str) -> bool {
    !text.is_empty() && !text.chars().any(is_js_whitespace)
}

fn resolve_lexical_path(cwd: &Path, raw: &str) -> PathBuf {
    let candidate = if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        cwd.join(raw)
    };
    let mut out = PathBuf::new();
    for component in candidate.components() {
        match component {
            Component::Prefix(prefix) => out.push(prefix.as_os_str()),
            Component::RootDir => out.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(part) => out.push(part),
        }
    }
    out
}

pub fn read_attachments(
    cwd: &Path,
    files: &[String],
) -> Result<Vec<SessionSpawnRequestFilesItem>, String> {
    let mut out = Vec::with_capacity(files.len());
    for file in files {
        let resolved = resolve_lexical_path(cwd, file);
        let metadata = fs::metadata(&resolved)
            .map_err(|error| format!("FileInput: cannot read --file {file}: {error}"))?;
        if !metadata.is_file() {
            return Err(format!("FileInput: --file {file} is not a regular file"));
        }
        if metadata.len() > FILE_CAP {
            return Err(format!("FileInput: --file {file} is larger than 10 MiB"));
        }
        let bytes = fs::read(&resolved)
            .map_err(|error| format!("FileInput: cannot read --file {file}: {error}"))?;
        let name = resolved
            .file_name()
            .map(|part| part.to_string_lossy().into_owned())
            .unwrap_or_default();
        out.push(SessionSpawnRequestFilesItem {
            name,
            content: STANDARD.encode(&bytes),
        });
    }
    Ok(out)
}

fn build_spawn_request(
    command: &RunCommand,
    prompt: &str,
    files: &[SessionSpawnRequestFilesItem],
    request_id: Option<String>,
    caller_env: BTreeMap<String, String>,
) -> SessionSpawnRequest {
    SessionSpawnRequest {
        name: command.title.clone(),
        prompt: prompt.to_string(),
        harness: command.harness.clone(),
        provider: command.provider.clone(),
        model: command.model.clone(),
        env: command.env.clone(),
        agent: command.agent.clone(),
        caller_env,
        runtime_session: command.session.clone(),
        share: command.share.clone(),
        runtime: command.runtime.clone(),
        request: request_id,
        machine: command.machine.clone(),
        project: command.project.clone(),
        files: (!files.is_empty()).then(|| files.to_vec()),
        from: (!command.from.is_empty()).then(|| {
            command
                .from
                .iter()
                .map(|id| SessionSpawnRequestFromItem {
                    id: id.clone(),
                    machine: None,
                })
                .collect()
        }),
        to: (!command.to.is_empty()).then(|| {
            command
                .to
                .iter()
                .map(|id| SessionSpawnRequestToItem {
                    id: id.clone(),
                    machine: None,
                })
                .collect()
        }),
        with: (!command.with.is_empty()).then(|| {
            command
                .with
                .iter()
                .map(|id| SessionSpawnRequestWithItem {
                    id: id.clone(),
                    machine: None,
                })
                .collect()
        }),
        task: command.task.clone(),
    }
}

fn format_spawn_output(spawned: &SessionSpawnResponse) -> Value {
    let mut out = Map::with_capacity(2);
    out.insert("id".to_string(), Value::String(spawned.id.clone()));
    if let Some(ref machine) = spawned.machine {
        out.insert("machine".to_string(), Value::String(machine.clone()));
    }
    Value::Object(out)
}

enum SpawnAttemptError {
    Api(ApiError),
    Validation(String),
}

async fn attempt_spawn(
    client: &Client,
    ping: &PingResult,
    command: &RunCommand,
    prompt: &str,
    attachments: &[SessionSpawnRequestFilesItem],
    request_id: Option<String>,
    caller_env: &BTreeMap<String, String>,
) -> Result<SessionSpawnResponse, SpawnAttemptError> {
    if command.runtime.is_some() && !ping_has_capability(ping, capabilities::SPAWN_RUNTIME) {
        return Err(SpawnAttemptError::Validation(NO_SPAWN_RUNTIME.to_string()));
    }
    if command.project.is_some() && !ping_has_capability(ping, capabilities::REMOTE_SPAWN_PROJECT) {
        return Err(SpawnAttemptError::Validation(
            NO_REMOTE_SPAWN_PROJECT.to_string(),
        ));
    }
    if command.task.is_some() && !ping_has_capability(ping, capabilities::SPAWN_TASK) {
        return Err(SpawnAttemptError::Validation(NO_SPAWN_TASK.to_string()));
    }
    if !attachments.is_empty() && !ping_has_capability(ping, capabilities::SPAWN_FILES) {
        return Err(SpawnAttemptError::Validation(NO_SPAWN_FILES.to_string()));
    }

    if command.harness.is_none() && is_single_word(prompt) {
        let choices: HarnessListResponse = client
            .get_json(endpoints::HARNESS_LIST.path)
            .await
            .map_err(SpawnAttemptError::Api)?;
        if choices.iter().any(|choice| choice.harness == prompt) {
            return Err(SpawnAttemptError::Validation(format!(
                "EmptyInput: the prompt is missing: {prompt} is a harness; give the prompt after it"
            )));
        }
    }

    let payload = build_spawn_request(command, prompt, attachments, request_id, caller_env.clone());
    client
        .post_json(endpoints::SESSION_SPAWN.path, &payload)
        .await
        .map_err(SpawnAttemptError::Api)
}

async fn execute_run_async(
    caller: &CallerContext,
    command: &RunCommand,
    prompt: &str,
    attachments: &[SessionSpawnRequestFilesItem],
) -> DispatchOutcome {
    let (client, ping) = match connect_api_async(caller).await {
        Ok(pair) => pair,
        Err(error) => return dispatch_connect_error(error),
    };

    let request_id = Uuid::new_v4().to_string();
    let caller_env: BTreeMap<String, String> = env::vars().collect();
    let known = ping_has_capability(&ping, capabilities::REQUESTS);

    let first = attempt_spawn(
        &client,
        &ping,
        command,
        prompt,
        attachments,
        known.then(|| request_id.clone()),
        &caller_env,
    )
    .await;

    let final_result = match first {
        Ok(spawned) => Ok(spawned),
        Err(SpawnAttemptError::Validation(message)) => Err(SpawnAttemptError::Validation(message)),
        Err(SpawnAttemptError::Api(first_error))
            if known && matches!(first_error, ApiError::Http(_)) =>
        {
            let Some(retry_ping) = await_daemon_ping_async(&client).await else {
                return dispatch_api_error(first_error);
            };
            if !ping_matches_protocol(&retry_ping) {
                return DispatchOutcome::FallbackToBun;
            }
            if !ping_has_capability(&retry_ping, capabilities::REQUESTS) {
                return dispatch_api_error(first_error);
            }
            attempt_spawn(
                &client,
                &retry_ping,
                command,
                prompt,
                attachments,
                Some(request_id),
                &caller_env,
            )
            .await
        }
        Err(other) => Err(other),
    };

    match final_result {
        Ok(spawned) => {
            let output = format_spawn_output(&spawned);
            match write_json_line(&output) {
                Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
                None => {
                    write_stderr_line("InvalidResponse: failed to encode output");
                    DispatchOutcome::Exit(ExitCode::FAILURE)
                }
            }
        }
        Err(SpawnAttemptError::Validation(message)) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
        Err(SpawnAttemptError::Api(error)) => dispatch_api_error(error),
    }
}

pub fn run(command: &RunCommand) -> DispatchOutcome {
    if agent_session_from_env().is_none() {
        write_stderr_line(NO_CALLING_SESSION);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let (prompt, raw_stdin) = if command.prompt == "-" {
        let mut bytes = Vec::new();
        if let Err(error) = io::stdin().read_to_end(&mut bytes) {
            write_stderr_line(&format!("InputError: {error}"));
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
        let decoded = String::from_utf8_lossy(&bytes).into_owned();
        (decoded, Some(bytes))
    } else {
        (command.prompt.clone(), None)
    };

    if is_empty_prompt(&prompt) {
        write_stderr_line("EmptyInput: the prompt is empty");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let Ok(cwd) = env::current_dir() else {
        return match raw_stdin {
            Some(bytes) => DispatchOutcome::FallbackToBunWithStdin(bytes),
            None => DispatchOutcome::FallbackToBun,
        };
    };

    let attachments = match read_attachments(&cwd, &command.files) {
        Ok(files) => files,
        Err(message) => {
            write_stderr_line(&message);
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
    };

    let Some(caller) = CallerContext::from_env() else {
        return match raw_stdin {
            Some(bytes) => DispatchOutcome::FallbackToBunWithStdin(bytes),
            None => DispatchOutcome::FallbackToBun,
        };
    };

    let outcome = block_on(execute_run_async(&caller, command, &prompt, &attachments));
    match (outcome, raw_stdin) {
        (DispatchOutcome::FallbackToBun, Some(bytes)) => {
            DispatchOutcome::FallbackToBunWithStdin(bytes)
        }
        (other, _) => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<RunCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("run");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::Run(cmd) => Some(*cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_run_handles_harness_prompt_and_all_flags() {
        let single = parse(&["fix the bug"]).expect("parse single");
        assert_eq!(single.harness, None);
        assert_eq!(single.prompt, "fix the bug");
        assert_eq!(single.agent, "general");
        assert_eq!(single.env, None);

        let argv: Vec<&str> = "claude --title Bug --provider anthropic --model opus --env FOO=bar --env=BAZ=a=b --share ses_1 --runtime hc --machine mini --project prj_12345678 --agent reviewer --file a.txt --file=b.txt --from ses_a --to ses_b --with ses_c --task T-1 --session rt_1 -- -prompt"
            .split(' ')
            .collect();
        let full = parse(&argv).expect("parse full");
        assert_eq!(full.harness.as_deref(), Some("claude"));
        assert_eq!(full.prompt, "-prompt");
        assert_eq!(full.title.as_deref(), Some("Bug"));
        assert_eq!(full.provider.as_deref(), Some("anthropic"));
        assert_eq!(full.model.as_deref(), Some("opus"));
        assert_eq!(
            full.env,
            Some(BTreeMap::from([
                ("BAZ".to_string(), "a=b".to_string()),
                ("FOO".to_string(), "bar".to_string()),
            ]))
        );
        assert_eq!(full.share.as_deref(), Some("ses_1"));
        assert_eq!(full.runtime.as_deref(), Some("hc"));
        assert_eq!(full.machine.as_deref(), Some("mini"));
        assert_eq!(full.project.as_deref(), Some("prj_12345678"));
        assert_eq!(full.agent, "reviewer");
        assert_eq!(full.files, vec!["a.txt", "b.txt"]);
        assert_eq!(full.from, vec!["ses_a"]);
        assert_eq!(full.to, vec!["ses_b"]);
        assert_eq!(full.with, vec!["ses_c"]);
        assert_eq!(full.task.as_deref(), Some("T-1"));
        assert_eq!(full.session.as_deref(), Some("rt_1"));

        assert_eq!(parse(&[]), None);
        assert_eq!(parse(&["a", "b", "c"]), None);
        assert_eq!(parse(&["--env", "bad", "hi"]), None);
    }

    #[test]
    fn format_spawn_output_matches_typescript_key_order() {
        let local = SessionSpawnResponse {
            id: "ses_1".to_string(),
            machine: None,
            harness: "claude".to_string(),
            provider: None,
            model: None,
            decided_by: BTreeMap::new(),
            trace: Vec::new(),
            notes: None,
        };
        assert_eq!(
            serde_json::to_string(&format_spawn_output(&local)).expect("json"),
            r#"{"id":"ses_1"}"#
        );

        let remote = SessionSpawnResponse {
            machine: Some("mini".to_string()),
            ..local
        };
        assert_eq!(
            serde_json::to_string(&format_spawn_output(&remote)).expect("json"),
            r#"{"id":"ses_1","machine":"mini"}"#
        );
    }
}

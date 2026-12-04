use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::Path;
use std::process::ExitCode;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use vibest_api::Client;
use vibest_api_types::{
    HarnessListResponse, PingResult, SessionSpawnRequest, SessionSpawnRequestFilesItem,
    SessionSpawnRequestFromItem, SessionSpawnRequestToItem, SessionSpawnRequestWithItem,
    SessionSpawnResponse, capabilities, endpoints,
};

use crate::caller::{CallerContext, agent_session_from_env};
use crate::commands::{is_js_whitespace, read_text_input, resolve_lexical_path};
use crate::rpc::{
    RequestedFailure, block_on, ping_has_capability, with_requested_async, write_serialized_json,
    write_stderr_line,
};

pub const FILE_CAP: u64 = 10 * 1024 * 1024;

const NO_CALLING_SESSION: &str = "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal";
const NO_SPAWN_RUNTIME: &str =
    "LaunchFailed: this vibestd does not take --runtime on vibest run; run vibest update";
const NO_REMOTE_SPAWN_PROJECT: &str =
    "LaunchFailed: this vibestd does not take --project on vibest run; run vibest update";
const NO_SPAWN_ISSUE: &str =
    "LaunchFailed: this vibestd does not take --issue on vibest run; run vibest update";
const NO_SPAWN_FILES: &str =
    "LaunchFailed: this vibestd does not take --file on vibest run; run vibest update";

#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct RunCommand {
    #[arg(
        required = true,
        num_args = 1..=2,
        value_name = "[<harness>] <prompt>",
        help = "The harness, then the prompt. Leave the harness out to use your harness, provider and model. Name a harness to switch; then leave --provider and --model out for that harness's default. The prompt is literal text, or - for stdin. Put -- before a prompt that starts with -"
    )]
    pub words: Vec<String>,
    #[arg(
        long,
        help = "A few words for what the agent does: its pane title, and the line its results show. Default: the start of the task"
    )]
    pub title: Option<String>,
    #[arg(
        long,
        help = "The provider. With the harness left out, leave this out to use the caller's provider. With a harness named, leave it out for that harness's default. A harness with no provider option refuses it"
    )]
    pub provider: Option<String>,
    #[arg(
        long,
        help = "The model. With the harness left out, leave this out to use the caller's model. With a harness named, leave it out for that harness's default. See vibest harness models"
    )]
    pub model: Option<String>,
    #[arg(
        long = "env",
        value_name = "KEY=VALUE",
        value_parser = parse_env,
        help = "KEY=VALUE for the harness. Not saved: pass it again when the session opens a new terminal"
    )]
    pub envs: Vec<(String, String)>,
    #[arg(
        long,
        help = "A session id (ses_…), or a unique prefix of one. Run in its directory, on its runtime and machine, in a pane split from its pane, instead of a new worktree. The directory goes when the last live session in it is archived"
    )]
    pub share: Option<String>,
    #[arg(
        long,
        help = "The terminal runtime for this session. Default: the --share session's, otherwise its parent's"
    )]
    pub runtime: Option<String>,
    #[arg(
        long,
        help = "Run it on another machine (vibest machine ls), in that machine's checkout of this repository at this commit. Results come to this project's session, or stay for vibest result <id> --machine <machine> when there is none"
    )]
    pub machine: Option<String>,
    #[arg(
        long,
        help = "With --machine: the project of that machine to run in, by its id (or a unique prefix of at least 8 characters) or its folder name; it must still hold this project's repositories at these commits. Needed when that machine has several such projects"
    )]
    pub project: Option<String>,
    #[arg(
        long,
        default_value = "general",
        help = "The agent definition: its system prompt and tool rules. An unknown id lists the registered ones"
    )]
    pub agent: String,
    #[arg(
        long = "file",
        help = "Attach this file. It is copied into the project folder for the new session, and the task's message names the copy in an <attachment> tag, outside the task text. Repeat for each file. A file over 10 MiB, or one that cannot be read, refuses the run"
    )]
    pub files: Vec<String>,
    #[arg(
        long,
        help = "Allow this session to send messages to the new session. Repeat for each session"
    )]
    pub from: Vec<String>,
    #[arg(
        long,
        help = "Allow the new session to send messages to this session. Repeat for each session"
    )]
    pub to: Vec<String>,
    #[arg(
        long,
        help = "Allow bidirectional messages between this session and the new session. Repeat for each session"
    )]
    pub with: Vec<String>,
    #[arg(
        long,
        help = "A project issue (1, I-1 or an iss_ id prefix) the new session works on: it is linked to the issue, sees it in its session facts, and gets VIBEST_ISSUE_ID"
    )]
    pub issue: Option<String>,
    #[arg(long, help = crate::commands::default::SESSION_HELP)]
    pub session: Option<String>,
}

fn parse_env(raw: &str) -> Result<(String, String), String> {
    raw.split_once('=')
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .ok_or_else(|| format!("expected KEY=VALUE, got {raw}"))
}

impl RunCommand {
    pub fn harness(&self) -> Option<&String> {
        (self.words.len() == 2).then(|| &self.words[0])
    }

    pub fn prompt(&self) -> &str {
        self.words.last().map(String::as_str).unwrap_or_default()
    }

    pub fn env(&self) -> Option<BTreeMap<String, String>> {
        (!self.envs.is_empty()).then(|| self.envs.iter().cloned().collect())
    }
}

fn is_single_word(text: &str) -> bool {
    !text.is_empty() && !text.chars().any(is_js_whitespace)
}

fn map_non_empty<T>(items: &[String], map: impl Fn(String) -> T) -> Option<Vec<T>> {
    (!items.is_empty()).then(|| items.iter().cloned().map(map).collect())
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
        harness: command.harness().cloned(),
        provider: command.provider.clone(),
        model: command.model.clone(),
        env: command.env(),
        agent: command.agent.clone(),
        caller_env,
        runtime_session: command.session.clone(),
        share: command.share.clone(),
        runtime: command.runtime.clone(),
        request: request_id,
        machine: command.machine.clone(),
        project: command.project.clone(),
        files: (!files.is_empty()).then(|| files.to_vec()),
        from: map_non_empty(&command.from, |id| SessionSpawnRequestFromItem {
            id,
            machine: None,
        }),
        to: map_non_empty(&command.to, |id| SessionSpawnRequestToItem {
            id,
            machine: None,
        }),
        with: map_non_empty(&command.with, |id| SessionSpawnRequestWithItem {
            id,
            machine: None,
        }),
        issue: command.issue.clone(),
    }
}

#[derive(Serialize)]
struct SpawnOutput<'a> {
    id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    machine: Option<&'a str>,
}

fn spawn_output(spawned: &SessionSpawnResponse) -> SpawnOutput<'_> {
    SpawnOutput {
        id: &spawned.id,
        machine: spawned.machine.as_deref(),
    }
}

async fn attempt_spawn(
    client: &Client,
    ping: &PingResult,
    command: &RunCommand,
    prompt: &str,
    attachments: &[SessionSpawnRequestFilesItem],
    request_id: Option<String>,
    caller_env: &BTreeMap<String, String>,
) -> Result<SessionSpawnResponse, RequestedFailure> {
    if command.runtime.is_some() && !ping_has_capability(ping, capabilities::SPAWN_RUNTIME) {
        return Err(RequestedFailure::Validation(NO_SPAWN_RUNTIME.to_string()));
    }
    if command.project.is_some() && !ping_has_capability(ping, capabilities::REMOTE_SPAWN_PROJECT) {
        return Err(RequestedFailure::Validation(
            NO_REMOTE_SPAWN_PROJECT.to_string(),
        ));
    }
    if command.issue.is_some() && !ping_has_capability(ping, capabilities::SPAWN_ISSUE) {
        return Err(RequestedFailure::Validation(NO_SPAWN_ISSUE.to_string()));
    }
    if !attachments.is_empty() && !ping_has_capability(ping, capabilities::SPAWN_FILES) {
        return Err(RequestedFailure::Validation(NO_SPAWN_FILES.to_string()));
    }

    if command.harness().is_none() && is_single_word(prompt) {
        let choices: HarnessListResponse = client
            .get_json(endpoints::HARNESS_LIST.path)
            .await
            .map_err(RequestedFailure::Api)?;
        if choices.iter().any(|choice| choice.harness == prompt) {
            return Err(RequestedFailure::Validation(format!(
                "EmptyInput: the prompt is missing: {prompt} is a harness; give the prompt after it"
            )));
        }
    }

    let payload = build_spawn_request(command, prompt, attachments, request_id, caller_env.clone());
    client
        .without_timeout()
        .post_json(endpoints::SESSION_SPAWN.path, &payload)
        .await
        .map_err(RequestedFailure::Api)
}

pub fn run(command: &RunCommand) -> ExitCode {
    if agent_session_from_env().is_none() {
        write_stderr_line(NO_CALLING_SESSION);
        return ExitCode::FAILURE;
    }

    let prompt = match read_text_input(command.prompt(), "prompt") {
        Ok(prompt) => prompt,
        Err(outcome) => return outcome,
    };

    let Ok(cwd) = env::current_dir() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };

    let attachments = match read_attachments(&cwd, &command.files) {
        Ok(files) => files,
        Err(message) => {
            write_stderr_line(&message);
            return ExitCode::FAILURE;
        }
    };

    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };

    let caller_env: BTreeMap<String, String> = env::vars().collect();
    block_on(async {
        match with_requested_async(&caller, |client, ping, request_id| {
            let prompt = prompt.as_str();
            let attachments = attachments.as_slice();
            let caller_env = &caller_env;
            async move {
                attempt_spawn(
                    &client,
                    &ping,
                    command,
                    prompt,
                    attachments,
                    request_id,
                    caller_env,
                )
                .await
            }
        })
        .await
        {
            Ok(spawned) => write_serialized_json(&spawn_output(&spawned)),
            Err(outcome) => outcome,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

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
            serde_json::to_string(&spawn_output(&local)).expect("json"),
            r#"{"id":"ses_1"}"#
        );

        let remote = SessionSpawnResponse {
            machine: Some("mini".to_string()),
            ..local
        };
        assert_eq!(
            serde_json::to_string(&spawn_output(&remote)).expect("json"),
            r#"{"id":"ses_1","machine":"mini"}"#
        );
    }
}

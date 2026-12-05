use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::Path;
use std::process::ExitCode;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use vibest_api::Client;
use vibest_api::types::{
    HarnessListResponse, SessionRunRequest, SessionRunRequestFilesItem, SessionRunRequestFromItem,
    SessionRunRequestToItem, SessionRunRequestWithItem, SessionRunResponse, endpoints,
};

use crate::caller::{CallerContext, agent_session_from_env};
use crate::commands::{is_js_whitespace, read_text_input, resolve_lexical_path};
use crate::rpc::{
    RequestedFailure, block_on, with_requested_async, write_serialized_json, write_stderr_line,
};

pub const FILE_CAP: u64 = 10 * 1024 * 1024;

macro_rules! run_words_help {
    () => {
        "The harness, then the prompt. Leave the harness out to use your harness, provider and model. Name a harness to switch; then leave --provider and --model out for that harness's default. The prompt is literal text, or - for stdin. Put -- before a prompt that starts with -"
    };
}

pub const RUN_WORDS_HELP: &str = run_words_help!();

pub const RUN_USAGE: &str = "vibest run [OPTIONS] [HARNESS] <PROMPT>";

pub const RUN_HELP_TEMPLATE: &str = concat!(
    "{about-with-newline}\n{usage-heading} {usage}\n\nArguments:\n  [HARNESS] <PROMPT>\n          ",
    run_words_help!(),
    "\n\nOptions:\n{options}{after-help}"
);

const NO_CALLING_SESSION: &str = "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal";

#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct RunCommand {
    #[arg(
        required = true,
        num_args = 1..=2,
        value_name = "PROMPT",
        help = RUN_WORDS_HELP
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
        value_name = "key=value",
        value_parser = parse_env,
        help = "KEY=VALUE for the harness, for a start that happens now. Never saved: a run that would wait for a free slot is refused, and a later resume starts without it"
    )]
    pub envs: Vec<(String, String)>,
    #[arg(
        long,
        help = "Use that session's directory instead of a new worktree; --runtime and --session still place the pane, and --machine is refused because the directory stays on this machine"
    )]
    pub worktree: Option<String>,
    #[arg(
        long,
        help = "Open the pane as a split of that session's pane, in its runtime unless --runtime names the same one; --session and --machine are refused, and a session on another runtime is refused"
    )]
    pub split: Option<String>,
    #[arg(
        long,
        help = "The terminal runtime for this session. Default: the --split session's, otherwise its parent's"
    )]
    pub runtime: Option<String>,
    #[arg(
        long,
        value_parser = clap::builder::NonEmptyStringValueParser::new(),
        help = "Run it on another machine (vibest machine ls), in that machine's checkout of this repository at this commit. Results come to this project's session, or stay for vibest result <id> when there is none"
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
        help = "A project issue (1, I-1 or an iss_ id prefix) to put the new session on: it sees the issue in its session facts and gets VIBEST_ISSUE_ID. Without it the new session is on no issue"
    )]
    pub issue: Option<String>,
    #[arg(long, help = crate::commands::default::SESSION_HELP)]
    pub session: Option<String>,
}

fn parse_env(raw: &str) -> Result<(String, String), String> {
    let (key, value) = raw
        .split_once('=')
        .ok_or_else(|| format!("expected KEY=VALUE, got {raw}"))?;
    if key.is_empty() || value.is_empty() {
        return Err(format!("both KEY and VALUE must be non-empty, got {raw}"));
    }
    Ok((key.to_string(), value.to_string()))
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
) -> Result<Vec<SessionRunRequestFilesItem>, String> {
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
        out.push(SessionRunRequestFilesItem {
            name,
            content: STANDARD.encode(&bytes),
        });
    }
    Ok(out)
}

fn build_run_request(
    command: &RunCommand,
    prompt: &str,
    files: &[SessionRunRequestFilesItem],
    request_id: Option<String>,
    caller_env: BTreeMap<String, String>,
) -> SessionRunRequest {
    SessionRunRequest {
        name: command.title.clone(),
        prompt: prompt.to_string(),
        harness: command.harness().cloned(),
        provider: command.provider.clone(),
        model: command.model.clone(),
        env: command.env(),
        agent: command.agent.clone(),
        caller_env,
        runtime_session: command.session.clone(),
        worktree: command.worktree.clone(),
        split: command.split.clone(),
        runtime: command.runtime.clone(),
        request: request_id,
        machine: command.machine.clone(),
        project: command.project.clone(),
        files: (!files.is_empty()).then(|| files.to_vec()),
        from: map_non_empty(&command.from, |id| SessionRunRequestFromItem {
            id,
            machine: None,
        }),
        to: map_non_empty(&command.to, |id| SessionRunRequestToItem {
            id,
            machine: None,
        }),
        with: map_non_empty(&command.with, |id| SessionRunRequestWithItem {
            id,
            machine: None,
        }),
        issue: command.issue.clone(),
    }
}

#[derive(Serialize)]
struct RunOutput<'a> {
    id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    machine: Option<&'a str>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    notes: Vec<&'a str>,
}

fn run_output(ran: &SessionRunResponse) -> RunOutput<'_> {
    RunOutput {
        id: &ran.id,
        machine: ran.machine.as_deref(),
        notes: ran
            .notes
            .iter()
            .flatten()
            .map(|note| note.message.as_str())
            .collect(),
    }
}

async fn attempt_run(
    client: &Client,
    command: &RunCommand,
    prompt: &str,
    attachments: &[SessionRunRequestFilesItem],
    request_id: Option<String>,
    caller_env: &BTreeMap<String, String>,
) -> Result<SessionRunResponse, RequestedFailure> {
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

    let payload = build_run_request(command, prompt, attachments, request_id, caller_env.clone());
    client
        .without_timeout()
        .post_json(endpoints::SESSION_RUN.path, &payload)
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
        match with_requested_async(&caller, |client, _ping, request_id| {
            let prompt = prompt.as_str();
            let attachments = attachments.as_slice();
            let caller_env = &caller_env;
            async move {
                attempt_run(
                    &client,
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
            Ok(ran) => write_serialized_json(&run_output(&ran)),
            Err(outcome) => outcome,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_run_output_matches_typescript_key_order() {
        let local = SessionRunResponse {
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
            serde_json::to_string(&run_output(&local)).expect("json"),
            r#"{"id":"ses_1"}"#
        );

        let remote = SessionRunResponse {
            machine: Some("mini".to_string()),
            ..local
        };
        assert_eq!(
            serde_json::to_string(&run_output(&remote)).expect("json"),
            r#"{"id":"ses_1","machine":"mini"}"#
        );
    }
}

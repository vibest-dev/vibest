//! From apps/vibest-desktop/crates/app/src/ui/live_terminal.rs at 45a199e35 and herdr_core.rs; changed: without their
//! views, over the connections of vibest-terminal, and what helps is a job.
//!
//! herdr-core on this computer for all but the terminals themselves: where a session's terminal is, what a person does
//! when there is no core, and calls. They install it, start it or update it.

use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use serde_json::Value;
use vibest_api::types::SessionInfo;
pub use vibest_terminal::cores::Refusal;
use vibest_terminal::cores::{Cores as Connections, Env, INSTALL, START, UPDATE};
use vibest_terminal::hc::Core;
use vibest_terminal::place::{Place, Unreachable, place};

use crate::bundled::path_with_local_bin;
use crate::exec::{Command, Exec};
use crate::work::blocking;

/// What helps when no herdr-core answers, or one that is too old.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fix {
    Install,
    Start,
    Update,
}

impl Fix {
    /// What helps against a refusal.
    pub fn of(refusal: &Refusal) -> Option<Self> {
        let all = [Self::Install, Self::Start, Self::Update];
        all.into_iter().find(|fix| refusal.fix == Some(fix.line()))
    }

    /// What helps against an error message from vibestd when no local herdr-core answers or it is incompatible.
    pub fn of_message(why: &str) -> Option<Self> {
        if why.contains(INSTALL) {
            Some(Self::Install)
        } else if why.contains(START) {
            Some(Self::Start)
        } else if why.contains("update herdr-core") || why.contains(UPDATE) {
            Some(Self::Update)
        } else {
            None
        }
    }

    /// Plain one-line description when herdr-core is missing, stopped or outdated.
    pub fn missing_line(self) -> &'static str {
        match self {
            Self::Install => "herdr-core is not installed.",
            Self::Start => "herdr-core is not running.",
            Self::Update => "herdr-core needs an update.",
        }
    }

    /// The command that does it.
    pub fn line(self) -> &'static str {
        match self {
            Self::Install => INSTALL,
            Self::Start => START,
            Self::Update => UPDATE,
        }
    }

    /// The words on its button.
    pub fn label(self) -> &'static str {
        match self {
            Self::Install => "Install",
            Self::Start => "Start",
            Self::Update => "Update",
        }
    }

    /// What to say while it is done.
    pub fn doing(self) -> &'static str {
        match self {
            Self::Install => "Installing herdr-core…",
            Self::Start => "Starting herdr-core…",
            Self::Update => "Updating herdr-core. Its terminals keep running.",
        }
    }
}

/// Where herdr-core's newest release stands; `hc update` reads it too, and takes that release at once.
const NEWEST: &str = "https://releases.herdr.dev/core/latest.json";

/// The version of the newest herdr-core there is.
pub async fn newest(exec: &Exec) -> Result<String, String> {
    let asked = exec.run(Command::new(None, None, &["curl", "-fsSL", NEWEST])).await?;
    if !asked.ok() {
        return Err(asked.stderr);
    }
    let release: Value = serde_json::from_slice(&asked.stdout).map_err(|error| error.to_string())?;
    let version = release["version"].as_str().map(String::from);
    version.ok_or_else(|| format!("{NEWEST} names no version"))
}

/// Runs a line in the person's shell on this computer. Answers what it wrote as errors, or what stood in the way. Blocks
/// until it has ended.
pub type Shell = fn(&str) -> Result<String, String>;

pub(crate) type FixFuture = Pin<Box<dyn Future<Output = Result<String, String>> + Send>>;

/// Has the shell say where it looks for programs, marked, for its start files can write too.
const ASK_FOLDERS: &str = "printf 'vibest-path[%s]' \"$PATH\" >&2";

#[derive(Clone)]
pub struct Cores {
    env: Env,
    /// None runs nothing: a played fixture and the tests.
    shell: Option<Shell>,
    folders: Arc<OnceLock<Vec<PathBuf>>>,
    connections: Connections,
    /// What a played fixture answers in place of a core.
    played: Arc<Value>,
}

impl Cores {
    /// `env` says where the default core listens.
    pub fn new(env: Env) -> Self {
        Self {
            env,
            shell: None,
            folders: Arc::default(),
            connections: Connections::new(env),
            played: Arc::default(),
        }
    }

    /// Lets the person install, start and update the core from the window.
    pub fn with_shell(self, shell: Shell) -> Self {
        let folders = Arc::new(OnceLock::new());
        let shared = folders.clone();
        Self {
            shell: Some(shell),
            folders,
            connections: self.connections.with_installed(move || is_installed(shell, &shared)),
            ..self
        }
    }

    /// The person's shell `PATH` on this Mac with `$HOME/.local/bin` included, for terminals opened inside the app on
    /// an empty home. Returns `None` in fixture mode.
    pub async fn local_path(&self) -> Option<String> {
        let shell = self.shell?;
        let folders = self.folders.clone();
        let home = (self.env)("HOME").unwrap_or_default();
        blocking(move || {
            let dirs = shell_folders(shell, &folders);
            let joined = std::env::join_paths(dirs)
                .ok()
                .and_then(|path| path.into_string().ok())
                .unwrap_or_default();
            Some(path_with_local_bin(&joined, &home))
        })
        .await
    }

    /// Plays the answers of a fixture, `{ "terminal.run": { "afterMs": 500, "result": {} } }`.
    pub fn played(self, answers: Value) -> Self {
        Self {
            played: Arc::new(answers),
            ..self
        }
    }

    /// Whether the window runs what helps, or only shows the command.
    pub fn can_fix(&self) -> bool {
        self.shell.is_some() || !self.played["herdr-core.fix"].is_null()
    }

    /// Does what helps, and answers which version runs then, or what stood in the way. None where the window runs
    /// nothing. The terminals look for their core themselves.
    pub(crate) fn fix(&self, fix: Fix) -> Option<FixFuture> {
        let played = &self.played["herdr-core.fix"];
        if !played.is_null() {
            let played = played.clone();
            return Some(Box::pin(async move {
                let after = played["afterMs"].as_u64().unwrap_or_default();
                if after > 0 {
                    tokio::time::sleep(Duration::from_millis(after)).await;
                }
                if let Some(error) = played["error"].as_str() {
                    Err(error.to_owned())
                } else {
                    Ok(played["result"].as_str().unwrap_or_default().to_owned())
                }
            }));
        }
        let (cores, shell) = (self.clone(), self.shell?);
        Some(Box::pin(async move {
            blocking(move || {
                let wrote = shell(fix.line())?;
                match fix {
                    Fix::Install => shell(Fix::Start.line()),
                    Fix::Start | Fix::Update => Ok(wrote),
                }
            })
            .await
            .map_err(reason)?;
            cores.version().await.map_err(|refusal| refusal.why)
        }))
    }

    /// The version of the core of this computer, or why there is none. It has a connection of its own: the open ones can
    /// still be those of the core before an update.
    pub async fn version(&self) -> Result<String, Refusal> {
        let own = self.connections.afresh();
        let core = blocking(move || own.local()).await?;
        Ok(core.hello["version"].as_str().unwrap_or_default().into())
    }

    /// The connections, for terminals to attach through.
    pub fn connections(&self) -> &Connections {
        &self.connections
    }

    /// The person's home folder; None where their own files are left alone.
    pub fn home(&self) -> Option<PathBuf> {
        (self.env)("HOME").map(PathBuf::from)
    }

    /// Where a session's terminal is, or why this window cannot show it; None while the session has none.
    pub fn place(&self, session: &SessionInfo) -> Option<Result<Place, String>> {
        let terminal = session.terminal.as_ref()?;
        let target = terminal
            .target
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect();
        let found = place(&terminal.runtime, terminal.environment_id.is_some(), &target, self.env);
        Some(found.map_err(out_of_reach))
    }

    /// Where the core of this computer has a terminal.
    pub fn at(&self, address: &str) -> Place {
        self.connections.at(address)
    }

    /// The core of this computer, connecting when there is no connection yet. Blocks.
    pub(crate) fn local(&self) -> Result<Arc<Core>, Refusal> {
        self.connections.local()
    }

    /// Asks the core of this computer.
    pub async fn ask(&self, method: &'static str, params: Value) -> Result<Value, Refusal> {
        let played = &self.played[method];
        if let Some(result) = played.get("result") {
            let after = played["afterMs"].as_u64().unwrap_or_default();
            tokio::time::sleep(Duration::from_millis(after)).await;
            return Ok(result.clone());
        }
        let cores = self.clone();
        blocking(move || {
            let answer = cores.local()?.call(method, params);
            answer.map_err(|error| Refusal::from(error.root_cause().to_string()))
        })
        .await
    }
}

/// Why `hc` failed, and what it advises: it writes them as JSON, for its output is no terminal.
fn reason(wrote: String) -> String {
    let said = wrote.lines().find_map(|line| {
        let said: Value = serde_json::from_str(line).ok()?;
        let (message, hint) = (said["error"]["message"].as_str()?, said["error"]["hint"].as_str()?);
        Some(format!("{message}\n{hint}"))
    });
    said.unwrap_or(wrote)
}

fn shell_folders(shell: Shell, folders: &OnceLock<Vec<PathBuf>>) -> &[PathBuf] {
    folders.get_or_init(|| {
        let said = shell(ASK_FOLDERS).unwrap_or_default();
        let path = said
            .split_once("vibest-path[")
            .and_then(|(_, path)| path.split_once(']'));
        std::env::split_paths(path.map_or("", |(path, _)| path)).collect()
    })
}

/// Whether the shell that would start herdr-core finds it now. The shell itself is asked only once, for it is slow to
/// start and a missing core is looked for again and again.
fn is_installed(shell: Shell, folders: &OnceLock<Vec<PathBuf>>) -> bool {
    shell_folders(shell, folders)
        .iter()
        .any(|folder| folder.join("hc").is_file())
}

fn out_of_reach(why: Unreachable) -> String {
    match why {
        Unreachable::Runtime(runtime) => {
            format!("Live terminal needs herdr-core; this session runs in {runtime}.")
        }
        Unreachable::OtherEnvironment => "This session's terminal is on another machine.".into(),
        Unreachable::NoAddress => "herdr-core has no address for this session's terminal.".into(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn folder() -> PathBuf {
        std::env::temp_dir().join(format!("vibest-programs-{}", std::process::id()))
    }

    #[tokio::test]
    async fn the_newest_herdr_core_is_the_one_its_releases_name() {
        let exec = |answer: Value| Exec::played(&json!([answer]));
        let named = exec(json!({ "words": ["curl", NEWEST], "stdout": "{\"version\":\"0.1.23\",\"generation\":1}" }));
        assert_eq!(newest(&named).await, Ok("0.1.23".into()));
        let offline = exec(json!({ "words": ["curl"], "code": 6, "stderr": "Could not resolve host" }));
        assert_eq!(newest(&offline).await, Err("Could not resolve host".into()));
    }

    #[test]
    fn a_failure_of_herdr_core_is_told_in_its_words() {
        let wrote = r#"{"error":{"hint":"check your connection","kind":"unavailable","message":"cannot download it"}}"#;
        assert_eq!(reason(wrote.into()), "cannot download it\ncheck your connection");
        assert_eq!(reason("sh: hc: not found".into()), "sh: hc: not found");
    }

    #[test]
    fn fix_of_message_recognizes_missing_stopped_and_outdated_herdr_core() {
        let missing = format!(
            "the runtime hc is offline (no herdr-core answers at /tmp/core.sock (hc is not installed; install it with {INSTALL}))"
        );
        let stopped =
            format!("the runtime hc is offline (no herdr-core answers at /tmp/core.sock (start one with {START}))");
        let old_gen = "the runtime hc is blocked (herdr-core 0.1.0 speaks protocol generation 0, vibest needs 1: update herdr-core)";
        let old_ver = "the runtime hc is blocked (herdr-core 0.1.10 is older than the minimum 0.1.20 vibest needs: update herdr-core)";
        let missing_methods = "the runtime hc is blocked (herdr-core 0.1.18 lacks methods vibest calls (terminal.resize): update herdr-core)";
        let newer_gen =
            "the runtime hc is blocked (herdr-core 0.9.0 speaks protocol generation 2, vibest speaks 1: update vibest)";
        assert_eq!(Fix::of_message(&missing), Some(Fix::Install));
        assert_eq!(Fix::of_message(&stopped), Some(Fix::Start));
        assert_eq!(Fix::of_message(old_gen), Some(Fix::Update));
        assert_eq!(Fix::of_message(old_ver), Some(Fix::Update));
        assert_eq!(Fix::of_message(missing_methods), Some(Fix::Update));
        assert_eq!(Fix::of_message(newer_gen), None);
        assert_eq!(Fix::of_message("pi is not on PATH"), None);
    }

    #[tokio::test]
    async fn a_herdr_core_that_never_ran_is_started_and_not_installed_again() {
        let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| "/nowhere/core.sock".into()));
        let cores = cores.with_shell(|_| Ok(format!("Welcome!\nvibest-path[/nowhere:{}]", folder().display())));
        let fix = async || Fix::of(&cores.version().await.unwrap_err());
        assert_eq!(fix().await, Some(Fix::Install));
        // Its installer puts the program there and starts nothing.
        std::fs::create_dir_all(folder()).unwrap();
        std::fs::write(folder().join("hc"), "").unwrap();
        assert_eq!(fix().await, Some(Fix::Start));
        std::fs::remove_dir_all(folder()).unwrap();
    }
}

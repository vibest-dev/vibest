//! From apps/vibest-desktop/crates/app/src/exec.rs; changed: only where Cores is.
//!
//! Runs programs on this computer and on the machines of herdr-core, through its `machine.exec`: the desktop starts no
//! process of its own, and a program finds what the person has on their PATH there.

use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};
use tokio::sync::oneshot;

use crate::cores::Cores;

/// Why no program runs.
pub const NO_CORE: &str = "Vibest reads files and git through herdr-core, and none answers";

/// How long a program may run, unless it is given more.
const LIMIT: Duration = Duration::from_secs(60);
/// The core answers a little after the program's limit.
const ANSWER: Duration = Duration::from_secs(10);

const READ_ONLY: &[&str] = &[
    "git",
    "--no-optional-locks",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "diff.autoRefreshIndex=false",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Command {
    /// The machine of herdr-core; None for this computer.
    pub on: Option<String>,
    /// Where it starts; None for the home folder.
    pub cwd: Option<String>,
    pub argv: Vec<String>,
    /// How long it may run; the core ends it after ten minutes at most.
    pub limit: Duration,
}

impl Command {
    pub fn new(on: Option<&str>, cwd: Option<&str>, argv: &[&str]) -> Command {
        Command {
            on: on.map(String::from),
            cwd: cwd.map(String::from),
            argv: argv.iter().map(|arg| arg.to_string()).collect(),
            limit: LIMIT,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Output {
    /// None for a program that a signal ended.
    pub code: Option<i32>,
    /// The first 8 MB.
    pub stdout: Vec<u8>,
    pub stderr: String,
    /// It wrote more than is here.
    pub truncated: bool,
}

impl Output {
    pub fn ok(&self) -> bool {
        self.code == Some(0)
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

type Running = Pin<Box<dyn Future<Output = Result<Output, String>> + Send>>;

/// Cheap to clone. It connects to the core with the first program, and again after the core went away.
#[derive(Clone)]
pub struct Exec(Arc<dyn Fn(Command) -> Running + Send + Sync>);

impl Exec {
    pub fn core(cores: Cores) -> Exec {
        Exec(Arc::new(move |command: Command| -> Running {
            let cores = cores.clone();
            let (done, output) = oneshot::channel();
            // The core's calls block.
            std::thread::spawn(move || done.send(call(&cores, &command)));
            Box::pin(async move { output.await.unwrap_or_else(|_| Err("The program did not run".into())) })
        }))
    }

    /// Answers without running anything, for tests.
    pub fn fake(answer: impl Fn(&Command) -> Output + Send + Sync + 'static) -> Exec {
        Exec(Arc::new(move |command: Command| -> Running {
            Box::pin(std::future::ready(Ok(answer(&command))))
        }))
    }

    /// Plays the programs of a fixture, `{ "words": ["git", "branch"], "in": "/work", "stdout": "main\n" }`: the first
    /// one answers whose words all stand in the command, in their order, and whose folder, if it has one, is where the
    /// command runs. `code` is 0 and `stderr` empty unless it says so; with `afterMs` it answers that much later.
    /// With `once` the next call goes on to the next matching answer.
    pub fn played(programs: &Value) -> Exec {
        let programs = programs.as_array().cloned().unwrap_or_default();
        let used: Vec<_> = programs.iter().map(|_| AtomicBool::new(false)).collect();
        Exec(Arc::new(move |command: Command| -> Running {
            let known = programs.iter().zip(&used).find_map(|(program, used)| {
                let mut argv = command.argv.iter();
                let mut words = program["words"].as_array().into_iter().flatten();
                let matches = words.all(|word| argv.any(|arg| *word == *arg))
                    && (program["in"].is_null() || program["in"].as_str() == command.cwd.as_deref());
                (matches && (program["once"] != true || !used.swap(true, Ordering::Relaxed))).then_some(program)
            });
            let text = |program: &Value, field: &str| program[field].as_str().unwrap_or_default().to_string();
            let after = known.and_then(|program| program["afterMs"].as_u64());
            let output = match known {
                Some(program) => Output {
                    code: Some(program["code"].as_i64().map_or(0, |code| code as i32)),
                    stdout: text(program, "stdout").into_bytes(),
                    stderr: text(program, "stderr"),
                    truncated: program["truncated"] == true,
                },
                None => Output {
                    stderr: format!("The fixture has no answer to this: {}", command.argv.join(" ")),
                    ..Output::default()
                },
            };
            Box::pin(async move {
                if let Some(after) = after {
                    tokio::time::sleep(Duration::from_millis(after)).await;
                }
                Ok(output)
            })
        }))
    }

    /// What the program wrote, also when it failed; an error when it could not be run or took too long.
    pub fn run(&self, command: Command) -> impl Future<Output = Result<Output, String>> + Send + 'static {
        (self.0)(command)
    }

    /// What git says about the repository `cwd`, or its error. It is asked so that it writes nothing there.
    pub async fn git(&self, on: Option<&str>, cwd: &str, args: &[&str]) -> Result<String, String> {
        let argv = [READ_ONLY, args].concat();
        let output = self.run(Command::new(on, Some(cwd), &argv)).await?;
        if output.ok() {
            Ok(output.text())
        } else {
            Err(output.stderr)
        }
    }
}

fn call(cores: &Cores, command: &Command) -> Result<Output, String> {
    let result = cores
        .local()
        .map_err(|_| NO_CORE.to_string())?
        .call_timeout("machine.exec", params(command), command.limit + ANSWER)
        .map_err(|error| format!("{error:#}"))?;
    if result["timed_out"] == true {
        return Err(format!(
            "The program took more than {} seconds",
            command.limit.as_secs()
        ));
    }
    output(&result)
}

fn params(command: &Command) -> Value {
    let mut params = json!({ "argv": command.argv, "timeout": command.limit.as_secs() });
    if let Some(on) = &command.on {
        params["on"] = on.as_str().into();
    }
    if let Some(cwd) = &command.cwd {
        params["cwd"] = cwd.as_str().into();
    }
    params
}

fn output(result: &Value) -> Result<Output, String> {
    let bytes = |field: &str| {
        STANDARD
            .decode(result[field].as_str().unwrap_or_default())
            .map_err(|error| error.to_string())
    };
    Ok(Output {
        code: result["code"].as_i64().map(|code| code as i32),
        stdout: bytes("stdout")?,
        stderr: String::from_utf8_lossy(&bytes("stderr")?).into_owned(),
        truncated: result["truncated"] == true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_fixture_plays_its_programs() {
        let exec = Exec::played(&json!([
            { "words": ["git", "branch", "--show-current"], "in": "/work", "stdout": "main\n" },
            { "words": ["gh"], "code": 4, "stderr": "gh auth login" },
        ]));
        let branch = &["branch", "--show-current"];
        assert_eq!(exec.git(None, "/work", branch).await, Ok("main\n".into()));
        assert!(exec.git(None, "/other", branch).await.is_err());
        let gh = exec.run(Command::new(None, None, &["gh", "pr", "list"])).await.unwrap();
        assert_eq!((gh.code, gh.stderr.as_str()), (Some(4), "gh auth login"));
    }

    #[test]
    fn a_program_is_asked_for_and_answered_as_the_core_writes_it() {
        let command = Command::new(Some("mini"), Some("/work"), &["git", "status"]);
        assert_eq!(
            params(&command),
            json!({ "argv": ["git", "status"], "timeout": 60, "on": "mini", "cwd": "/work" })
        );
        let result = json!({ "code": 1, "stdout": "aGkK", "stderr": "bm8=", "truncated": false, "timed_out": false });
        let output = output(&result).unwrap();
        assert_eq!(
            (output.code, output.text().as_str(), output.stderr.as_str()),
            (Some(1), "hi\n", "no")
        );
    }
}

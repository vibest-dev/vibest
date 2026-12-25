//! A search belongs to one folder and one query. Replacing it drops the job, including a running local grep.

use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Stdio};
use std::time::Duration;

use vibest_state::content_search::{LIMIT, Matches};
use vibest_state::file_meta::{PROJECT_FILES, TreeRoot};

use crate::exec::{Command, Output};
use crate::folder::WALK;
use crate::store::Store;
use crate::work::{Job, blocking};

const SEARCH: &str = r#"query=$1; shift
if [ "$1" = . ] && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  exec git --no-optional-locks -c core.fsmonitor=false grep --untracked --exclude-standard --no-color -IinFz -e "$query" -- .
fi"#;

type Answer = Result<Matches, String>;

pub enum Search {
    Running(Job<Answer>, Option<Answer>),
    Done(Answer),
}

impl Search {
    pub fn start(store: &Store, root: &TreeRoot, query: &str, previous: Option<Self>) -> Self {
        let previous = match previous {
            Some(Self::Done(answer)) => Some(answer),
            Some(running) => return running,
            None => None,
        };
        let exec = store.exec().clone();
        // Walk only: keep the terminals recorded but use the real local search in the temporary project.
        let local = root.on.is_none() && (store.recorded.is_none() || std::env::var_os("D").is_some());
        let mut script = format!(
            r#"{SEARCH}
exec {WALK} -exec grep -IHinF --null -e "$query" {{}} +"#
        );
        if !local {
            // POSIX sh reports only head's status. Send the matches to stdout and capture grep's status separately.
            script = format!(
                r#"exec 3>&1
status=$(exec 4>&1; {{ (
{script}
); echo $? >&4; }} | head -n {} >&3)
exit "$status""#,
                LIMIT + 1
            );
        }
        let mut argv = vec!["sh", "-c", &script, "search", query];
        let workspace = root.project.is_none();
        if workspace {
            argv.push(".");
        } else {
            argv.extend(PROJECT_FILES);
        }
        let command = Command::new(root.on.as_deref(), root.cwd.as_deref(), &argv);
        let query = query.to_string();
        let job = store.work().start(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            let output = if local {
                first_lines(command).await.map_err(|error| error.to_string())?
            } else {
                exec.run(command).await?
            };
            if workspace && output.stdout.is_empty() && !output.stderr.is_empty() {
                return Err(output.stderr.trim().to_string());
            }
            let found = Matches::read(&output.text(), &query, output.truncated);
            // Closing the pipe after the extra match can end grep with SIGPIPE.
            if !matches!(output.code, Some(0 | 1)) && !found.more {
                return Err("Cannot search this folder".into());
            }
            Ok(found)
        });
        Self::Running(job, previous)
    }

    /// During a refresh the previous lines can still be opened.
    pub fn result(&self) -> Option<&Answer> {
        match self {
            Self::Running(_, previous) => previous.as_ref(),
            Self::Done(answer) => Some(answer),
        }
    }

    pub fn has_news(&self) -> bool {
        matches!(self, Self::Running(job, _) if job.is_ready())
    }

    pub fn poll(&mut self) {
        if let Self::Running(job, _) = self
            && let Some(answer) = job.take()
        {
            *self = Self::Done(answer);
        }
    }
}

// machine.exec returns only when the program ends. Locally keep its handle so a new query can end it at once.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

async fn first_lines(command: Command) -> std::io::Result<Output> {
    let mut child = Running(
        std::process::Command::new(&command.argv[0])
            .args(&command.argv[1..])
            .current_dir(command.cwd.as_deref().unwrap_or("."))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?,
    );
    let stdout = child
        .0
        .stdout
        .take()
        .ok_or_else(|| std::io::Error::other("Cannot read search results"))?;
    let mut answer = blocking(move || {
        let mut reader = BufReader::new(stdout.take(8 << 20));
        let mut output = Output::default();
        for _ in 0..=LIMIT {
            if reader.read_until(b'\n', &mut output.stdout)? == 0 {
                output.truncated = reader.get_ref().limit() == 0;
                return Ok::<_, std::io::Error>(output);
            }
        }
        output.truncated = true;
        Ok(output)
    })
    .await?;
    if !answer.truncated {
        answer.code = child.0.wait()?.code();
    }
    Ok(answer)
}

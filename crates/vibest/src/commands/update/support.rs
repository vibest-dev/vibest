use std::env;
use std::fs;
use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{SystemTime, UNIX_EPOCH};

use tokio::process::Command;

use crate::caller::non_empty_env;
use crate::rpc::write_stdout_line;

const CLEAR_LINE: &str = "\r\x1b[2K";

pub(crate) struct ProgressLine {
    terminal: bool,
    shown: bool,
}

impl ProgressLine {
    pub(crate) fn new() -> Self {
        Self {
            terminal: io::stdout().is_terminal(),
            shown: false,
        }
    }

    fn write_raw(&self, text: &str) {
        let mut stdout = io::stdout().lock();
        let _ = stdout
            .write_all(text.as_bytes())
            .and_then(|()| stdout.flush());
    }

    fn live(&mut self, text: &str) {
        self.shown = true;
        self.write_raw(&format!("{CLEAR_LINE}{text}"));
    }

    pub(crate) fn clear(&mut self) {
        if self.shown {
            self.shown = false;
            self.write_raw(CLEAR_LINE);
        }
    }

    pub(crate) fn stage(&mut self, text: &str) {
        if self.terminal {
            self.live(text);
        } else {
            write_stdout_line(text);
        }
    }

    pub(crate) fn detail(&mut self, text: &str) {
        if self.terminal {
            self.live(text);
        }
    }

    pub(crate) fn say(&mut self, text: &str) {
        self.clear();
        write_stdout_line(text);
    }
}

impl Drop for ProgressLine {
    fn drop(&mut self) {
        self.clear();
    }
}

pub(crate) struct TempUpdateDir(PathBuf);

impl TempUpdateDir {
    pub(crate) fn create() -> io::Result<Self> {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = env::temp_dir().join(format!("vibest-update-{}-{stamp}", std::process::id()));
        fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }

    pub(crate) fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempUpdateDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub(crate) fn resolve_curl_bin_dir(share_dir: &Path) -> PathBuf {
    if let Some(explicit) = non_empty_env("VIBEST_BIN") {
        return PathBuf::from(explicit);
    }
    if let Ok(recorded) = fs::read_to_string(share_dir.join("bin")) {
        let trimmed = recorded.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    let home = non_empty_env("HOME").unwrap_or_else(|| ".".to_string());
    PathBuf::from(home).join(".local").join("bin")
}

pub(crate) async fn run_captured(argv: &[String]) -> Result<(), String> {
    let Some((program, rest)) = argv.split_first() else {
        return Err("empty command".to_string());
    };
    let output = Command::new(program)
        .args(rest)
        .current_dir("/")
        .env_remove("VIBEST_SESSION_ID")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|error| error.to_string())?;

    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !stderr.is_empty() {
        return Err(stderr);
    }
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !stdout.is_empty() {
        return Err(stdout);
    }
    Err(format!("exit {}", output.status.code().unwrap_or(1)))
}

pub(crate) async fn run_inherit(argv: &[String]) -> Result<(), String> {
    let Some((program, rest)) = argv.split_first() else {
        return Err("empty command".to_string());
    };
    let status = Command::new(program)
        .args(rest)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status()
        .await
        .map_err(|error| format!("{}: {error}", argv.join(" ")))?;
    if status.success() {
        return Ok(());
    }
    Err(format!(
        "{} exited with {}",
        argv.join(" "),
        status.code().unwrap_or(1)
    ))
}

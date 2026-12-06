use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, IsTerminal, Read, Seek, Write};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{SystemTime, UNIX_EPOCH};

use tokio::process::Command;

use vibest_update::shell_quote;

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
    pub(crate) fn create_in(parent: &Path) -> io::Result<Self> {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        fs::create_dir_all(parent)?;
        let dir = parent.join(format!(".download.{}-{stamp}", std::process::id()));
        fs::create_dir(&dir)?;
        Ok(Self(dir))
    }

    pub(crate) fn path(&self) -> &Path {
        &self.0
    }
}

pub(crate) fn check_writable(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let probe = dir.join(format!(".vibest.probe.{}", std::process::id()));
    fs::File::create_new(&probe)?;
    fs::remove_file(&probe)
}

pub(crate) fn make_writable(dir: &Path, with_contents: bool) -> String {
    let quoted = shell_quote(&dir.to_string_lossy());
    let recursive = if with_contents { " -R" } else { "" };
    match fs::metadata(dir) {
        Ok(meta) if meta.uid() == effective_uid() => format!("chmod{recursive} u+w {quoted}"),
        Ok(_) => format!("sudo chown{recursive} \"$(id -un)\" {quoted}"),
        Err(_) => format!("sudo mkdir -p {quoted} && sudo chown \"$(id -un)\" {quoted}"),
    }
}

fn effective_uid() -> u32 {
    unsafe { libc::geteuid() }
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

pub(crate) async fn run_captured(
    program: &str,
    args: &[String],
    env: &[(String, String)],
) -> Result<String, String> {
    let output = Command::new(program)
        .args(args)
        .envs(env.iter().map(|(name, value)| (name, value)))
        .stdin(Stdio::null())
        .output()
        .await
        .map_err(|error| format!("{program}: {error}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    Err(format!(
        "{}\n(exit {})",
        text.trim_end(),
        output.status.code().unwrap_or(1)
    ))
}

pub(crate) fn take_update_lock(
    home: &Path,
    progress: &mut ProgressLine,
) -> Result<(File, bool), String> {
    let path = home.join("update.lock");
    let failed = |err: io::Error| format!("UpdateError: could not lock {}: {err}", path.display());
    fs::create_dir_all(home).map_err(failed)?;
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)
        .map_err(failed)?;
    let waited = match file.try_lock() {
        Ok(()) => false,
        Err(TryLockError::WouldBlock) => {
            let mut holder = String::new();
            let _ = file.read_to_string(&mut holder);
            let holder = holder.trim();
            let pid = if holder.is_empty() { "unknown" } else { holder };
            progress.stage(&format!(
                "Waiting for another vibest update (pid {pid}) to finish…"
            ));
            file.lock().map_err(failed)?;
            true
        }
        Err(TryLockError::Error(err)) => return Err(failed(err)),
    };
    file.set_len(0)
        .and_then(|()| file.rewind())
        .and_then(|()| write!(file, "{}", std::process::id()))
        .map_err(failed)?;
    Ok((file, waited))
}

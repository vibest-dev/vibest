use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, OpenOptions};
use std::io;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use vibest_api_types::PingResult;

use crate::client::Client;
use crate::error::ApiError;

pub const SHUTDOWN_DEADLINE: Duration = Duration::from_secs(10);
pub const SHUTDOWN_FLUSH: Duration = Duration::from_millis(1_500);
pub const DAEMON_START_TIMEOUT: Duration = Duration::from_millis(21_500);
pub const DAEMON_POLL_INTERVAL: Duration = Duration::from_millis(200);

pub fn vibest_home() -> PathBuf {
    match env::var_os("VIBEST_HOME") {
        Some(value) if !value.is_empty() => PathBuf::from(value),
        _ => {
            let user_home = env::var_os("HOME").unwrap_or_default();
            PathBuf::from(user_home).join(".vibest")
        }
    }
}

pub fn socket_path_in(home: &Path) -> PathBuf {
    home.join("vibest.sock")
}

pub fn log_path_in(home: &Path) -> PathBuf {
    home.join("vibestd.log")
}

pub fn canonical_current_exe() -> io::Result<PathBuf> {
    let raw = env::current_exe()?;
    Ok(fs::canonicalize(&raw).unwrap_or(raw))
}

pub fn resolve_cli_exec_from(
    self_exe: &Path,
    override_exec: Option<&OsStr>,
) -> Result<PathBuf, String> {
    if let Some(explicit) = override_exec.filter(|value| !value.is_empty()) {
        let candidate = PathBuf::from(explicit);
        if candidate.is_file() {
            return Ok(candidate);
        }
        return Err(format!(
            "could not find vibest-cli (searched: {})",
            candidate.display()
        ));
    }

    let mut searched = Vec::with_capacity(2);
    if let Some(exe_dir) = self_exe.parent() {
        if let Some(pkg_root) = exe_dir.parent() {
            let packaged = pkg_root.join("libexec").join("vibest-cli");
            if packaged.is_file() {
                return Ok(packaged);
            }
            searched.push(packaged);
        }
        let sibling = exe_dir.join("vibest-cli");
        if sibling.is_file() {
            return Ok(sibling);
        }
        searched.push(sibling);
    }

    let paths = searched
        .iter()
        .map(|path| path.display().to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Err(format!(
        "could not find vibest-cli (searched: {paths}); reinstall vibest or run pnpm build"
    ))
}

#[derive(Debug, Clone)]
pub struct DaemonOptions {
    pub vibest_home: PathBuf,
    pub socket_path: PathBuf,
    pub log_path: PathBuf,
    pub program: PathBuf,
    pub arg0: OsString,
    pub args: Vec<OsString>,
    pub env: Vec<(OsString, OsString)>,
    pub timeout: Duration,
    pub poll_interval: Duration,
}

impl DaemonOptions {
    pub fn from_env() -> Result<Self, ApiError> {
        let home = vibest_home();
        let socket_path = socket_path_in(&home);
        let log_path = log_path_in(&home);
        let self_exe = canonical_current_exe().map_err(|error| ApiError::DaemonUnavailable {
            socket: socket_path.clone(),
            message: format!("could not locate current executable: {error}"),
        })?;
        let override_exec = env::var_os("VIBEST_CLI_EXEC");
        let program =
            resolve_cli_exec_from(&self_exe, override_exec.as_deref()).map_err(|message| {
                ApiError::DaemonUnavailable {
                    socket: socket_path.clone(),
                    message,
                }
            })?;

        let mut extra_env = Vec::new();
        if env::var_os("VIBEST_CLI").is_none_or(|value| value.is_empty()) {
            extra_env.push((
                OsString::from("VIBEST_CLI"),
                self_exe.as_os_str().to_os_string(),
            ));
        }

        Ok(Self {
            vibest_home: home,
            socket_path,
            log_path,
            program,
            arg0: self_exe.into_os_string(),
            args: vec![OsString::from("daemon"), OsString::from("--foreground")],
            env: extra_env,
            timeout: DAEMON_START_TIMEOUT,
            poll_interval: DAEMON_POLL_INTERVAL,
        })
    }

    pub fn for_command(
        vibest_home: impl Into<PathBuf>,
        program: impl Into<PathBuf>,
        arg0: impl Into<OsString>,
        args: Vec<OsString>,
    ) -> Self {
        let home = vibest_home.into();
        let socket_path = socket_path_in(&home);
        let log_path = log_path_in(&home);
        Self {
            vibest_home: home,
            socket_path,
            log_path,
            program: program.into(),
            arg0: arg0.into(),
            args,
            env: Vec::new(),
            timeout: DAEMON_START_TIMEOUT,
            poll_interval: DAEMON_POLL_INTERVAL,
        }
    }
}

fn spawn_detached_daemon(options: &DaemonOptions) -> Result<Child, ApiError> {
    fs::create_dir_all(&options.vibest_home).map_err(|error| ApiError::DaemonUnavailable {
        socket: options.socket_path.clone(),
        message: format!(
            "failed to create {}: {error}",
            options.vibest_home.display()
        ),
    })?;

    if let Some(parent) = options.log_path.parent() {
        fs::create_dir_all(parent).map_err(|error| ApiError::DaemonUnavailable {
            socket: options.socket_path.clone(),
            message: format!("failed to create {}: {error}", parent.display()),
        })?;
    }

    let stdout_file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&options.log_path)
        .map_err(|error| ApiError::DaemonUnavailable {
            socket: options.socket_path.clone(),
            message: format!("failed to open {}: {error}", options.log_path.display()),
        })?;
    let stderr_file = stdout_file
        .try_clone()
        .map_err(|error| ApiError::DaemonUnavailable {
            socket: options.socket_path.clone(),
            message: format!("failed to clone log handle: {error}"),
        })?;

    let mut command = Command::new(&options.program);
    command
        .arg0(&options.arg0)
        .args(&options.args)
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout_file))
        .stderr(Stdio::from(stderr_file))
        .env("VIBEST_HOME", &options.vibest_home);

    for (key, value) in &options.env {
        command.env(key, value);
    }

    unsafe {
        command.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }

    command
        .spawn()
        .map_err(|error| ApiError::DaemonUnavailable {
            socket: options.socket_path.clone(),
            message: format!(
                "vibestd was not started ({}): {error}",
                options.program.display()
            ),
        })
}

fn extract_tagged_log_line(log_path: &Path, log_at: usize) -> Option<String> {
    let bytes = fs::read(log_path).ok()?;
    let from = if bytes.len() < log_at { 0 } else { log_at };
    let text = String::from_utf8_lossy(&bytes[from..]);
    let mut last_tagged = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        let Some((tag, rest)) = line.split_once(": ") else {
            continue;
        };
        if rest.is_empty() {
            continue;
        }
        let mut chars = tag.chars();
        let valid_tag = matches!(chars.next(), Some(first) if first.is_ascii_uppercase())
            && chars.all(|ch| ch.is_ascii_alphanumeric());
        if valid_tag {
            last_tagged = Some(format!("{tag}: {rest}"));
        }
    }

    last_tagged
}

pub async fn ensure_daemon(options: &DaemonOptions) -> Result<PingResult, ApiError> {
    let client = Client::unix(&options.socket_path)?;

    if let Ok(ping) = client.ping().await {
        return Ok(ping);
    }

    let log_at = fs::metadata(&options.log_path)
        .map(|meta| meta.len() as usize)
        .unwrap_or(0);

    let mut child = spawn_detached_daemon(options)?;
    let deadline = Instant::now() + options.timeout;

    loop {
        if let Ok(ping) = client.ping().await {
            return Ok(ping);
        }

        if let Ok(Some(_status)) = child.try_wait() {
            if let Ok(ping) = client.ping().await {
                return Ok(ping);
            }
            break;
        }

        let now = Instant::now();
        if now >= deadline {
            break;
        }
        let remaining = deadline.saturating_duration_since(now);
        tokio::time::sleep(options.poll_interval.min(remaining)).await;
    }

    let message = extract_tagged_log_line(&options.log_path, log_at).unwrap_or_else(|| {
        format!(
            "vibestd did not come up; see {}",
            options.log_path.display()
        )
    });

    Err(ApiError::DaemonUnavailable {
        socket: options.socket_path.clone(),
        message,
    })
}

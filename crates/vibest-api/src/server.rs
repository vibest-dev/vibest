use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, OpenOptions};
use std::io;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use vibest_api_types::PingResult;
use vibest_sock::{log_path_in, socket_path_in, vibest_home};

use crate::client::Client;
use crate::error::ApiError;

pub const SHUTDOWN_DEADLINE: Duration = Duration::from_secs(10);
pub const SHUTDOWN_FLUSH: Duration = Duration::from_millis(1_500);
pub const SERVER_START_TIMEOUT: Duration = Duration::from_millis(21_500);
pub const SERVER_POLL_INTERVAL: Duration = Duration::from_millis(200);

fn unavailable(socket: &Path, message: impl Into<String>) -> ApiError {
    ApiError::ServerUnavailable {
        socket: socket.to_path_buf(),
        message: message.into(),
        exited: false,
    }
}

pub fn canonical_current_exe() -> io::Result<PathBuf> {
    static STARTED_FROM: OnceLock<PathBuf> = OnceLock::new();
    if let Some(exe) = STARTED_FROM.get() {
        return Ok(exe.clone());
    }
    let raw = env::current_exe()?;
    let exe = fs::canonicalize(&raw).unwrap_or(raw);
    Ok(STARTED_FROM.get_or_init(|| exe).clone())
}

pub fn vibestd_exec_override() -> Option<OsString> {
    env::var_os("VIBEST_SERVER_EXEC").filter(|value| !value.is_empty())
}

pub fn resolve_vibestd_exec_from(
    self_exe: &Path,
    override_exec: Option<&OsStr>,
) -> Result<PathBuf, String> {
    if let Some(explicit) = override_exec.filter(|value| !value.is_empty()) {
        let candidate = PathBuf::from(explicit);
        if candidate.is_file() {
            return Ok(candidate);
        }
        return Err(format!(
            "could not find vibestd (searched: {})",
            candidate.display()
        ));
    }

    let mut searched = Vec::with_capacity(2);
    if let Some(exe_dir) = self_exe.parent() {
        if let Some(pkg_root) = exe_dir.parent() {
            let packaged = pkg_root.join("libexec").join("vibestd");
            if packaged.is_file() {
                return Ok(packaged);
            }
            searched.push(packaged);
        }
        let sibling = exe_dir.join("vibestd");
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
        "could not find vibestd (searched: {paths}); reinstall vibest or run pnpm build"
    ))
}

#[derive(Debug, Clone)]
pub struct ServerOptions {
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

impl ServerOptions {
    pub fn from_env() -> Result<Self, ApiError> {
        let home = vibest_home();
        let socket_path = socket_path_in(&home);
        let log_path = log_path_in(&home);
        let self_exe = canonical_current_exe().map_err(|error| {
            unavailable(
                &socket_path,
                format!("could not locate current executable: {error}"),
            )
        })?;
        let override_exec = vibestd_exec_override();
        let program = resolve_vibestd_exec_from(&self_exe, override_exec.as_deref())
            .map_err(|message| unavailable(&socket_path, message))?;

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
            args: Vec::new(),
            env: extra_env,
            timeout: SERVER_START_TIMEOUT,
            poll_interval: SERVER_POLL_INTERVAL,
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
            timeout: SERVER_START_TIMEOUT,
            poll_interval: SERVER_POLL_INTERVAL,
        }
    }
}

fn spawn_detached_server(options: &ServerOptions) -> Result<Child, ApiError> {
    fs::create_dir_all(&options.vibest_home).map_err(|error| {
        unavailable(
            &options.socket_path,
            format!(
                "failed to create {}: {error}",
                options.vibest_home.display()
            ),
        )
    })?;

    if let Some(parent) = options.log_path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            unavailable(
                &options.socket_path,
                format!("failed to create {}: {error}", parent.display()),
            )
        })?;
    }

    let stdout_file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&options.log_path)
        .map_err(|error| {
            unavailable(
                &options.socket_path,
                format!("failed to open {}: {error}", options.log_path.display()),
            )
        })?;
    let stderr_file = stdout_file.try_clone().map_err(|error| {
        unavailable(
            &options.socket_path,
            format!("failed to clone log handle: {error}"),
        )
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

    command.spawn().map_err(|error| {
        unavailable(
            &options.socket_path,
            format!(
                "vibestd was not started ({}): {error}",
                options.program.display()
            ),
        )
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

pub async fn start_server(options: &ServerOptions) -> Result<PingResult, ApiError> {
    let client = Client::unix(&options.socket_path)?;
    let log_at = fs::metadata(&options.log_path)
        .map(|meta| meta.len() as usize)
        .unwrap_or(0);

    let mut child = spawn_detached_server(options)?;
    let deadline = Instant::now() + options.timeout;
    let mut exited = false;

    loop {
        if let Ok(ping) = client.ping().await {
            return Ok(ping);
        }

        if let Ok(Some(_status)) = child.try_wait() {
            if let Ok(ping) = client.ping().await {
                return Ok(ping);
            }
            exited = true;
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

    Err(ApiError::ServerUnavailable {
        socket: options.socket_path.clone(),
        message,
        exited,
    })
}

pub async fn ensure_server(options: &ServerOptions) -> Result<PingResult, ApiError> {
    let client = Client::unix(&options.socket_path)?;

    if let Ok(ping) = client.ping().await {
        return Ok(ping);
    }

    start_server(options).await
}

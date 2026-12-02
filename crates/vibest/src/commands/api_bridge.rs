use std::env;
use std::future::Future;
use std::path::Path;
use std::process::ExitCode;

use serde::Serialize;
use serde_json::Value;
use vibest_api::{
    ApiError, CallerHeaders, Client, DaemonOptions, ensure_daemon, socket_path_in, vibest_home,
};
use vibest_api_types::{PROTOCOL, PingResult};

use crate::rpc::{
    DispatchOutcome, dispatch_api_error, format_incompatible_daemon, write_stderr_line,
    write_stdout_line,
};

#[derive(Debug)]
pub enum BridgeError {
    Api(ApiError),
    Custom(String),
}

impl From<ApiError> for BridgeError {
    fn from(error: ApiError) -> Self {
        Self::Api(error)
    }
}

pub fn current_directory() -> Option<String> {
    env::current_dir().ok()?.to_str().map(str::to_owned)
}

pub fn resolve_path(cwd: &Path, raw: &str) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    if !raw.starts_with('/') {
        let cwd_str = cwd.to_str()?;
        for segment in cwd_str.split('/') {
            if !segment.is_empty() && segment != "." {
                parts.push(segment);
            }
        }
    }
    for segment in raw.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        Some("/".to_string())
    } else {
        Some(format!("/{}", parts.join("/")))
    }
}

pub fn resolve_from_cwd(raw: &str) -> Option<String> {
    let cwd = env::current_dir().ok()?;
    resolve_path(&cwd, raw)
}

pub fn is_project_prefix(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("prj_") else {
        return false;
    };
    (8..=26).contains(&rest.len()) && rest.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

pub fn write_json_line<T: Serialize>(value: &T) -> Result<ExitCode, BridgeError> {
    let encoded = serde_json::to_string(value)
        .map_err(|error| BridgeError::Custom(format!("InvalidResponse: {error}")))?;
    write_stdout_line(&encoded);
    Ok(ExitCode::SUCCESS)
}

pub fn write_transformed_json<F>(value: Value, transform: F) -> Result<ExitCode, BridgeError>
where
    F: FnOnce(Value) -> Option<Value>,
{
    let transformed = transform(value).ok_or_else(|| {
        BridgeError::Custom("InvalidResponse: unexpected response payload".to_string())
    })?;
    write_json_line(&transformed)
}

pub fn run_vibest<F, Fut>(action: F) -> DispatchOutcome
where
    F: FnOnce(Client, PingResult) -> Fut,
    Fut: Future<Output = Result<ExitCode, BridgeError>>,
{
    let Some(headers) = CallerHeaders::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    let allow_start = headers.session_id.is_none();
    run_vibest_with_headers(headers, allow_start, action)
}

pub fn run_vibest_with_headers<F, Fut>(
    headers: CallerHeaders,
    allow_start: bool,
    action: F,
) -> DispatchOutcome
where
    F: FnOnce(Client, PingResult) -> Fut,
    Fut: Future<Output = Result<ExitCode, BridgeError>>,
{
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            write_stderr_line(&format!("RuntimeError: {error}"));
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
    };

    let result = runtime.block_on(async move {
        let home = vibest_home();
        let socket = socket_path_in(&home);
        let probe = Client::unix(&socket)?;
        let ping = match probe.ping().await {
            Ok(ping) => ping,
            Err(_) => {
                if !allow_start {
                    return Err(BridgeError::Api(ApiError::DaemonUnavailable {
                        message: format!(
                            "vibestd is unreachable on {} (not running, or this process may not connect to its socket); ask the user to check it, or to run: vibest daemon",
                            socket.display()
                        ),
                        socket,
                    }));
                }
                let options = DaemonOptions::from_env()?;
                ensure_daemon(&options).await?
            }
        };

        if ping.protocol != Some(f64::from(PROTOCOL)) {
            return Err(BridgeError::Custom(format_incompatible_daemon(
                &socket, &ping, None,
            )));
        }

        let client = probe.with_headers(headers);
        action(client, ping).await
    });

    match result {
        Ok(code) => DispatchOutcome::Exit(code),
        Err(BridgeError::Custom(message)) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
        Err(BridgeError::Api(error)) => dispatch_api_error(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_path_matches_node_path_resolve() {
        let cwd = Path::new("/Users/dinq/work/repo");
        assert_eq!(
            resolve_path(cwd, ".").as_deref(),
            Some("/Users/dinq/work/repo")
        );
        assert_eq!(
            resolve_path(cwd, "").as_deref(),
            Some("/Users/dinq/work/repo")
        );
        assert_eq!(resolve_path(cwd, "..").as_deref(), Some("/Users/dinq/work"));
        assert_eq!(
            resolve_path(cwd, "../other/sub/").as_deref(),
            Some("/Users/dinq/work/other/sub")
        );
        assert_eq!(
            resolve_path(cwd, "/abs/path/").as_deref(),
            Some("/abs/path")
        );
        assert_eq!(
            resolve_path(cwd, "/abs/../clean/./dir/").as_deref(),
            Some("/clean/dir")
        );
        assert_eq!(resolve_path(cwd, "/").as_deref(), Some("/"));
        assert_eq!(resolve_path(cwd, "/../..").as_deref(), Some("/"));
    }

    #[test]
    fn is_project_prefix_matches_schema_regex() {
        assert!(is_project_prefix("prj_12345678"));
        assert!(is_project_prefix("prj_1234567890abcdef1234567890"));
        assert!(!is_project_prefix("prj_1234567"));
        assert!(!is_project_prefix("prj_1234567890abcdef12345678901"));
        assert!(!is_project_prefix("prj_1234-678"));
        assert!(!is_project_prefix("./prj_12345678"));
    }
}

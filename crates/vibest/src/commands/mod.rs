pub mod auth;
pub mod automation;
pub mod catalog;
pub mod default;
pub mod doctor;
pub mod harness_setup;
pub mod machine;
pub mod mcp;
pub mod onboard;
pub mod project;
pub mod resources;
pub mod run;
pub mod secret;
pub mod server;
pub mod session_links;
pub mod skill;
pub mod status;
pub mod update;

use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{Map, Value};
use vibest_api::{Method, encode_uri_component};

use crate::caller::CallerContext;
use crate::rpc::{block_on, call_ignoring_answer, write_stderr_line};

const PING_TIMEOUT: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, clap::ValueEnum)]
pub enum Format {
    #[default]
    Default,
    Json,
}

impl Format {
    pub fn is_json(self) -> bool {
        self == Self::Json
    }
}

pub(crate) fn is_js_whitespace(ch: char) -> bool {
    ch.is_whitespace() || ch == '\u{FEFF}'
}

pub(crate) fn is_empty_input(text: &str) -> bool {
    text.trim_matches(is_js_whitespace).is_empty()
}

pub(crate) fn read_text_input(raw: &str, what: &str) -> Result<String, ExitCode> {
    let text = if raw == "-" {
        let mut bytes = Vec::new();
        if let Err(error) = io::stdin().read_to_end(&mut bytes) {
            write_stderr_line(&format!("InputError: {error}"));
            return Err(ExitCode::FAILURE);
        }
        String::from_utf8_lossy(&bytes).into_owned()
    } else {
        raw.to_string()
    };
    if is_empty_input(&text) {
        write_stderr_line(&format!("EmptyInput: the {what} is empty"));
        return Err(ExitCode::FAILURE);
    }
    Ok(text)
}

pub(crate) fn resolve_lexical_path(cwd: &Path, raw: &str) -> PathBuf {
    let candidate = if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        cwd.join(raw)
    };
    let mut out = PathBuf::new();
    for component in candidate.components() {
        match component {
            Component::Prefix(prefix) => out.push(prefix.as_os_str()),
            Component::RootDir => out.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(part) => out.push(part),
        }
    }
    out
}

pub fn current_directory() -> Option<String> {
    std::env::current_dir().ok()?.to_str().map(str::to_owned)
}

pub fn resolve_from_cwd(raw: &str) -> Option<String> {
    let cwd = std::env::current_dir().ok()?;
    resolve_lexical_path(&cwd, raw).to_str().map(str::to_owned)
}

pub fn is_project_prefix(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("prj_") else {
        return false;
    };
    (8..=26).contains(&rest.len()) && rest.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

pub(crate) fn strip_null_fields(obj: &mut Map<String, Value>, keys: &[&str]) {
    for &key in keys {
        if obj.get(key).is_some_and(Value::is_null) {
            obj.shift_remove(key);
        }
    }
}

pub(crate) fn probe_ping(socket: &Path) -> Option<Map<String, Value>> {
    let response = vibest_sock::get(socket, "/api/daemon/ping", &[], PING_TIMEOUT).ok()?;
    if !response.is_success() {
        return None;
    }
    let Value::Object(obj) = serde_json::from_slice::<Value>(&response.body).ok()? else {
        return None;
    };
    obj.get("version").and_then(Value::as_str)?;
    Some(obj)
}

pub(crate) fn execute_mutating_void<F>(method: Method, route: &str, on_success: F) -> ExitCode
where
    F: FnOnce() -> Option<()>,
{
    let answered = match CallerContext::from_env() {
        Some(caller) => block_on(call_ignoring_answer(&caller, method, route, None)),
        None => Err("IoError: could not determine current directory".to_string()),
    };
    if let Err(line) = answered {
        write_stderr_line(&line);
        return ExitCode::FAILURE;
    }
    match on_success() {
        Some(()) => ExitCode::SUCCESS,
        None => ExitCode::FAILURE,
    }
}

pub(crate) fn build_query(base: &str, params: &[(&str, Option<&str>)]) -> String {
    let mut route = base.to_string();
    let mut sep = '?';
    for (key, value) in params {
        if let Some(val) = value {
            route.push(sep);
            route.push_str(key);
            route.push('=');
            route.push_str(&encode_uri_component(val));
            sep = '&';
        }
    }
    route
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_path_matches_node_path_resolve() {
        let cwd = Path::new("/Users/dinq/work/repo");
        let resolve = |raw: &str| resolve_lexical_path(cwd, raw).to_str().map(str::to_owned);
        assert_eq!(resolve(".").as_deref(), Some("/Users/dinq/work/repo"));
        assert_eq!(resolve("").as_deref(), Some("/Users/dinq/work/repo"));
        assert_eq!(resolve("..").as_deref(), Some("/Users/dinq/work"));
        assert_eq!(
            resolve("../other/sub/").as_deref(),
            Some("/Users/dinq/work/other/sub")
        );
        assert_eq!(resolve("/abs/path/").as_deref(), Some("/abs/path"));
        assert_eq!(
            resolve("/abs/../clean/./dir/").as_deref(),
            Some("/clean/dir")
        );
        assert_eq!(resolve("/").as_deref(), Some("/"));
        assert_eq!(resolve("/../..").as_deref(), Some("/"));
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

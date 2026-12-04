pub mod api_bridge;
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
use vibest_sock::{Method, encode_uri_component, get};

use crate::rpc::{RpcOutcome, request_json, write_stderr_line};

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

pub(crate) fn strip_null_fields(obj: &mut Map<String, Value>, keys: &[&str]) {
    for &key in keys {
        if obj.get(key).is_some_and(Value::is_null) {
            obj.shift_remove(key);
        }
    }
}

pub(crate) fn probe_ping(socket: &Path) -> Option<Map<String, Value>> {
    let response = get(socket, "/api/daemon/ping", &[], PING_TIMEOUT).ok()?;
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
    match request_json(method, route, None) {
        RpcOutcome::Success(_) => match on_success() {
            Some(()) => ExitCode::SUCCESS,
            None => {
                write_stderr_line("InvalidResponse: failed to encode output");
                ExitCode::FAILURE
            }
        },
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            ExitCode::FAILURE
        }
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

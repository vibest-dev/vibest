use std::env;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use vibest_api_types::{PROTOCOL, headers};

use crate::error::ApiError;

pub fn encode_uri_component(input: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 0x0f) as usize] as char);
        }
    }
    out
}

fn non_empty_env(name: &str) -> Option<String> {
    env::var(name).ok().filter(|value| !value.is_empty())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallerHeaders {
    pub protocol: u32,
    pub caller: Option<String>,
    pub session_id: Option<String>,
    pub project_id: Option<String>,
    pub repository: Option<String>,
    pub harness: Option<String>,
    pub harness_session_id: Option<String>,
    pub cwd: Option<String>,
    pub runtime: Option<String>,
    pub plugin_version: Option<String>,
    pub process: Option<String>,
    pub remote: Option<String>,
    pub remote_project: Option<String>,
    pub remote_by: Option<String>,
    pub token: Option<String>,
}

impl Default for CallerHeaders {
    fn default() -> Self {
        Self::protocol_only()
    }
}

impl CallerHeaders {
    pub fn protocol_only() -> Self {
        Self {
            protocol: PROTOCOL,
            caller: None,
            session_id: None,
            project_id: None,
            repository: None,
            harness: None,
            harness_session_id: None,
            cwd: None,
            runtime: None,
            plugin_version: None,
            process: None,
            remote: None,
            remote_project: None,
            remote_by: None,
            token: None,
        }
    }

    pub fn cli(repository: impl Into<String>) -> Self {
        Self {
            caller: Some("cli".to_string()),
            repository: Some(repository.into()),
            ..Self::protocol_only()
        }
    }

    pub fn session(session_id: impl Into<String>, project_id: Option<String>) -> Self {
        Self {
            caller: Some("session".to_string()),
            session_id: Some(session_id.into()),
            project_id,
            ..Self::protocol_only()
        }
    }

    pub fn from_env() -> Option<Self> {
        let cwd = env::current_dir().ok()?.to_str()?.to_string();
        let session_id = non_empty_env("VIBEST_SESSION_ID");
        let is_session = session_id.is_some();
        Some(Self {
            protocol: PROTOCOL,
            caller: Some(if is_session { "session" } else { "cli" }.to_string()),
            session_id,
            project_id: is_session
                .then(|| non_empty_env("VIBEST_PROJECT_ID"))
                .flatten(),
            repository: Some(cwd.clone()),
            harness: is_session
                .then(|| non_empty_env("VIBEST_HARNESS"))
                .flatten(),
            harness_session_id: None,
            cwd: is_session.then_some(cwd),
            runtime: is_session
                .then(|| non_empty_env("VIBEST_RUNTIME"))
                .flatten(),
            plugin_version: None,
            process: is_session
                .then(|| non_empty_env("VIBEST_PROCESS"))
                .flatten(),
            remote: None,
            remote_project: None,
            remote_by: None,
            token: None,
        })
    }

    pub fn with_protocol(mut self, protocol: u32) -> Self {
        self.protocol = protocol;
        self
    }

    pub fn with_caller(mut self, caller: impl Into<String>) -> Self {
        self.caller = Some(caller.into());
        self
    }

    pub fn with_session_id(mut self, session_id: impl Into<String>) -> Self {
        self.session_id = Some(session_id.into());
        self
    }

    pub fn with_project_id(mut self, project_id: impl Into<String>) -> Self {
        self.project_id = Some(project_id.into());
        self
    }

    pub fn with_repository(mut self, repository: impl Into<String>) -> Self {
        self.repository = Some(repository.into());
        self
    }

    pub fn with_cwd(mut self, cwd: impl Into<String>) -> Self {
        self.cwd = Some(cwd.into());
        self
    }

    pub fn with_token(mut self, token: impl Into<String>) -> Self {
        self.token = Some(token.into());
        self
    }

    pub fn to_header_map(&self) -> Result<HeaderMap, ApiError> {
        let mut map = HeaderMap::new();
        insert_header(&mut map, headers::PROTOCOL, &self.protocol.to_string())?;

        let encoded_cwd = self.cwd.as_deref().map(encode_uri_component);
        let optional_entries = [
            (headers::CALLER, self.caller.as_deref()),
            (headers::SESSION_ID, self.session_id.as_deref()),
            (headers::PROJECT_ID, self.project_id.as_deref()),
            (headers::REPOSITORY, self.repository.as_deref()),
            (headers::HARNESS, self.harness.as_deref()),
            (
                headers::HARNESS_SESSION_ID,
                self.harness_session_id.as_deref(),
            ),
            (headers::CWD, encoded_cwd.as_deref()),
            (headers::RUNTIME, self.runtime.as_deref()),
            (headers::PLUGIN_VERSION, self.plugin_version.as_deref()),
            (headers::PROCESS, self.process.as_deref()),
            (headers::REMOTE, self.remote.as_deref()),
            (headers::REMOTE_PROJECT, self.remote_project.as_deref()),
            (headers::REMOTE_BY, self.remote_by.as_deref()),
            (headers::TOKEN, self.token.as_deref()),
        ];

        for (name, value) in optional_entries {
            if let Some(value) = value {
                insert_header(&mut map, name, value)?;
            }
        }

        Ok(map)
    }
}

fn insert_header(map: &mut HeaderMap, name: &str, value: &str) -> Result<(), ApiError> {
    let header_name =
        HeaderName::from_bytes(name.as_bytes()).map_err(|_| ApiError::InvalidHeader {
            name: name.to_string(),
            value: value.to_string(),
        })?;
    let header_value = HeaderValue::from_str(value).map_err(|_| ApiError::InvalidHeader {
        name: name.to_string(),
        value: value.to_string(),
    })?;
    map.insert(header_name, header_value);
    Ok(())
}

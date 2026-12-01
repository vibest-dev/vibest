pub mod http;
pub mod timestamp;

use std::env;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

pub use http::{
    Method, RequestError, Response, delete, get, is_valid_route, parse_response, post, put, request,
};
pub use timestamp::{format_utc_iso8601, utc_now_iso};

pub const PROTOCOL: u32 = 20;

pub fn vibest_home() -> PathBuf {
    match env::var_os("VIBEST_HOME") {
        Some(value) if !value.is_empty() => PathBuf::from(value),
        _ => {
            let user_home = env::var_os("HOME").unwrap_or_default();
            PathBuf::from(user_home).join(".vibest")
        }
    }
}

pub fn socket_path_in(vibest_home: &Path) -> PathBuf {
    vibest_home.join("vibest.sock")
}

pub fn socket_path() -> PathBuf {
    socket_path_in(&vibest_home())
}

pub fn log_path_in(vibest_home: &Path) -> PathBuf {
    vibest_home.join("vibestd.log")
}

pub fn log_path() -> PathBuf {
    log_path_in(&vibest_home())
}

pub fn append_daemon_log(vibest_home: &Path, line: &str) {
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path_in(vibest_home))
    {
        let _ = file.write_all(line.as_bytes());
        if !line.ends_with('\n') {
            let _ = file.write_all(b"\n");
        }
    }
}

pub fn set_header(headers: &mut Vec<(String, String)>, name: String, value: String) {
    if let Some((_, existing)) = headers
        .iter_mut()
        .find(|(key, _)| key.eq_ignore_ascii_case(&name))
    {
        *existing = value;
    } else {
        headers.push((name, value));
    }
}

pub fn header_value<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

fn non_empty_env(name: &str) -> Option<String> {
    env::var(name).ok().filter(|v| !v.is_empty())
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct VibestHeaders {
    pub caller: Option<String>,
    pub session_id: Option<String>,
    pub project_id: Option<String>,
    pub process: Option<String>,
    pub cwd: Option<String>,
}

impl VibestHeaders {
    pub fn from_env() -> Self {
        let session_id = non_empty_env("VIBEST_SESSION_ID");
        let caller = if session_id.is_some() {
            "session"
        } else {
            "cli"
        };
        let project_id = non_empty_env("VIBEST_PROJECT_ID");
        let process = non_empty_env("VIBEST_PROCESS");
        let cwd = env::current_dir()
            .ok()
            .and_then(|path| path.into_os_string().into_string().ok());

        Self {
            caller: Some(caller.to_string()),
            session_id,
            project_id,
            process,
            cwd,
        }
    }

    pub fn to_headers(&self) -> Vec<(String, String)> {
        let mut headers = Vec::with_capacity(6);
        headers.push(("vibest-protocol".to_string(), PROTOCOL.to_string()));
        if let Some(caller) = &self.caller {
            headers.push(("vibest-caller".to_string(), caller.clone()));
        }
        if let Some(session_id) = &self.session_id {
            headers.push(("vibest-session-id".to_string(), session_id.clone()));
        }
        if let Some(project_id) = &self.project_id {
            headers.push(("vibest-project-id".to_string(), project_id.clone()));
        }
        if let Some(process) = &self.process {
            headers.push(("vibest-process".to_string(), process.clone()));
        }
        if let Some(cwd) = &self.cwd {
            headers.push(("vibest-cwd".to_string(), cwd.clone()));
        }
        headers
    }
}

pub fn standard_headers(spec: &VibestHeaders) -> Vec<(String, String)> {
    spec.to_headers()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = PathBuf::from(format!("/tmp/vs-unit-{}-{label}-{id}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn protocol_matches_typescript_schema() {
        let ts_version = include_str!("../../../packages/schema/src/version.ts");
        let expected = format!("PROTOCOL = {PROTOCOL}");
        assert!(
            ts_version.contains(&expected),
            "expected {expected:?} in packages/schema/src/version.ts, got: {ts_version:?}"
        );
    }

    #[test]
    fn socket_and_log_paths_join_home() {
        let home = Path::new("/tmp/custom-vibest");
        assert_eq!(
            socket_path_in(home),
            PathBuf::from("/tmp/custom-vibest/vibest.sock")
        );
        assert_eq!(
            log_path_in(home),
            PathBuf::from("/tmp/custom-vibest/vibestd.log")
        );
    }

    #[test]
    fn standard_headers_emits_only_present_fields() {
        let full = VibestHeaders {
            caller: Some("session".to_string()),
            session_id: Some("ses_1".to_string()),
            project_id: Some("prj_2".to_string()),
            process: Some("42".to_string()),
            cwd: Some("/tmp/repo".to_string()),
        };
        let headers = standard_headers(&full);
        assert_eq!(header_value(&headers, "vibest-protocol"), Some("20"));
        assert_eq!(header_value(&headers, "vibest-caller"), Some("session"));
        assert_eq!(header_value(&headers, "vibest-session-id"), Some("ses_1"));
        assert_eq!(header_value(&headers, "vibest-project-id"), Some("prj_2"));
        assert_eq!(header_value(&headers, "vibest-process"), Some("42"));
        assert_eq!(header_value(&headers, "vibest-cwd"), Some("/tmp/repo"));

        let minimal = VibestHeaders {
            caller: Some("cli".to_string()),
            ..Default::default()
        };
        let minimal_headers = standard_headers(&minimal);
        assert_eq!(
            header_value(&minimal_headers, "vibest-protocol"),
            Some("20")
        );
        assert_eq!(header_value(&minimal_headers, "vibest-caller"), Some("cli"));
        assert_eq!(header_value(&minimal_headers, "vibest-session-id"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-project-id"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-process"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-cwd"), None);
    }

    #[test]
    fn append_daemon_log_creates_and_appends_with_newlines() {
        let dir = TempDir::new("log");
        append_daemon_log(&dir.0, "first line");
        append_daemon_log(&dir.0, "second line\n");
        let content = fs::read_to_string(log_path_in(&dir.0)).expect("read vibestd.log");
        assert_eq!(content, "first line\nsecond line\n");
    }
}

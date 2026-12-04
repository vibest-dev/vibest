pub mod http;
pub mod timestamp;

use std::env;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

pub use http::{
    Method, RequestError, Response, delete, get, is_valid_route, parse_response, patch, post, put,
    request,
};
pub use timestamp::{format_utc_iso8601, utc_now_iso};

include!(concat!(env!("OUT_DIR"), "/protocol.rs"));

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

pub fn log_path_in(vibest_home: &Path) -> PathBuf {
    vibest_home.join("vibestd.log")
}

pub fn append_server_log(vibest_home: &Path, line: &str) {
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path_in(vibest_home))
    {
        if line.ends_with('\n') {
            let _ = file.write_all(line.as_bytes());
        } else {
            let mut buf = Vec::with_capacity(line.len() + 1);
            buf.extend_from_slice(line.as_bytes());
            buf.push(b'\n');
            let _ = file.write_all(&buf);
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

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct VibestHeaders {
    pub caller: Option<String>,
    pub session_id: Option<String>,
    pub project_id: Option<String>,
    pub harness: Option<String>,
    pub runtime: Option<String>,
    pub process: Option<String>,
    pub cwd: Option<String>,
    pub repository: Option<String>,
}

impl VibestHeaders {
    pub fn to_headers(&self) -> Vec<(String, String)> {
        let mut headers = Vec::with_capacity(9);
        headers.push(("vibest-protocol".to_string(), PROTOCOL.to_string()));
        let encoded_cwd = self.cwd.as_deref().map(encode_uri_component);
        for (name, value) in [
            ("vibest-caller", self.caller.as_deref()),
            ("vibest-session-id", self.session_id.as_deref()),
            ("vibest-project-id", self.project_id.as_deref()),
            ("vibest-harness", self.harness.as_deref()),
            ("vibest-runtime", self.runtime.as_deref()),
            ("vibest-process", self.process.as_deref()),
            ("vibest-cwd", encoded_cwd.as_deref()),
            ("vibest-repository", self.repository.as_deref()),
        ] {
            if let Some(value) = value {
                headers.push((name.to_string(), value.to_string()));
            }
        }
        headers
    }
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
        let parsed = ts_version
            .lines()
            .find_map(|line| line.trim().strip_prefix("export const PROTOCOL ="))
            .expect("expected `export const PROTOCOL = <n>` in packages/schema/src/version.ts")
            .trim()
            .trim_end_matches(';')
            .parse::<u32>()
            .expect("parse PROTOCOL integer");
        assert_eq!(parsed, PROTOCOL);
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
    fn vibest_headers_emits_present_fields_and_encodes_cwd() {
        let full = VibestHeaders {
            caller: Some("session".to_string()),
            session_id: Some("ses_1".to_string()),
            project_id: Some("prj_2".to_string()),
            harness: Some("pi".to_string()),
            runtime: Some("hc".to_string()),
            process: Some("42".to_string()),
            cwd: Some("/tmp/my repo/100%/中文/a-_.!~*'()".to_string()),
            repository: Some("/tmp/my repo".to_string()),
        };
        let headers = full.to_headers();
        assert_eq!(header_value(&headers, "vibest-protocol"), Some("21"));
        assert_eq!(header_value(&headers, "vibest-caller"), Some("session"));
        assert_eq!(header_value(&headers, "vibest-session-id"), Some("ses_1"));
        assert_eq!(header_value(&headers, "vibest-project-id"), Some("prj_2"));
        assert_eq!(header_value(&headers, "vibest-harness"), Some("pi"));
        assert_eq!(header_value(&headers, "vibest-runtime"), Some("hc"));
        assert_eq!(header_value(&headers, "vibest-process"), Some("42"));
        assert_eq!(
            header_value(&headers, "vibest-cwd"),
            Some("%2Ftmp%2Fmy%20repo%2F100%25%2F%E4%B8%AD%E6%96%87%2Fa-_.!~*'()")
        );
        assert_eq!(
            header_value(&headers, "vibest-repository"),
            Some("/tmp/my repo")
        );

        let minimal = VibestHeaders {
            caller: Some("cli".to_string()),
            ..Default::default()
        };
        let minimal_headers = minimal.to_headers();
        assert_eq!(
            header_value(&minimal_headers, "vibest-protocol"),
            Some("21")
        );
        assert_eq!(header_value(&minimal_headers, "vibest-caller"), Some("cli"));
        assert_eq!(header_value(&minimal_headers, "vibest-session-id"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-project-id"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-harness"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-runtime"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-process"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-cwd"), None);
        assert_eq!(header_value(&minimal_headers, "vibest-repository"), None);
    }

    #[test]
    fn append_server_log_creates_and_appends_with_newlines() {
        let dir = TempDir::new("log");
        append_server_log(&dir.0, "first line");
        append_server_log(&dir.0, "second line\n");
        let content = fs::read_to_string(log_path_in(&dir.0)).expect("read vibestd.log");
        assert_eq!(content, "first line\nsecond line\n");
    }
}

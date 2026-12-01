mod http;
mod timestamp;

use std::env;
use std::fs::OpenOptions;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use http::Attempt;

const PROTOCOL: u32 = 20;
const USAGE: &str = "usage: vibest harness hook <route> [header: value]...\n";
const RETRY_DELAYS_MS: [u64; 3] = [100, 300, 900];
const ATTEMPT_TIMEOUT: Duration = Duration::from_millis(5_000);

#[derive(Debug, Clone)]
pub(crate) struct HookEnv {
    vibest_home: PathBuf,
    session_id: String,
    project_id: String,
    process: Option<String>,
}

impl HookEnv {
    fn from_process_env() -> Self {
        let vibest_home = match env::var_os("VIBEST_HOME") {
            Some(value) if !value.is_empty() => PathBuf::from(value),
            _ => {
                let user_home = env::var_os("HOME").unwrap_or_default();
                PathBuf::from(user_home).join(".vibest")
            }
        };
        let session_id = env::var("VIBEST_SESSION_ID").unwrap_or_default();
        let project_id = env::var("VIBEST_PROJECT_ID").unwrap_or_default();
        let process = env::var("VIBEST_PROCESS").ok().filter(|v| !v.is_empty());

        Self {
            vibest_home,
            session_id,
            project_id,
            process,
        }
    }
}

fn set_header(headers: &mut Vec<(String, String)>, name: String, value: String) {
    if let Some((_, existing)) = headers.iter_mut().find(|(key, _)| *key == name) {
        *existing = value;
    } else {
        headers.push((name, value));
    }
}

fn header_value<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.as_str())
}

pub(crate) fn build_headers(env: &HookEnv, header_lines: &[String]) -> Vec<(String, String)> {
    let mut headers = vec![
        ("content-type".to_string(), "text/plain".to_string()),
        ("vibest-protocol".to_string(), PROTOCOL.to_string()),
        ("vibest-caller".to_string(), "session".to_string()),
        ("vibest-session-id".to_string(), env.session_id.clone()),
        ("vibest-project-id".to_string(), env.project_id.clone()),
    ];

    if let Some(process) = &env.process {
        headers.push(("vibest-process".to_string(), process.clone()));
    }

    for line in header_lines {
        if let Some((name, value)) = line.split_once(':') {
            let key = name.trim().to_ascii_lowercase();
            if !key.is_empty() {
                set_header(&mut headers, key, value.trim().to_string());
            }
        }
    }

    headers
}

pub(crate) fn post_with_retry(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    retry_delays_ms: &[u64],
    attempt_timeout: Duration,
) -> Attempt {
    for &delay_ms in retry_delays_ms {
        let attempt = http::post(socket_path, route, headers, body, attempt_timeout);
        match attempt {
            Attempt::Ok { .. } => return attempt,
            Attempt::Failed { retry: false, .. } => return attempt,
            Attempt::Failed { retry: true, .. } => {
                thread::sleep(Duration::from_millis(delay_ms));
            }
        }
    }

    http::post(socket_path, route, headers, body, attempt_timeout)
}

fn append_failure_log(home: &Path, headers: &[(String, String)], route: &str, detail: &str) {
    let harness = header_value(headers, "vibest-harness").unwrap_or("hook");
    let session_id = header_value(headers, "vibest-session-id").unwrap_or("");
    let line = format!(
        "{} vibest: {harness} {route} of session {session_id} did not reach vibestd ({detail})\n",
        timestamp::utc_iso8601_now(),
    );

    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(home.join("vibestd.log"))
    {
        let _ = file.write_all(line.as_bytes());
    }
}

fn is_valid_route(route: &str) -> bool {
    route.starts_with('/')
        && !route
            .chars()
            .any(|ch| ch == '\r' || ch == '\n' || ch == ' ')
}

fn parse_args(args: &[String]) -> Option<(&str, &[String])> {
    let (route, header_lines) = args.split_first()?;
    if !is_valid_route(route) {
        return None;
    }
    Some((route, header_lines))
}

fn run_route(
    route: &str,
    header_lines: &[String],
    env: &HookEnv,
    body: &[u8],
    stdout: &mut dyn Write,
    stderr: &mut dyn Write,
) -> u8 {
    let headers = build_headers(env, header_lines);
    let socket_path = env.vibest_home.join("vibest.sock");
    let result = post_with_retry(
        &socket_path,
        route,
        &headers,
        body,
        &RETRY_DELAYS_MS,
        ATTEMPT_TIMEOUT,
    );

    match result {
        Attempt::Ok { body } => {
            let _ = stdout.write_all(&body);
            0
        }
        Attempt::Failed { reason, detail, .. } => {
            append_failure_log(&env.vibest_home, &headers, route, &detail);
            let _ = writeln!(stderr, "{reason}");
            1
        }
    }
}

pub fn run_from_stdio(args: &[String]) -> u8 {
    let mut stdout = io::stdout().lock();
    let mut stderr = io::stderr().lock();
    let Some((route, header_lines)) = parse_args(args) else {
        let _ = stderr.write_all(USAGE.as_bytes());
        return 2;
    };

    let mut body = Vec::new();
    if let Err(error) = io::stdin().read_to_end(&mut body) {
        let _ = writeln!(stderr, "vibest harness hook failed (stdin: {error})");
        return 1;
    }

    let env = HookEnv::from_process_env();
    run_route(route, header_lines, &env, &body, &mut stdout, &mut stderr)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::net::UnixListener;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = PathBuf::from(format!("/tmp/vh-unit-{}-{label}-{id}", std::process::id()));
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
    fn builds_identity_headers_and_applies_overrides() {
        let env = HookEnv {
            vibest_home: PathBuf::from("/tmp/vibest"),
            session_id: "ses_123".to_string(),
            project_id: "prj_456".to_string(),
            process: Some("proc_789".to_string()),
        };
        let overrides = vec![
            "Content-Type: application/json".to_string(),
            "vibest-harness: cursor".to_string(),
            "vibest-plugin-version: 0.0.2".to_string(),
        ];

        let headers = build_headers(&env, &overrides);

        assert_eq!(
            header_value(&headers, "content-type"),
            Some("application/json")
        );
        assert_eq!(header_value(&headers, "vibest-protocol"), Some("20"));
        assert_eq!(header_value(&headers, "vibest-caller"), Some("session"));
        assert_eq!(header_value(&headers, "vibest-session-id"), Some("ses_123"));
        assert_eq!(header_value(&headers, "vibest-project-id"), Some("prj_456"));
        assert_eq!(header_value(&headers, "vibest-process"), Some("proc_789"));
        assert_eq!(header_value(&headers, "vibest-harness"), Some("cursor"));
        assert_eq!(
            header_value(&headers, "vibest-plugin-version"),
            Some("0.0.2")
        );
    }

    #[test]
    fn omits_vibest_process_when_unset() {
        let env = HookEnv {
            vibest_home: PathBuf::from("/tmp/vibest"),
            session_id: String::new(),
            project_id: String::new(),
            process: None,
        };

        let headers = build_headers(&env, &[]);

        assert_eq!(header_value(&headers, "content-type"), Some("text/plain"));
        assert_eq!(header_value(&headers, "vibest-process"), None);
    }

    #[test]
    fn timeout_does_not_retry() {
        let dir = TempDir::new("timeout");
        let socket_path = dir.0.join("vibest.sock");
        let listener = UnixListener::bind(&socket_path).expect("bind socket");
        let attempts = Arc::new(AtomicUsize::new(0));
        let server_attempts = Arc::clone(&attempts);

        let handle = thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                server_attempts.fetch_add(1, Ordering::SeqCst);
                thread::sleep(Duration::from_millis(400));
                drop(stream);
            }
        });

        let headers = build_headers(
            &HookEnv {
                vibest_home: dir.0.clone(),
                session_id: "ses_t".to_string(),
                project_id: "prj_t".to_string(),
                process: None,
            },
            &[],
        );

        let result = post_with_retry(
            &socket_path,
            "/api/hook/slow",
            &headers,
            b"{}",
            &[10, 20, 30],
            Duration::from_millis(100),
        );

        handle.join().expect("join server");

        assert_eq!(attempts.load(Ordering::SeqCst), 1);
        match result {
            Attempt::Failed { retry, reason, .. } => {
                assert!(!retry);
                assert_eq!(reason, "vibest harness hook failed (timeout)");
            }
            Attempt::Ok { .. } => panic!("expected timeout failure"),
        }
    }
}

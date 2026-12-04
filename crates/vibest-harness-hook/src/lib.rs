use std::env;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use vibest_sock::{
    RequestError, VibestHeaders, append_server_log, header_value, is_valid_route, post, set_header,
    socket_path_in, utc_now_iso, vibest_home,
};

const USAGE: &str = "usage: vibest harness hook <route> [header: value]...\n";
const RETRY_DELAYS_MS: [u64; 3] = [100, 300, 900];
const ATTEMPT_TIMEOUT: Duration = Duration::from_millis(5_000);

#[derive(Debug, Clone, PartialEq, Eq)]
enum Attempt {
    Ok {
        body: Vec<u8>,
    },
    Failed {
        retry: bool,
        reason: String,
        detail: String,
    },
}

fn failed(retry: bool, reason: impl Into<String>, detail: impl Into<String>) -> Attempt {
    Attempt::Failed {
        retry,
        reason: reason.into(),
        detail: detail.into(),
    }
}

#[derive(Debug, Clone)]
struct HookEnv {
    vibest_home: PathBuf,
    session_id: String,
    project_id: String,
    process: Option<String>,
}

impl HookEnv {
    fn from_process_env() -> Self {
        let vibest_home = vibest_home();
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

fn build_headers(env: &HookEnv, header_lines: &[String]) -> Vec<(String, String)> {
    let mut headers = vec![("content-type".to_string(), "text/plain".to_string())];
    headers.extend(
        VibestHeaders {
            caller: Some("session".to_string()),
            session_id: Some(env.session_id.clone()),
            project_id: Some(env.project_id.clone()),
            process: env.process.clone(),
            ..Default::default()
        }
        .to_headers(),
    );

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

fn post_once(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
) -> Attempt {
    match post(socket_path, route, headers, body, timeout) {
        Ok(response) if response.is_success() => Attempt::Ok {
            body: response.body,
        },
        Ok(response) => {
            let text = String::from_utf8_lossy(&response.body);
            failed(
                response.status == 503,
                format!("vibest harness hook failed (HTTP {})", response.status),
                format!("http={}: {text}", response.status),
            )
        }
        Err(RequestError::Unreachable { code, message }) => {
            failed(true, "vibestd unreachable", format!("{code}: {message}"))
        }
        Err(RequestError::Timeout) => failed(
            false,
            "vibest harness hook failed (timeout)",
            "timeout: request timed out",
        ),
        Err(RequestError::Io { code, message }) => failed(
            false,
            format!("vibest harness hook failed ({code})"),
            format!("{code}: {message}"),
        ),
        Err(RequestError::InvalidResponse(detail)) => {
            failed(false, "vibest harness hook failed (response)", detail)
        }
    }
}

fn post_with_retry(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    retry_delays_ms: &[u64],
    attempt_timeout: Duration,
) -> Attempt {
    for &delay_ms in retry_delays_ms {
        let attempt = post_once(socket_path, route, headers, body, attempt_timeout);
        match attempt {
            Attempt::Ok { .. } => return attempt,
            Attempt::Failed { retry: false, .. } => return attempt,
            Attempt::Failed { retry: true, .. } => {
                thread::sleep(Duration::from_millis(delay_ms));
            }
        }
    }

    post_once(socket_path, route, headers, body, attempt_timeout)
}

fn append_failure_log(home: &Path, headers: &[(String, String)], route: &str, detail: &str) {
    let harness = header_value(headers, "vibest-harness").unwrap_or("hook");
    let session_id = header_value(headers, "vibest-session-id").unwrap_or("");
    let line = format!(
        "timestamp={} level=WARN run=hook message=\"did not reach vibestd\" harness={} route={} session.id={} detail={}",
        utc_now_iso(),
        logfmt_value(harness),
        logfmt_value(route),
        logfmt_value(session_id),
        logfmt_value(detail),
    );
    append_server_log(home, &line);
}

fn logfmt_value(value: &str) -> String {
    let bare = !value.is_empty()
        && !value
            .chars()
            .any(|c| c.is_whitespace() || c == '=' || c == '"' || c == '\\');
    if bare {
        return value.to_string();
    }
    let mut quoted = String::with_capacity(value.len() + 2);
    quoted.push('"');
    for c in value.chars() {
        match c {
            '"' => quoted.push_str("\\\""),
            '\\' => quoted.push_str("\\\\"),
            '\n' => quoted.push_str("\\n"),
            '\r' => quoted.push_str("\\r"),
            '\t' => quoted.push_str("\\t"),
            c => quoted.push(c),
        }
    }
    quoted.push('"');
    quoted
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
    let socket_path = socket_path_in(&env.vibest_home);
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
        assert_eq!(header_value(&headers, "vibest-protocol"), Some("21"));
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

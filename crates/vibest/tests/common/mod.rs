#![allow(dead_code)]

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

pub const BIN: &str = env!("CARGO_BIN_EXE_vibest");

pub struct TempDir(pub PathBuf);

impl TempDir {
    pub fn new(label: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vb-it-{}-{label}-{id}", std::process::id()));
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

pub struct CapturedRequest {
    pub method: String,
    pub route: String,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}

pub fn write_executable(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent dirs");
    }
    fs::write(path, content).expect("write script");
    let mut perms = fs::metadata(path).expect("stat script").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).expect("chmod script");
}

pub fn stub_cli_script() -> &'static str {
    "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n"
}

pub fn stub_cli_stdin_script() -> &'static str {
    "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\nprintf 'STDIN:'\ncat\n"
}

pub fn forbid_cli_script(sentinel: &Path) -> String {
    format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display())
}

pub fn read_http_request(stream: &mut impl Read) -> CapturedRequest {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    reader.read_line(&mut request_line).expect("request line");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let route = parts.next().unwrap_or("").to_string();

    let mut headers = BTreeMap::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).expect("header line");
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((key, value)) = trimmed.split_once(':') {
            headers.insert(key.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }

    let content_len = headers
        .get("content-length")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    let mut body_bytes = vec![0u8; content_len];
    if content_len > 0 {
        reader.read_exact(&mut body_bytes).expect("request body");
    }

    CapturedRequest {
        method,
        route,
        headers,
        body: String::from_utf8_lossy(&body_bytes).into_owned(),
    }
}

pub fn write_json_response(stream: &mut impl Write, status_line: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream
        .write_all(response.as_bytes())
        .expect("write response");
}

pub fn spawn_one_shot_server(
    socket_path: &Path,
    status_line: &'static str,
    body: &'static str,
) -> thread::JoinHandle<CapturedRequest> {
    let listener = UnixListener::bind(socket_path).expect("bind mock server socket");
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept connection");
        let captured = read_http_request(&mut stream);
        write_json_response(&mut stream, status_line, body);
        captured
    })
}

pub fn spawn_scripted_server(
    socket_path: &Path,
    steps: Vec<Option<(&'static str, String)>>,
) -> thread::JoinHandle<Vec<CapturedRequest>> {
    let listener = UnixListener::bind(socket_path).expect("bind scripted server socket");
    thread::spawn(move || {
        let mut captured = Vec::with_capacity(steps.len());
        for step in steps {
            let (mut stream, _) = listener.accept().expect("accept connection");
            captured.push(read_http_request(&mut stream));
            if let Some((status_line, body)) = step {
                write_json_response(&mut stream, status_line, &body);
            }
        }
        captured
    })
}

pub fn base_command(vibest_home: &Path, stub: &Path, workdir: &Path) -> Command {
    let mut cmd = Command::new(BIN);
    cmd.current_dir(workdir)
        .env("VIBEST_HOME", vibest_home)
        .env("VIBEST_SERVER_EXEC", stub)
        .env_remove("VIBEST_SESSION_ID")
        .env_remove("VIBEST_PROJECT_ID")
        .env_remove("VIBEST_HARNESS")
        .env_remove("VIBEST_RUNTIME")
        .env_remove("VIBEST_PROCESS");
    cmd
}

pub fn run_with_stdin(cmd: &mut Command, payload: &[u8]) -> Output {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn command with stdin");
    let bytes = payload.to_vec();
    let writer = child.stdin.take().map(|mut stdin| {
        thread::spawn(move || {
            let _ = stdin.write_all(&bytes);
        })
    });
    let out = child.wait_with_output().expect("wait command with stdin");
    if let Some(handle) = writer {
        handle.join().expect("join stdin writer");
    }
    out
}

pub fn ping_body(requests: bool) -> String {
    format!(
        r#"{{"protocol":{},"version":"0.0.1","capabilities":{{"requests":{requests}}}}}"#,
        vibest_api_types::PROTOCOL
    )
}

pub fn is_uuid_v4(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 36
        && bytes[8] == b'-'
        && bytes[13] == b'-'
        && bytes[14] == b'4'
        && bytes[18] == b'-'
        && matches!(bytes[19], b'8' | b'9' | b'a' | b'b')
        && bytes[23] == b'-'
        && bytes
            .iter()
            .all(|&b| b == b'-' || b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

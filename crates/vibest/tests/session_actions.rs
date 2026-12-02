use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

const BIN: &str = env!("CARGO_BIN_EXE_vibest");

struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vb-act-{}-{label}-{id}", std::process::id()));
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

struct CapturedRequest {
    method: String,
    route: String,
    headers: BTreeMap<String, String>,
    body: String,
}

fn write_executable(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent dirs");
    }
    fs::write(path, content).expect("write script");
    let mut perms = fs::metadata(path).expect("stat script").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).expect("chmod script");
}

fn stub_cli_script() -> &'static str {
    "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n"
}

fn stub_cli_stdin_script() -> &'static str {
    "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\nprintf 'STDIN:'\ncat\n"
}

fn forbid_cli_script(sentinel: &Path) -> String {
    format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display())
}

fn read_http_request(stream: &mut impl Read) -> CapturedRequest {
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

fn spawn_one_shot_server(
    socket_path: &Path,
    status_line: &'static str,
    body: &'static str,
) -> thread::JoinHandle<CapturedRequest> {
    let listener = UnixListener::bind(socket_path).expect("bind mock daemon socket");
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept connection");
        let captured = read_http_request(&mut stream);
        let response = format!(
            "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream
            .write_all(response.as_bytes())
            .expect("write response");
        captured
    })
}

fn spawn_drop_server(socket_path: &Path) -> thread::JoinHandle<CapturedRequest> {
    let listener = UnixListener::bind(socket_path).expect("bind mock drop socket");
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept connection");
        read_http_request(&mut stream)
    })
}

fn base_command(vibest_home: &Path, stub: &Path, workdir: &Path) -> Command {
    let mut cmd = Command::new(BIN);
    cmd.current_dir(workdir)
        .env("VIBEST_HOME", vibest_home)
        .env("VIBEST_CLI_EXEC", stub)
        .env_remove("VIBEST_SESSION_ID")
        .env_remove("VIBEST_PROJECT_ID")
        .env_remove("VIBEST_HARNESS")
        .env_remove("VIBEST_RUNTIME")
        .env_remove("VIBEST_PROCESS");
    cmd
}

#[test]
fn send_inline_and_machine_match_request_and_output_json() {
    let dir = TempDir::new("send-inline");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let server = spawn_one_shot_server(&sock, "200 OK", r#"{"id":"ses_full"}"#);
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "--", "-hello world"])
        .env("VIBEST_SESSION_ID", "ses_caller")
        .env("VIBEST_PROJECT_ID", "prj_1")
        .output()
        .expect("run vibest send");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert!(out.stderr.is_empty());
    assert_eq!(req.method, "POST");
    assert_eq!(req.route, "/api/session/ses_1/send");
    assert_eq!(
        req.headers.get("content-type").map(String::as_str),
        Some("application/json")
    );
    assert_eq!(
        req.headers.get("vibest-caller").map(String::as_str),
        Some("session")
    );
    assert_eq!(
        req.headers.get("vibest-session-id").map(String::as_str),
        Some("ses_caller")
    );
    assert_eq!(req.body, r#"{"message":"-hello world"}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"id\":\"ses_full\",\"queued\":true}\n"
    );

    let _ = fs::remove_file(&sock);
    let server = spawn_one_shot_server(&sock, "200 OK", r#"{"id":"ses_remote","machine":"mini"}"#);
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "--machine", "mini", "ses_r", "ping"])
        .output()
        .expect("run vibest send remote");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_r/send");
    assert_eq!(req.body, r#"{"machine":"mini","message":"ping"}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"id\":\"ses_remote\",\"machine\":\"mini\",\"queued\":true}\n"
    );
}

#[test]
fn send_stdin_reads_message_rejects_empty_and_preserves_stdin_on_unreachable_fallback() {
    let dir = TempDir::new("send-stdin");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let server = spawn_one_shot_server(&sock, "200 OK", r#"{"id":"ses_1"}"#);
    let mut child = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn vibest send stdin");
    child
        .stdin
        .take()
        .expect("stdin")
        .write_all(b"line 1\nline 2\n")
        .expect("write stdin");
    let out = child.wait_with_output().expect("wait send stdin");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(req.body, r#"{"message":"line 1\nline 2\n"}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"id\":\"ses_1\",\"queued\":true}\n"
    );

    let empty = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "   "])
        .output()
        .expect("run empty send");
    assert_eq!(empty.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(empty.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&empty.stderr),
        "EmptyInput: the message is empty\n"
    );

    let _ = fs::remove_file(&sock);
    let stdin_stub = dir.0.join("stub-stdin-cli");
    write_executable(&stdin_stub, stub_cli_stdin_script());
    let mut fallback = base_command(&dir.0, &stdin_stub, &dir.0)
        .args(["send", "ses_1", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn stdin fallback");
    fallback
        .stdin
        .take()
        .expect("stdin")
        .write_all(b"preserved payload")
        .expect("write fallback stdin");
    let fallback_out = fallback.wait_with_output().expect("wait fallback");
    assert!(fallback_out.status.success(), "failed: {:?}", fallback_out);
    assert_eq!(
        String::from_utf8_lossy(&fallback_out.stdout),
        "ARGC:3\nARG:send\nARG:ses_1\nARG:-\nSTDIN:preserved payload"
    );
}

#[test]
fn interrupt_stop_and_archive_match_http_contracts_and_stdout() {
    let dir = TempDir::new("actions");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let interrupt_body = r#"{"id":"ses_1","message":"interrupted"}"#;
    let server = spawn_one_shot_server(&sock, "200 OK", interrupt_body);
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["interrupt", "ses_1", "--machine", "mini"])
        .output()
        .expect("run interrupt");
    let req = server.join().expect("join server");
    assert!(out.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.method, "POST");
    assert_eq!(req.route, "/api/session/ses_1/interrupt?machine=mini");
    assert!(!req.headers.contains_key("content-type"));
    assert!(req.body.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        format!("{interrupt_body}\n")
    );

    let _ = fs::remove_file(&sock);
    let stop_body = r#"{"id":"ses_2","message":"stopped"}"#;
    let server = spawn_one_shot_server(&sock, "200 OK", stop_body);
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["stop", "ses_2"])
        .output()
        .expect("run stop");
    let req = server.join().expect("join server");
    assert!(out.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.method, "POST");
    assert_eq!(req.route, "/api/session/ses_2/stop");
    assert!(!req.headers.contains_key("content-type"));
    assert!(req.body.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        format!("{stop_body}\n")
    );

    let _ = fs::remove_file(&sock);
    let archive_body = r#"{"id":"ses_3","processes":"exited","pane":"closed","workspace":"none","worktree":"kept","path":"/tmp/wt","branches":[],"reasons":[]}"#;
    let server = spawn_one_shot_server(&sock, "200 OK", archive_body);
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["archive", "--keep-worktree", "--machine=box", "ses_3"])
        .output()
        .expect("run archive keep");
    let req = server.join().expect("join server");
    assert!(out.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.method, "POST");
    assert_eq!(req.route, "/api/session/ses_3/archive");
    assert_eq!(
        req.headers.get("content-type").map(String::as_str),
        Some("application/json")
    );
    assert_eq!(req.body, r#"{"machine":"box","keepWorktree":true}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        format!("{archive_body}\n")
    );

    let _ = fs::remove_file(&sock);
    let server = spawn_one_shot_server(&sock, "200 OK", "null");
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["archive", "ses_4"])
        .output()
        .expect("run archive null");
    let req = server.join().expect("join server");
    assert!(out.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.body, r#"{"keepWorktree":false}"#);
    assert_eq!(String::from_utf8_lossy(&out.stdout), "null\n");
}

#[test]
fn mutating_errors_and_post_send_failures_never_retry_or_fallback_to_bun() {
    let cases: &[(&[&str], &str, &str, &str)] = &[
        (
            &["send", "ses_1", "hi"],
            "404 Not Found",
            r#"{"_tag":"NoSuchSession","id":"ses_1","message":"no session ses_1"}"#,
            "NoSuchSession: no session ses_1\n",
        ),
        (
            &["send", "ses_1", "hi"],
            "503 Service Unavailable",
            r#"{"_tag":"DaemonStopping","method":"session.send"}"#,
            "DaemonStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest status)\n",
        ),
        (
            &["interrupt", "ses_1"],
            "409 Conflict",
            r#"{"_tag":"SessionBusy","id":"ses_1","message":"session busy"}"#,
            "SessionBusy: session busy\n",
        ),
        (
            &["stop", "ses_1"],
            "403 Forbidden",
            r#"{"_tag":"Forbidden","method":"session.stop","message":"not started by this session"}"#,
            "Forbidden: not started by this session\n",
        ),
        (
            &["archive", "ses_1"],
            "503 Service Unavailable",
            r#"{"_tag":"RuntimeUnreachable","session":"ses_1","message":"herdr offline"}"#,
            "RuntimeUnreachable: herdr offline\n",
        ),
        (
            &["archive", "ses_1"],
            "400 Bad Request",
            r#"{"_tag":"FutureTag","code":7}"#,
            "FutureTag\n",
        ),
        (
            &["send", "ses_1", "hi"],
            "500 Internal Server Error",
            "plain server crash",
            "HTTP 500: plain server crash\n",
        ),
        (
            &["stop", "ses_1"],
            "200 OK",
            "not-json",
            "InvalidResponse: malformed JSON response\n",
        ),
    ];

    for (args, status_line, body, expected_stderr) in cases {
        let dir = TempDir::new("no-retry");
        let sock = dir.0.join("vibest.sock");
        let sentinel = dir.0.join("cli-invoked");
        let stub = dir.0.join("stub-cli");
        write_executable(&stub, &forbid_cli_script(&sentinel));

        let server = spawn_one_shot_server(&sock, status_line, body);
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(*args)
            .output()
            .expect("run mutating error");
        let _ = server.join().expect("join server");

        assert_eq!(out.status.code(), Some(1), "case {args:?} {status_line}");
        assert!(!sentinel.exists(), "must never fall back for {status_line}");
        assert!(out.stdout.is_empty());
        assert_eq!(String::from_utf8_lossy(&out.stderr), *expected_stderr);
    }

    let dir = TempDir::new("drop-no-retry");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let server = spawn_drop_server(&sock);
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "hi"])
        .output()
        .expect("run dropped send");
    let _ = server.join().expect("join drop server");

    assert_eq!(out.status.code(), Some(1));
    assert!(!sentinel.exists(), "must never fall back after socket drop");
    assert!(out.stdout.is_empty());
    assert!(String::from_utf8_lossy(&out.stderr).starts_with("ECONNRESET:"));
}

#[test]
fn unreachable_protocol_mismatch_and_invalid_flags_fallback_before_mutation() {
    let dir = TempDir::new("pre-mutation-fallback");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, stub_cli_script());

    let cases: &[&[&str]] = &[
        &["send", "ses_1", "hello"],
        &["interrupt", "ses_1"],
        &["stop", "ses_1"],
        &["archive", "ses_1", "--keep-worktree"],
        &["send", "--help"],
        &["send", "ses_1"],
        &["send", "ses_1", "--file", "a.txt", "hello"],
        &["interrupt", "-h"],
        &["stop", "--unknown", "ses_1"],
        &["archive", "ses_1", "--keep-worktree=true"],
        &["archive", "ses_1", "--log-level", "debug"],
    ];

    for argv in cases {
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(*argv)
            .output()
            .expect("run fallback");
        assert!(out.status.success(), "{argv:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = stdout.lines().collect();
        assert_eq!(lines[0], format!("ARGC:{}", argv.len()));
        for (idx, expected) in argv.iter().enumerate() {
            assert_eq!(lines[1 + idx], format!("ARG:{expected}"));
        }
    }

    for (status_line, body) in [
        ("426 Upgrade Required", r#"{"message":"upgrade"}"#),
        (
            "409 Conflict",
            r#"{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"session.send","callerProtocol":"20"}"#,
        ),
    ] {
        let mismatch_dir = TempDir::new("protocol-mismatch");
        let sock = mismatch_dir.0.join("vibest.sock");
        let mismatch_stub = mismatch_dir.0.join("stub-cli");
        write_executable(&mismatch_stub, stub_cli_script());

        let server = spawn_one_shot_server(&sock, status_line, body);
        let out = base_command(&mismatch_dir.0, &mismatch_stub, &mismatch_dir.0)
            .args(["send", "ses_1", "hello"])
            .output()
            .expect("run mismatch fallback");
        let _ = server.join().expect("join server");

        assert!(out.status.success(), "{status_line} failed: {:?}", out);
        assert_eq!(
            String::from_utf8_lossy(&out.stdout),
            "ARGC:3\nARG:send\nARG:ses_1\nARG:hello\n"
        );
    }
}

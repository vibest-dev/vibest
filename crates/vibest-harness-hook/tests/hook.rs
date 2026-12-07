use std::fs;
use std::io::{ErrorKind, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use vibest_testkit::{TempDir, read_http_request};

fn accept_within(listener: &UnixListener, timeout: Duration) -> UnixStream {
    listener.set_nonblocking(true).expect("set nonblocking");
    let deadline = Instant::now() + timeout;
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                stream.set_nonblocking(false).expect("set blocking");
                return stream;
            }
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                assert!(
                    Instant::now() < deadline,
                    "timed out waiting for client connection"
                );
                thread::sleep(Duration::from_millis(5));
            }
            Err(error) => panic!("accept failed: {error}"),
        }
    }
}

fn run_hook_bin(home: &Path, args: &[&str], envs: &[(&str, &str)], stdin_payload: &str) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibest-harness-hook"));
    cmd.args(args)
        .env_clear()
        .env("VIBEST_HOME", home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    for (key, value) in envs {
        cmd.env(key, value);
    }

    let mut child = cmd.spawn().expect("spawn vibest-harness-hook");
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(stdin_payload.as_bytes())
            .expect("write stdin");
    }
    child
        .wait_with_output()
        .expect("wait for vibest-harness-hook")
}

#[test]
fn posts_headers_and_echoes_200_body() {
    let home = TempDir::new("ok");
    let listener = UnixListener::bind(home.join("vibest.sock")).expect("bind socket");

    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let req = read_http_request(&mut stream);
        let reply = format!("{{\"decision\":\"allow\",\"echo\":{}}}", req.body);
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            reply.len(),
            reply
        );
        stream.write_all(response.as_bytes()).expect("write reply");
        req
    });

    let output = run_hook_bin(
        home.path(),
        &[
            "/api/hook/grok/guard",
            "vibest-harness: grok",
            "vibest-plugin-version: 0.0.2-beta.11",
            "content-type: application/json",
        ],
        &[
            ("VIBEST_SESSION_ID", "ses_alpha"),
            ("VIBEST_PROJECT_ID", "prj_beta"),
            ("VIBEST_PROCESS", "proc_gamma"),
        ],
        r#"{"tool":"bash"}"#,
    );

    let captured = server.join().expect("join server");

    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        String::from_utf8_lossy(&output.stdout),
        r#"{"decision":"allow","echo":{"tool":"bash"}}"#
    );
    assert_eq!(String::from_utf8_lossy(&output.stderr), "");
    assert!(!home.join("vibestd.log").exists());

    assert_eq!(captured.request_line, "POST /api/hook/grok/guard HTTP/1.1");
    assert_eq!(
        captured.headers.get("vibest-protocol").map(String::as_str),
        Some(vibest_sock::PROTOCOL.to_string().as_str())
    );
    assert_eq!(
        captured.headers.get("vibest-caller").map(String::as_str),
        Some("session")
    );
    assert_eq!(
        captured
            .headers
            .get("vibest-session-id")
            .map(String::as_str),
        Some("ses_alpha")
    );
    assert_eq!(
        captured
            .headers
            .get("vibest-project-id")
            .map(String::as_str),
        Some("prj_beta")
    );
    assert_eq!(
        captured.headers.get("vibest-process").map(String::as_str),
        Some("proc_gamma")
    );
    assert_eq!(
        captured.headers.get("vibest-harness").map(String::as_str),
        Some("grok")
    );
    assert_eq!(
        captured
            .headers
            .get("vibest-plugin-version")
            .map(String::as_str),
        Some("0.0.2-beta.11")
    );
    assert_eq!(
        captured.headers.get("content-type").map(String::as_str),
        Some("application/json")
    );
    assert_eq!(captured.body, r#"{"tool":"bash"}"#);
}

#[test]
fn decodes_chunked_200_response() {
    let home = TempDir::new("chunked");
    let listener = UnixListener::bind(home.join("vibest.sock")).expect("bind socket");

    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let _ = read_http_request(&mut stream);
        let response = concat!(
            "HTTP/1.1 200 OK\r\n",
            "Transfer-Encoding: chunked\r\n",
            "\r\n",
            "6\r\n",
            "hello \r\n",
            "5\r\n",
            "world\r\n",
            "0\r\n",
            "\r\n",
        );
        stream.write_all(response.as_bytes()).expect("write reply");
    });

    let output = run_hook_bin(home.path(), &["/api/hook/ready"], &[], "ping");
    server.join().expect("join server");

    assert_eq!(output.status.code(), Some(0));
    assert_eq!(String::from_utf8_lossy(&output.stdout), "hello world");
    assert_eq!(String::from_utf8_lossy(&output.stderr), "");
}

#[test]
fn retries_503_then_succeeds_on_200() {
    let home = TempDir::new("retry-503");
    let listener = UnixListener::bind(home.join("vibest.sock")).expect("bind socket");
    let attempts = Arc::new(AtomicUsize::new(0));
    let server_attempts = Arc::clone(&attempts);

    let server = thread::spawn(move || {
        for index in 0..3 {
            let mut stream = accept_within(&listener, Duration::from_secs(5));
            let _ = read_http_request(&mut stream);
            server_attempts.fetch_add(1, Ordering::SeqCst);
            if index < 2 {
                stream
                    .write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 4\r\n\r\nbusy")
                    .expect("write 503");
            } else {
                stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nrecovered")
                    .expect("write 200");
            }
        }
    });

    let output = run_hook_bin(home.path(), &["/api/hook/ready"], &[], "payload");
    server.join().expect("join server");

    assert_eq!(attempts.load(Ordering::SeqCst), 3);
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(String::from_utf8_lossy(&output.stdout), "recovered");
    assert_eq!(String::from_utf8_lossy(&output.stderr), "");
    assert!(!home.join("vibestd.log").exists());
}

#[test]
fn fails_after_four_503_attempts_and_logs() {
    let home = TempDir::new("const-503");
    let listener = UnixListener::bind(home.join("vibest.sock")).expect("bind socket");
    let attempts = Arc::new(AtomicUsize::new(0));
    let server_attempts = Arc::clone(&attempts);

    let server = thread::spawn(move || {
        for _ in 0..4 {
            let mut stream = accept_within(&listener, Duration::from_secs(5));
            let _ = read_http_request(&mut stream);
            server_attempts.fetch_add(1, Ordering::SeqCst);
            stream
                .write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 8\r\n\r\ndraining")
                .expect("write 503");
        }
    });

    let output = run_hook_bin(
        home.path(),
        &["/api/hook/agy/guard", "vibest-harness: agy"],
        &[("VIBEST_SESSION_ID", "ses_503")],
        "{}",
    );
    server.join().expect("join server");

    assert_eq!(attempts.load(Ordering::SeqCst), 4);
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(String::from_utf8_lossy(&output.stdout), "");
    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "vibest harness hook failed (HTTP 503)\n"
    );

    let log = fs::read_to_string(home.join("vibestd.log")).expect("read vibestd.log");
    assert!(
        log.contains(
            "message=\"did not reach vibestd\" harness=agy route=/api/hook/agy/guard session.id=ses_503 detail=\"http=503: draining\""
        ),
        "unexpected log: {log}"
    );
}

#[test]
fn missing_socket_reports_unreachable_and_logs_enoent() {
    let home = TempDir::new("enoent");

    let output = run_hook_bin(
        home.path(),
        &["/api/hook/ready"],
        &[("VIBEST_SESSION_ID", "ses_missing")],
        "",
    );

    assert_eq!(output.status.code(), Some(1));
    assert_eq!(String::from_utf8_lossy(&output.stdout), "");
    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "vibestd unreachable\n"
    );

    let log = fs::read_to_string(home.join("vibestd.log")).expect("read vibestd.log");
    assert!(
        log.contains(
            "message=\"did not reach vibestd\" harness=hook route=/api/hook/ready session.id=ses_missing detail=\"ENOENT:"
        ),
        "unexpected log: {log}"
    );
}

#[test]
fn stale_socket_reports_unreachable_and_logs_econnrefused() {
    let home = TempDir::new("econnrefused");
    let listener = UnixListener::bind(home.join("vibest.sock")).expect("bind socket");
    drop(listener);

    let output = run_hook_bin(
        home.path(),
        &["/api/hook/ready"],
        &[("VIBEST_SESSION_ID", "ses_refused")],
        "",
    );

    assert_eq!(output.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "vibestd unreachable\n"
    );

    let log = fs::read_to_string(home.join("vibestd.log")).expect("read vibestd.log");
    assert!(
        log.contains("did not reach vibestd\" harness=") && log.contains("detail=\"ECONNREFUSED:"),
        "unexpected log: {log}"
    );
}

#[test]
fn status_409_does_not_retry() {
    let home = TempDir::new("409");
    let listener = UnixListener::bind(home.join("vibest.sock")).expect("bind socket");
    let attempts = Arc::new(AtomicUsize::new(0));
    let server_attempts = Arc::clone(&attempts);

    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let _ = read_http_request(&mut stream);
        server_attempts.fetch_add(1, Ordering::SeqCst);
        stream
            .write_all(b"HTTP/1.1 409 Conflict\r\nContent-Length: 17\r\n\r\nprotocol mismatch")
            .expect("write 409");
    });

    let output = run_hook_bin(
        home.path(),
        &["/api/hook/grok/guard", "vibest-harness: grok"],
        &[("VIBEST_SESSION_ID", "ses_409")],
        "{}",
    );
    server.join().expect("join server");

    assert_eq!(attempts.load(Ordering::SeqCst), 1);
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(String::from_utf8_lossy(&output.stdout), "");
    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "vibest harness hook failed (HTTP 409)\n"
    );

    let log = fs::read_to_string(home.join("vibestd.log")).expect("read vibestd.log");
    assert!(
        log.contains(
            "message=\"did not reach vibestd\" harness=grok route=/api/hook/grok/guard session.id=ses_409 detail=\"http=409: protocol mismatch\""
        ),
        "unexpected log: {log}"
    );
}

#[test]
fn connection_reset_does_not_retry() {
    let home = TempDir::new("reset");
    let listener = UnixListener::bind(home.join("vibest.sock")).expect("bind socket");
    let attempts = Arc::new(AtomicUsize::new(0));
    let server_attempts = Arc::clone(&attempts);

    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let _ = read_http_request(&mut stream);
        server_attempts.fetch_add(1, Ordering::SeqCst);
        drop(stream);
    });

    let output = run_hook_bin(
        home.path(),
        &["/api/hook/ready"],
        &[("VIBEST_SESSION_ID", "ses_reset")],
        "hello",
    );
    server.join().expect("join server");

    assert_eq!(attempts.load(Ordering::SeqCst), 1);
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "vibest harness hook failed (ECONNRESET)\n"
    );

    let log = fs::read_to_string(home.join("vibestd.log")).expect("read vibestd.log");
    assert!(
        log.contains("did not reach vibestd\" harness=") && log.contains("detail=\"ECONNRESET:"),
        "unexpected log: {log}"
    );
}

#[test]
fn missing_route_and_help_exit_2() {
    let home = TempDir::new("usage");

    for args in [&[][..], &["--help"][..], &["api/hook/ready"][..]] {
        let output = run_hook_bin(home.path(), args, &[], "");
        assert_eq!(output.status.code(), Some(2), "args={args:?}");
        assert_eq!(String::from_utf8_lossy(&output.stdout), "");
        assert_eq!(
            String::from_utf8_lossy(&output.stderr),
            "usage: vibest harness hook <route> [header: value]...\n"
        );
    }
}

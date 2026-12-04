use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::Duration;

use vibest_sock::{Method, RequestError, VibestHeaders, delete, get, patch, post, put};

struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vs-it-{}-{label}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        Self(dir)
    }

    fn socket_path(&self) -> PathBuf {
        self.0.join("vibest.sock")
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct CapturedRequest {
    request_line: String,
    headers: HashMap<String, String>,
    body: String,
}

fn read_http_request(stream: &mut UnixStream) -> CapturedRequest {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    reader
        .read_line(&mut request_line)
        .expect("read request line");
    let request_line = request_line.trim_end_matches(['\r', '\n']).to_string();

    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).expect("read header line");
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }

    let content_length = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    let mut body_bytes = vec![0u8; content_length];
    if content_length > 0 {
        reader
            .read_exact(&mut body_bytes)
            .expect("read request body");
    }

    CapturedRequest {
        request_line,
        headers,
        body: String::from_utf8(body_bytes).expect("utf8 body"),
    }
}

#[test]
fn get_and_post_over_unix_listener() {
    let dir = TempDir::new("get-post");
    let sock = dir.socket_path();
    let listener = UnixListener::bind(&sock).expect("bind socket");

    let server = thread::spawn(move || {
        let get_req = {
            let (mut get_stream, _) = listener.accept().expect("accept get");
            let req = read_http_request(&mut get_stream);
            get_stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 13\r\n\r\n{\"pong\":true}",
                )
                .expect("write get response");
            req
        };

        let post_req = {
            let (mut post_stream, _) = listener.accept().expect("accept post");
            let req = read_http_request(&mut post_stream);
            let reply = format!("{{\"received\":{}}}", req.body);
            let resp = format!(
                "HTTP/1.1 201 Created\r\nContent-Length: {}\r\n\r\n{}",
                reply.len(),
                reply
            );
            post_stream
                .write_all(resp.as_bytes())
                .expect("write post response");
            req
        };

        (get_req, post_req)
    });

    let headers = VibestHeaders {
        caller: Some("cli".to_string()),
        cwd: Some("/tmp/work".to_string()),
        ..Default::default()
    }
    .to_headers();

    let get_resp = get(&sock, "/api/daemon/ping", &headers, Duration::from_secs(2))
        .expect("GET should succeed");
    assert_eq!(get_resp.status, 200);
    assert!(get_resp.is_success());
    assert_eq!(get_resp.header("content-type"), Some("application/json"));
    assert_eq!(get_resp.body, br#"{"pong":true}"#);

    let post_resp = post(
        &sock,
        "/api/issue",
        &headers,
        br#"{"title":"ship"}"#,
        Duration::from_secs(2),
    )
    .expect("POST should succeed");
    assert_eq!(post_resp.status, 201);
    assert!(post_resp.is_success());
    assert_eq!(post_resp.body, br#"{"received":{"title":"ship"}}"#);

    let (get_req, post_req) = server.join().expect("join server");
    assert_eq!(get_req.request_line, "GET /api/daemon/ping HTTP/1.1");
    assert_eq!(get_req.headers.get("content-length"), None);
    assert_eq!(
        get_req.headers.get("vibest-protocol").map(String::as_str),
        Some("22")
    );
    assert_eq!(
        get_req.headers.get("vibest-caller").map(String::as_str),
        Some("cli")
    );
    assert_eq!(
        get_req.headers.get("vibest-cwd").map(String::as_str),
        Some("%2Ftmp%2Fwork")
    );

    assert_eq!(post_req.request_line, "POST /api/issue HTTP/1.1");
    assert_eq!(post_req.body, r#"{"title":"ship"}"#);
}

#[test]
fn put_patch_and_delete_over_unix_listener() {
    let dir = TempDir::new("put-patch-del");
    let sock = dir.socket_path();
    let listener = UnixListener::bind(&sock).expect("bind socket");

    let server = thread::spawn(move || {
        let put_req = {
            let (mut put_stream, _) = listener.accept().expect("accept put");
            let req = read_http_request(&mut put_stream);
            put_stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nupdated")
                .expect("write put response");
            req
        };

        let patch_req = {
            let (mut patch_stream, _) = listener.accept().expect("accept patch");
            let req = read_http_request(&mut patch_stream);
            patch_stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\npatched")
                .expect("write patch response");
            req
        };

        let del_req = {
            let (mut del_stream, _) = listener.accept().expect("accept delete");
            let req = read_http_request(&mut del_stream);
            del_stream
                .write_all(b"HTTP/1.1 204 No Content\r\n\r\n")
                .expect("write delete response");
            req
        };

        (put_req, patch_req, del_req)
    });

    let put_resp = put(
        &sock,
        "/api/issue/29",
        &[],
        br#"{"status":"in_review"}"#,
        Duration::from_secs(2),
    )
    .expect("PUT should succeed");
    assert_eq!(put_resp.status, 200);
    assert_eq!(put_resp.body, b"updated");

    let patch_resp = patch(
        &sock,
        "/api/issue/29",
        &[],
        br#"{"status":"done"}"#,
        Duration::from_secs(2),
    )
    .expect("PATCH should succeed");
    assert_eq!(patch_resp.status, 200);
    assert_eq!(patch_resp.body, b"patched");

    let del_resp =
        delete(&sock, "/api/issue/29", &[], Duration::from_secs(2)).expect("DELETE should succeed");
    assert_eq!(del_resp.status, 204);
    assert!(del_resp.body.is_empty());

    let (put_req, patch_req, del_req) = server.join().expect("join server");
    assert_eq!(put_req.request_line, "PUT /api/issue/29 HTTP/1.1");
    assert_eq!(put_req.body, r#"{"status":"in_review"}"#);
    assert_eq!(patch_req.request_line, "PATCH /api/issue/29 HTTP/1.1");
    assert_eq!(patch_req.body, r#"{"status":"done"}"#);
    assert_eq!(del_req.request_line, "DELETE /api/issue/29 HTTP/1.1");
}

#[test]
fn missing_socket_returns_unreachable_enoent() {
    let dir = TempDir::new("enoent");
    let err = get(
        &dir.socket_path(),
        "/api/daemon/ping",
        &[],
        Duration::from_secs(1),
    )
    .expect_err("missing socket should fail");

    assert!(err.is_unreachable());
    match err {
        RequestError::Unreachable { code, .. } => assert_eq!(code, "ENOENT"),
        other => panic!("expected Unreachable(ENOENT), got {other:?}"),
    }
}

#[test]
fn stale_socket_returns_unreachable_econnrefused() {
    let dir = TempDir::new("econnrefused");
    let sock = dir.socket_path();
    let listener = UnixListener::bind(&sock).expect("bind socket");
    drop(listener);

    let err = get(&sock, "/api/daemon/ping", &[], Duration::from_secs(1))
        .expect_err("stale socket should fail");

    assert!(err.is_unreachable());
    match err {
        RequestError::Unreachable { code, .. } => assert_eq!(code, "ECONNREFUSED"),
        other => panic!("expected Unreachable(ECONNREFUSED), got {other:?}"),
    }
}

#[test]
fn slow_server_returns_timeout() {
    let dir = TempDir::new("timeout");
    let sock = dir.socket_path();
    let listener = UnixListener::bind(&sock).expect("bind socket");

    let server = thread::spawn(move || {
        if let Ok((stream, _)) = listener.accept() {
            thread::sleep(Duration::from_millis(300));
            drop(stream);
        }
    });

    let err = vibest_sock::request(
        &sock,
        Method::Get,
        "/api/slow",
        &[],
        &[],
        Duration::from_millis(80),
    )
    .expect_err("slow server should time out");

    server.join().expect("join server");
    assert_eq!(err, RequestError::Timeout);
}

#[test]
fn peer_hangup_returns_io_econnreset() {
    let dir = TempDir::new("hangup");
    let sock = dir.socket_path();
    let listener = UnixListener::bind(&sock).expect("bind socket");

    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let _ = read_http_request(&mut stream);
        drop(stream);
    });

    let err = get(&sock, "/api/hangup", &[], Duration::from_secs(1))
        .expect_err("peer hangup should fail");
    server.join().expect("join server");

    match err {
        RequestError::Io { code, .. } => assert_eq!(code, "ECONNRESET"),
        other => panic!("expected Io(ECONNRESET), got {other:?}"),
    }
}

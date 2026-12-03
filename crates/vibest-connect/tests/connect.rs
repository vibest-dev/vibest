use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, RwLock, mpsc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use vibest_connect::{ConnectError, serve_pipe};

const PIPE_MAGIC: &[u8; 8] = b"VBHTTP01";
const FRAME_REQ_HEAD: u8 = 1;
const FRAME_REQ_DATA: u8 = 2;
const FRAME_REQ_END: u8 = 3;
const FRAME_RES_HEAD: u8 = 4;
const FRAME_RES_DATA: u8 = 5;
const FRAME_RES_END: u8 = 6;
const FRAME_RST: u8 = 7;
const FRAME_PING: u8 = 8;
const FRAME_PONG: u8 = 9;

static SPAWN_GATE: RwLock<()> = RwLock::new(());

struct TempHome(PathBuf);

impl TempHome {
    fn new(name: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vc-it-{}-{name}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp VIBEST_HOME");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }

    fn socket_path(&self) -> PathBuf {
        self.0.join("vibest.sock")
    }
}

impl Drop for TempHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn wire_frame(kind: u8, stream_id: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(9 + payload.len());
    out.push(kind);
    out.extend_from_slice(&stream_id.to_be_bytes());
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(payload);
    out
}

fn read_wire_frame(reader: &mut impl Read) -> (u8, u32, Vec<u8>) {
    let mut header = [0u8; 9];
    reader.read_exact(&mut header).expect("read frame header");
    let kind = header[0];
    let stream_id = u32::from_be_bytes([header[1], header[2], header[3], header[4]]);
    let length = u32::from_be_bytes([header[5], header[6], header[7], header[8]]) as usize;
    let mut payload = vec![0u8; length];
    if length > 0 {
        reader.read_exact(&mut payload).expect("read frame payload");
    }
    (kind, stream_id, payload)
}

fn spawn_connect(home: &Path, args: &[&str], envs: &[(&str, &str)]) -> Child {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibest-connect"));
    cmd.args(args)
        .env_clear()
        .env("VIBEST_HOME", home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (key, value) in envs {
        cmd.env(key, value);
    }
    let _guard = SPAWN_GATE.read().expect("spawn gate read");
    cmd.spawn().expect("spawn vibest-connect")
}

fn wait_exit_within(child: &mut Child, timeout: Duration, label: &str) -> ExitStatus {
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(status) = child.try_wait().expect("try_wait") {
            return status;
        }
        assert!(Instant::now() < deadline, "{label}");
        thread::sleep(Duration::from_millis(10));
    }
}

fn accept_until_stopped(listener: &UnixListener, stop: &AtomicBool) -> Option<UnixStream> {
    listener.set_nonblocking(true).expect("set nonblocking");
    while !stop.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, _)) => {
                stream.set_nonblocking(false).expect("set blocking");
                return Some(stream);
            }
            Err(err) if err.kind() == ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(5));
            }
            Err(_) => return None,
        }
    }
    None
}

struct ParsedHttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn read_http_request(stream: &mut UnixStream) -> Option<ParsedHttpRequest> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).ok()? == 0 {
        return None;
    }
    let mut parts = request_line
        .trim_end_matches(['\r', '\n'])
        .split_ascii_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();

    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let mut body = Vec::new();
    if headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
    {
        loop {
            let mut size_line = String::new();
            reader.read_line(&mut size_line).ok()?;
            let size = usize::from_str_radix(size_line.trim(), 16).ok()?;
            if size == 0 {
                let mut tail = String::new();
                let _ = reader.read_line(&mut tail);
                break;
            }
            let start = body.len();
            body.resize(start + size, 0);
            reader.read_exact(&mut body[start..]).ok()?;
            let mut crlf = [0u8; 2];
            reader.read_exact(&mut crlf).ok()?;
        }
    } else if let Some(len) = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        && len > 0
    {
        body.resize(len, 0);
        reader.read_exact(&mut body).ok()?;
    }

    Some(ParsedHttpRequest {
        method,
        path,
        headers,
        body,
    })
}

struct TestPipe {
    home: TempHome,
    stop: Arc<AtomicBool>,
    server: Option<JoinHandle<()>>,
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: Option<ChildStdout>,
}

impl TestPipe {
    fn start<F>(name: &str, on_conn: F) -> Self
    where
        F: Fn(UnixStream, Arc<AtomicBool>) + Send + Sync + 'static,
    {
        let home = TempHome::new(name);
        let listener = UnixListener::bind(home.socket_path()).expect("bind");
        let stop = Arc::new(AtomicBool::new(false));
        let server_stop = Arc::clone(&stop);
        let handler = Arc::new(on_conn);

        let server = thread::spawn(move || {
            while let Some(stream) = accept_until_stopped(&listener, &server_stop) {
                let handler = Arc::clone(&handler);
                let stop_flag = Arc::clone(&server_stop);
                thread::spawn(move || handler(stream, stop_flag));
            }
        });

        let mut child = spawn_connect(home.path(), &[], &[]);
        let mut stdin = child.stdin.take().expect("stdin");
        let mut stdout = child.stdout.take().expect("stdout");

        let mut magic = [0u8; 8];
        stdout.read_exact(&mut magic).expect("read magic");
        assert_eq!(&magic, PIPE_MAGIC);
        stdin.write_all(PIPE_MAGIC).expect("write magic");
        stdin.flush().expect("flush magic");

        Self {
            home,
            stop,
            server: Some(server),
            child,
            stdin: Some(stdin),
            stdout: Some(stdout),
        }
    }

    fn start_http<F>(name: &str, on_req: F) -> Self
    where
        F: Fn(ParsedHttpRequest, &mut UnixStream, Arc<AtomicBool>) + Send + Sync + 'static,
    {
        Self::start(name, move |mut stream, stop| {
            if let Some(req) = read_http_request(&mut stream) {
                on_req(req, &mut stream, stop);
            }
        })
    }

    fn send_frame(&mut self, kind: u8, stream_id: u32, payload: &[u8]) {
        let stdin = self.stdin.as_mut().expect("stdin open");
        stdin
            .write_all(&wire_frame(kind, stream_id, payload))
            .expect("write frame");
    }

    fn flush(&mut self) {
        self.stdin
            .as_mut()
            .expect("stdin open")
            .flush()
            .expect("flush");
    }

    fn send_req_end(&mut self, stream_id: u32, head_json: &[u8]) {
        self.send_frame(FRAME_REQ_HEAD, stream_id, head_json);
        self.send_frame(FRAME_REQ_END, stream_id, &[]);
        self.flush();
    }

    fn read_frame(&mut self) -> (u8, u32, Vec<u8>) {
        read_wire_frame(self.stdout.as_mut().expect("stdout open"))
    }

    fn read_response_body(&mut self, expected_sid: u32) -> (String, Vec<u8>) {
        let (kind, sid, head) = self.read_frame();
        assert_eq!((kind, sid), (FRAME_RES_HEAD, expected_sid));
        let mut body = Vec::new();
        loop {
            let (kind, sid, payload) = self.read_frame();
            assert_eq!(sid, expected_sid);
            match kind {
                FRAME_RES_DATA => body.extend_from_slice(&payload),
                FRAME_RES_END => return (String::from_utf8(head).expect("utf8 head"), body),
                other => panic!("unexpected frame {other}"),
            }
        }
    }

    fn ping_pong(&mut self) {
        self.send_frame(FRAME_PING, 0, &[]);
        self.flush();
        let (kind, sid, payload) = self.read_frame();
        assert_eq!((kind, sid), (FRAME_PONG, 0));
        assert!(payload.is_empty());
    }

    fn finish_zero(mut self) {
        self.stdin.take();
        let status = wait_exit_within(&mut self.child, Duration::from_secs(2), "child hung on EOF");
        assert_eq!(status.code(), Some(0));
    }
}

impl Drop for TestPipe {
    fn drop(&mut self) {
        self.stdin.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.stop.store(true, Ordering::SeqCst);
        if let Some(server) = self.server.take() {
            let _ = server.join();
        }
    }
}

#[test]
fn missing_socket_returns_server_unavailable_without_stdout() {
    let home = TempHome::new("enoent");
    let mut stdout = Vec::new();
    match serve_pipe(&home.socket_path(), &b""[..], &mut stdout) {
        Err(ConnectError::ServerUnavailable(err)) => assert_eq!(err.kind(), ErrorKind::NotFound),
        other => panic!("expected ServerUnavailable(NotFound), got {other:?}"),
    }
    assert!(stdout.is_empty());

    let output = spawn_connect(home.path(), &[], &[])
        .wait_with_output()
        .expect("wait");
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    assert!(String::from_utf8_lossy(&output.stderr).contains("vibestd unavailable"));
}

#[test]
fn stale_socket_returns_server_unavailable_without_stdout() {
    let home = TempHome::new("econnrefused");
    {
        let _guard = SPAWN_GATE.write().expect("spawn gate write");
        let listener = UnixListener::bind(home.socket_path()).expect("bind");
        drop(listener);
    }

    let mut stdout = Vec::new();
    match serve_pipe(&home.socket_path(), &b""[..], &mut stdout) {
        Err(ConnectError::ServerUnavailable(err)) => {
            assert_eq!(err.kind(), ErrorKind::ConnectionRefused);
        }
        other => panic!("expected ServerUnavailable(ConnectionRefused), got {other:?}"),
    }
    assert!(stdout.is_empty());

    let output = spawn_connect(home.path(), &[], &[])
        .wait_with_output()
        .expect("wait");
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
}

#[test]
fn agent_session_env_is_refused_without_stdout() {
    let home = TempHome::new("agent-refused");
    let output = spawn_connect(home.path(), &[], &[("VIBEST_SESSION_ID", "ses_agent_123")])
        .wait_with_output()
        .expect("wait");

    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        stderr.starts_with("Forbidden: an agent may not run vibest connect")
            && stderr.contains("ses_agent_123"),
        "unexpected stderr: {stderr}"
    );
}

#[test]
fn extra_cli_args_exit_2_without_stdout() {
    let home = TempHome::new("usage");
    let output = spawn_connect(home.path(), &["--help"], &[])
        .wait_with_output()
        .expect("wait");

    assert_eq!(output.status.code(), Some(2));
    assert!(output.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "usage: vibest connect\n"
    );
}

#[test]
fn handshake_ping_pong_and_incompatible_magic() {
    let mut pipe = TestPipe::start("handshake", |stream, _| drop(stream));
    pipe.ping_pong();

    let mut bad_child = spawn_connect(pipe.home.path(), &[], &[]);
    let mut bad_stdin = bad_child.stdin.take().expect("stdin");
    bad_stdin
        .write_all(b"{\"jsonrpc\":\"2.0\"}\n")
        .expect("write bad magic");
    drop(bad_stdin);
    let bad_output = bad_child.wait_with_output().expect("wait bad");
    assert_eq!(bad_output.status.code(), Some(1));
    assert_eq!(&bad_output.stdout, PIPE_MAGIC);
    assert!(String::from_utf8_lossy(&bad_output.stderr).contains("incompatible peer magic"));

    pipe.finish_zero();
}

#[test]
fn round_trips_multi_kb_binary_post_fixed_length_head_and_204() {
    let mut pipe = TestPipe::start_http("roundtrip", |req, stream, _| {
        match (req.method.as_str(), req.path.as_str()) {
            ("POST", "/api/echo?x=1") => {
                let custom = req.headers.get("x-custom").cloned().unwrap_or_default();
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nX-Echo-Header: {custom}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    req.body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&req.body);
            }
            ("POST", "/api/fixed") => {
                let reply = format!(
                    "cl={};te={};body={}",
                    req.headers
                        .get("content-length")
                        .map_or("none", String::as_str),
                    req.headers.contains_key("transfer-encoding"),
                    String::from_utf8_lossy(&req.body)
                );
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
                    reply.len(),
                    reply
                );
                let _ = stream.write_all(response.as_bytes());
            }
            ("GET", "/api/empty") => {
                let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\n\r\n");
            }
            ("HEAD", "/api/meta") => {
                let _ = stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 9999\r\nX-Meta: yes\r\n\r\n");
            }
            _ => {
                let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            }
        }
    });

    let binary_payload: Vec<u8> = (0..131_072usize).map(|i| (i % 256) as u8).collect();
    pipe.send_frame(
        FRAME_REQ_HEAD,
        1,
        br#"{"method":"POST","path":"/api/echo?x=1","headers":[["x-custom","alpha"],["content-type","application/octet-stream"]]}"#,
    );
    for chunk in binary_payload.chunks(25_000) {
        pipe.send_frame(FRAME_REQ_DATA, 1, chunk);
    }
    pipe.send_frame(FRAME_REQ_END, 1, &[]);
    pipe.flush();

    let (head1, echoed) = pipe.read_response_body(1);
    assert!(head1.contains("\"status\":200") && head1.contains("[\"x-echo-header\",\"alpha\"]"));
    assert_eq!(echoed, binary_payload);

    pipe.send_frame(
        FRAME_REQ_HEAD,
        2,
        br#"{"method":"POST","path":"/api/fixed","headers":[["content-length","11"]]}"#,
    );
    pipe.send_frame(FRAME_REQ_DATA, 2, b"hello world");
    pipe.send_frame(FRAME_REQ_END, 2, &[]);
    pipe.flush();
    let (_, fixed_body) = pipe.read_response_body(2);
    assert_eq!(
        String::from_utf8(fixed_body).expect("utf8"),
        "cl=11;te=false;body=hello world"
    );

    pipe.send_req_end(3, br#"{"method":"GET","path":"/api/empty","headers":[]}"#);
    let (head3, body3) = pipe.read_response_body(3);
    assert!(head3.contains("\"status\":204") && body3.is_empty());

    pipe.send_req_end(4, br#"{"method":"HEAD","path":"/api/meta","headers":[]}"#);
    let (head4, body4) = pipe.read_response_body(4);
    assert!(head4.contains("[\"x-meta\",\"yes\"]") && body4.is_empty());

    pipe.finish_zero();
}

#[test]
fn streams_chunked_sse_incrementally_and_multiplexes_concurrent_streams() {
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(std::sync::Mutex::new(release_rx));

    let mut pipe = TestPipe::start_http("sse-mux", move |req, stream, _| match req.path.as_str() {
        "/api/events" => {
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\nd\r\ndata: first\n\n\r\n",
            );
            let _ = release_rx
                .lock()
                .expect("lock")
                .recv_timeout(Duration::from_secs(5));
            let _ = stream.write_all(b"e\r\ndata: second\n\n\r\n0\r\n\r\n");
        }
        "/api/fast" => {
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nfast-ok");
        }
        _ => {}
    });

    pipe.send_req_end(1, br#"{"method":"GET","path":"/api/events","headers":[]}"#);
    let (kind, sid, head1) = pipe.read_frame();
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 1));
    assert!(String::from_utf8_lossy(&head1).contains("text/event-stream"));
    let (kind, sid, chunk1) = pipe.read_frame();
    assert_eq!((kind, sid), (FRAME_RES_DATA, 1));
    assert_eq!(chunk1, b"data: first\n\n");

    pipe.send_frame(FRAME_PING, 0, &[]);
    pipe.send_req_end(2, br#"{"method":"GET","path":"/api/fast","headers":[]}"#);

    let mut got_pong = false;
    let mut fast_body = Vec::new();
    let mut fast_ended = false;
    while !(got_pong && fast_ended) {
        let (kind, sid, payload) = pipe.read_frame();
        match (kind, sid) {
            (FRAME_PONG, 0) => got_pong = true,
            (FRAME_RES_HEAD, 2) => {}
            (FRAME_RES_DATA, 2) => fast_body.extend_from_slice(&payload),
            (FRAME_RES_END, 2) => fast_ended = true,
            other => panic!("unexpected frame while sse paused: {other:?}"),
        }
    }
    assert_eq!(fast_body, b"fast-ok");

    release_tx.send(()).expect("release sse");
    let (kind, sid, chunk2) = pipe.read_frame();
    assert_eq!((kind, sid), (FRAME_RES_DATA, 1));
    assert_eq!(chunk2, b"data: second\n\n");
    let (kind, sid, end_payload) = pipe.read_frame();
    assert_eq!((kind, sid), (FRAME_RES_END, 1));
    assert!(end_payload.is_empty());

    pipe.finish_zero();
}

#[test]
fn frame_rst_cancels_active_stream_and_stdin_eof_exits_cleanly() {
    let disconnected = Arc::new(AtomicUsize::new(0));
    let server_disconnected = Arc::clone(&disconnected);

    let mut pipe = TestPipe::start_http("rst-and-eof", move |_req, stream, stop| {
        let _ = stream.write_all(
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\nb\r\ndata: open\n\r\n",
        );
        let mut probe = [0u8; 1];
        let _ = stream.set_read_timeout(Some(Duration::from_millis(50)));
        while !stop.load(Ordering::SeqCst) {
            match stream.read(&mut probe) {
                Ok(0) => {
                    server_disconnected.fetch_add(1, Ordering::SeqCst);
                    return;
                }
                Ok(_) => {}
                Err(err)
                    if matches!(
                        err.kind(),
                        ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
                    ) => {}
                Err(_) => {
                    server_disconnected.fetch_add(1, Ordering::SeqCst);
                    return;
                }
            }
        }
    });

    pipe.send_req_end(1, br#"{"method":"GET","path":"/api/stream","headers":[]}"#);
    assert_eq!(pipe.read_frame().0, FRAME_RES_HEAD);
    assert_eq!(
        pipe.read_frame(),
        (FRAME_RES_DATA, 1, b"data: open\n".to_vec())
    );

    pipe.send_frame(FRAME_RST, 1, &[]);
    pipe.ping_pong();

    let deadline = Instant::now() + Duration::from_secs(2);
    while disconnected.load(Ordering::SeqCst) < 1 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(disconnected.load(Ordering::SeqCst), 1);

    pipe.send_req_end(2, br#"{"method":"GET","path":"/api/stream","headers":[]}"#);
    assert_eq!(pipe.read_frame().0, FRAME_RES_HEAD);
    assert_eq!(pipe.read_frame().0, FRAME_RES_DATA);

    pipe.finish_zero();

    let deadline = Instant::now() + Duration::from_secs(2);
    while disconnected.load(Ordering::SeqCst) < 2 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(disconnected.load(Ordering::SeqCst), 2);
}

#[test]
fn malformed_req_head_and_smuggling_headers_return_rst_without_killing_pipe() {
    let requests_seen = Arc::new(AtomicUsize::new(0));
    let server_requests = Arc::clone(&requests_seen);

    let mut pipe = TestPipe::start_http("malformed-headers", move |_req, _, _| {
        server_requests.fetch_add(1, Ordering::SeqCst);
    });

    let cases: &[&[u8]] = &[
        b"{not valid json",
        br#"{"method":"GET BAD","path":"/","headers":[]}"#,
        br#"{"method":"GET","path":"/a","headers":[["bad name","v"]]}"#,
        br#"{"method":"GET","path":"/a","headers":[["x-test","v\r\nX-Injected: 1"]]}"#,
        br#"{"method":"GET","path":"/a","headers":[["x-test","v\u0000nul"]]}"#,
        br#"{"method":"POST","path":"/a","headers":[["content-length","5"],["transfer-encoding","chunked"]]}"#,
        br#"{"method":"GET","path":"/a","headers":[["host","a"],["Host","b"]]}"#,
        br#"{"method":"POST","path":"/a","headers":[["content-length","notanumber"]]}"#,
    ];

    for (index, payload) in cases.iter().enumerate() {
        pipe.send_frame(FRAME_REQ_HEAD, (index + 1) as u32, payload);
    }
    pipe.send_frame(FRAME_PING, 0, &[]);
    pipe.flush();

    for index in 0..cases.len() {
        let (kind, sid, payload) = pipe.read_frame();
        assert_eq!((kind, sid), (FRAME_RST, (index + 1) as u32));
        assert_eq!(payload, b"malformed request head");
    }

    let (kind, sid, _) = pipe.read_frame();
    assert_eq!((kind, sid), (FRAME_PONG, 0));
    assert_eq!(requests_seen.load(Ordering::SeqCst), 0);

    pipe.finish_zero();
}

#[test]
fn stalled_large_post_does_not_block_ping_or_rst_cancellation() {
    let accepted = Arc::new(AtomicUsize::new(0));
    let server_accepted = Arc::clone(&accepted);

    let mut pipe = TestPipe::start("stalled-post", move |stream, stop| {
        if server_accepted.fetch_add(1, Ordering::SeqCst) == 0 {
            return;
        }
        while !stop.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(20));
        }
        drop(stream);
    });

    let payload = vec![0x55u8; 256 * 1024];
    pipe.send_frame(
        FRAME_REQ_HEAD,
        1,
        br#"{"method":"POST","path":"/api/stall","headers":[]}"#,
    );
    pipe.send_frame(FRAME_REQ_DATA, 1, &payload);
    pipe.send_frame(FRAME_PING, 0, &[]);
    pipe.flush();

    let mut stdout = pipe.stdout.take().expect("stdout");
    let (pong_tx, pong_rx) = mpsc::channel();
    let reader = thread::spawn(move || {
        let _ = pong_tx.send(read_wire_frame(&mut stdout));
        let _ = pong_tx.send(read_wire_frame(&mut stdout));
    });

    let first = pong_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("FRAME_PONG must not be blocked by stalled upstream POST");
    assert_eq!((first.0, first.1), (FRAME_PONG, 0));

    pipe.send_frame(FRAME_RST, 1, &[]);
    pipe.send_frame(FRAME_PING, 0, &[]);
    pipe.flush();

    let second = pong_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("FRAME_PONG after FRAME_RST");
    assert_eq!((second.0, second.1), (FRAME_PONG, 0));

    pipe.finish_zero();
    reader.join().expect("join reader");
}

#[test]
fn closing_stdout_with_open_stdin_during_sse_exits_promptly() {
    let mut pipe = TestPipe::start_http("stdout-close-open-stdin", |_req, stream, stop| {
        let _ = stream.write_all(
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n",
        );
        while !stop.load(Ordering::SeqCst) {
            if stream.write_all(b"b\r\ndata: tick\n\r\n").is_err() {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
    });

    pipe.send_req_end(1, br#"{"method":"GET","path":"/api/sse","headers":[]}"#);
    assert_eq!(pipe.read_frame().0, FRAME_RES_HEAD);
    assert_eq!(pipe.read_frame().0, FRAME_RES_DATA);

    pipe.stdout.take();

    let status = wait_exit_within(
        &mut pipe.child,
        Duration::from_secs(2),
        "vibest-connect hung on stdout BrokenPipe while stdin remained open",
    );
    assert_eq!(status.code(), Some(0));
}

#[test]
fn early_upstream_close_before_req_end_recovers_and_keeps_pipe_healthy() {
    let count = Arc::new(AtomicUsize::new(0));
    let server_count = Arc::clone(&count);

    let mut pipe = TestPipe::start("early-close", move |mut stream, _| {
        let n = server_count.fetch_add(1, Ordering::SeqCst);
        if n == 0 {
            return;
        }
        if n % 2 == 1 {
            let _ = stream.write_all(
                b"HTTP/1.1 413 Payload Too Large\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfull",
            );
        }
    });

    for sid in 1..=20u32 {
        pipe.send_frame(
            FRAME_REQ_HEAD,
            sid,
            br#"{"method":"POST","path":"/api/upload","headers":[]}"#,
        );
        pipe.flush();

        let (kind, got_sid, payload) = pipe.read_frame();
        assert_eq!(got_sid, sid);
        if kind == FRAME_RES_HEAD {
            assert!(String::from_utf8_lossy(&payload).contains("\"status\":413"));
            let (data_kind, data_sid, data) = pipe.read_frame();
            assert_eq!(
                (data_kind, data_sid, data),
                (FRAME_RES_DATA, sid, b"full".to_vec())
            );
            let (end_kind, end_sid, _) = pipe.read_frame();
            assert_eq!((end_kind, end_sid), (FRAME_RES_END, sid));
        } else {
            assert_eq!(kind, FRAME_RST);
        }
    }

    pipe.ping_pong();
    pipe.finish_zero();
}

#[test]
fn handles_100_continue_304_not_modified_and_eof_delimited_bodies() {
    let mut pipe = TestPipe::start_http("http-edge-responses", |req, stream, _| {
        match req.path.as_str() {
            "/api/continue" => {
                let _ = stream.write_all(
                b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\ndone",
            );
            }
            "/api/not-modified" => {
                let _ = stream.write_all(b"HTTP/1.1 304 Not Modified\r\nETag: \"v1\"\r\n\r\n");
            }
            "/api/eof-body" => {
                let _ = stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nuntil-close");
            }
            _ => {}
        }
    });

    pipe.send_req_end(
        1,
        br#"{"method":"POST","path":"/api/continue","headers":[]}"#,
    );
    let (head1, body1) = pipe.read_response_body(1);
    assert!(head1.contains("\"status\":200") && body1 == b"done");

    pipe.send_req_end(
        2,
        br#"{"method":"GET","path":"/api/not-modified","headers":[]}"#,
    );
    let (head2, body2) = pipe.read_response_body(2);
    assert!(head2.contains("\"status\":304") && body2.is_empty());

    pipe.send_req_end(
        3,
        br#"{"method":"GET","path":"/api/eof-body","headers":[]}"#,
    );
    let (head3, body3) = pipe.read_response_body(3);
    assert!(head3.contains("\"status\":200") && body3 == b"until-close");

    pipe.finish_zero();
}

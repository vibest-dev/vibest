use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, RwLock, mpsc};
use std::thread;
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

static SPAWN_GATE: RwLock<()> = RwLock::new(());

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

struct ParsedHttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn read_http_request(stream: &mut UnixStream) -> Option<ParsedHttpRequest> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let n = reader.read_line(&mut request_line).ok()?;
    if n == 0 {
        return None;
    }
    let trimmed_line = request_line.trim_end_matches(['\r', '\n']);
    let mut parts = trimmed_line.split_ascii_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();

    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line).ok()?;
        if read == 0 {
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

#[test]
fn missing_socket_returns_daemon_unavailable_without_stdout() {
    let home = TempHome::new("enoent");
    let mut stdout = Vec::new();
    let result = serve_pipe(&home.socket_path(), &b""[..], &mut stdout);

    match result {
        Err(ConnectError::DaemonUnavailable(error)) => {
            assert_eq!(error.kind(), ErrorKind::NotFound);
        }
        other => panic!("expected DaemonUnavailable(NotFound), got {other:?}"),
    }
    assert!(stdout.is_empty());

    let output = spawn_connect(home.path(), &[], &[])
        .wait_with_output()
        .expect("wait");
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    assert!(
        String::from_utf8_lossy(&output.stderr).contains("vibestd unavailable"),
        "stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn stale_socket_returns_daemon_unavailable_without_stdout() {
    let home = TempHome::new("econnrefused");
    {
        let _guard = SPAWN_GATE.write().expect("spawn gate write");
        let listener = UnixListener::bind(home.socket_path()).expect("bind");
        drop(listener);
    }

    let mut stdout = Vec::new();
    let result = serve_pipe(&home.socket_path(), &b""[..], &mut stdout);

    match result {
        Err(ConnectError::DaemonUnavailable(error)) => {
            assert_eq!(error.kind(), ErrorKind::ConnectionRefused);
        }
        other => panic!("expected DaemonUnavailable(ConnectionRefused), got {other:?}"),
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
    let home = TempHome::new("handshake");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);

    let server = thread::spawn(move || {
        while let Some(stream) = accept_until_stopped(&listener, &server_stop) {
            drop(stream);
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("read magic");
    assert_eq!(&magic, PIPE_MAGIC);

    stdin.write_all(PIPE_MAGIC).expect("write magic");
    stdin
        .write_all(&wire_frame(FRAME_PING, 0, &[]))
        .expect("write ping");
    stdin.flush().expect("flush");

    let (kind, stream_id, payload) = read_wire_frame(&mut stdout);
    assert_eq!(kind, FRAME_PONG);
    assert_eq!(stream_id, 0);
    assert!(payload.is_empty());

    drop(stdin);
    let output = child.wait_with_output().expect("wait");
    assert_eq!(output.status.code(), Some(0));
    assert!(output.stderr.is_empty());

    let mut bad_child = spawn_connect(home.path(), &[], &[]);
    let mut bad_stdin = bad_child.stdin.take().expect("stdin");
    bad_stdin
        .write_all(b"{\"jsonrpc\":\"2.0\"}\n")
        .expect("write bad magic");
    drop(bad_stdin);
    let bad_output = bad_child.wait_with_output().expect("wait bad");
    assert_eq!(bad_output.status.code(), Some(1));
    assert_eq!(&bad_output.stdout, PIPE_MAGIC);
    assert!(
        String::from_utf8_lossy(&bad_output.stderr).contains("incompatible peer magic"),
        "stderr={}",
        String::from_utf8_lossy(&bad_output.stderr)
    );

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn round_trips_multi_kb_binary_post_fixed_length_head_and_204() {
    let home = TempHome::new("roundtrip");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);

    let server = thread::spawn(move || {
        while let Some(mut stream) = accept_until_stopped(&listener, &server_stop) {
            thread::spawn(move || {
                let Some(req) = read_http_request(&mut stream) else {
                    return;
                };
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
                        let had_cl = req.headers.get("content-length").map(String::as_str);
                        let had_te = req.headers.contains_key("transfer-encoding");
                        let reply = format!(
                            "cl={};te={};body={}",
                            had_cl.unwrap_or("none"),
                            had_te,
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
                        let _ = stream.write_all(
                            b"HTTP/1.1 200 OK\r\nContent-Length: 9999\r\nX-Meta: yes\r\n\r\n",
                        );
                    }
                    _ => {
                        let _ = stream
                            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    }
                }
            });
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    assert_eq!(&magic, PIPE_MAGIC);
    stdin.write_all(PIPE_MAGIC).expect("write magic");

    let binary_payload: Vec<u8> = (0..131_072usize).map(|i| (i % 256) as u8).collect();
    let req_head = br#"{"method":"POST","path":"/api/echo?x=1","headers":[["x-custom","alpha"],["content-type","application/octet-stream"]]}"#;
    stdin
        .write_all(&wire_frame(FRAME_REQ_HEAD, 1, req_head))
        .expect("head 1");
    for chunk in binary_payload.chunks(25_000) {
        stdin
            .write_all(&wire_frame(FRAME_REQ_DATA, 1, chunk))
            .expect("data 1");
    }
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 1, &[]))
        .expect("end 1");
    stdin.flush().expect("flush 1");

    let (kind, sid, head_bytes) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 1));
    let head_str = String::from_utf8(head_bytes).expect("utf8 res head");
    assert!(head_str.contains("\"status\":200"), "head={head_str}");
    assert!(
        head_str.contains("[\"x-echo-header\",\"alpha\"]"),
        "head={head_str}"
    );

    let mut echoed = Vec::new();
    loop {
        let (kind, sid, payload) = read_wire_frame(&mut stdout);
        assert_eq!(sid, 1);
        match kind {
            FRAME_RES_DATA => echoed.extend_from_slice(&payload),
            FRAME_RES_END => break,
            other => panic!("unexpected frame {other}"),
        }
    }
    assert_eq!(echoed, binary_payload);

    let fixed_head =
        br#"{"method":"POST","path":"/api/fixed","headers":[["content-length","11"]]}"#;
    stdin
        .write_all(&wire_frame(FRAME_REQ_HEAD, 2, fixed_head))
        .expect("head 2");
    stdin
        .write_all(&wire_frame(FRAME_REQ_DATA, 2, b"hello world"))
        .expect("data 2");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 2, &[]))
        .expect("end 2");
    stdin.flush().expect("flush 2");

    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 2));
    let mut fixed_body = Vec::new();
    loop {
        let (kind, sid, payload) = read_wire_frame(&mut stdout);
        assert_eq!(sid, 2);
        match kind {
            FRAME_RES_DATA => fixed_body.extend_from_slice(&payload),
            FRAME_RES_END => break,
            other => panic!("unexpected frame {other}"),
        }
    }
    assert_eq!(
        String::from_utf8(fixed_body).expect("utf8"),
        "cl=11;te=false;body=hello world"
    );

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            3,
            br#"{"method":"GET","path":"/api/empty","headers":[]}"#,
        ))
        .expect("head 3");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 3, &[]))
        .expect("end 3");
    stdin.flush().expect("flush 3");

    let (kind, sid, head3) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 3));
    assert!(String::from_utf8_lossy(&head3).contains("\"status\":204"));
    let (kind, sid, payload) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_END, 3));
    assert!(payload.is_empty());

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            4,
            br#"{"method":"HEAD","path":"/api/meta","headers":[]}"#,
        ))
        .expect("head 4");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 4, &[]))
        .expect("end 4");
    stdin.flush().expect("flush 4");

    let (kind, sid, head4) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 4));
    assert!(String::from_utf8_lossy(&head4).contains("[\"x-meta\",\"yes\"]"));
    let (kind, sid, payload) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_END, 4));
    assert!(payload.is_empty());

    drop(stdin);
    let output = child.wait_with_output().expect("wait");
    assert_eq!(output.status.code(), Some(0));

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn streams_chunked_sse_incrementally_and_multiplexes_concurrent_streams() {
    let home = TempHome::new("sse-mux");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(std::sync::Mutex::new(release_rx));

    let server = thread::spawn(move || {
        while let Some(mut stream) = accept_until_stopped(&listener, &server_stop) {
            let release_rx = Arc::clone(&release_rx);
            thread::spawn(move || {
                let Some(req) = read_http_request(&mut stream) else {
                    return;
                };
                match req.path.as_str() {
                    "/api/events" => {
                        let _ = stream.write_all(
                            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n",
                        );
                        let _ = stream.write_all(b"d\r\ndata: first\n\n\r\n");
                        let _ = stream.flush();
                        let _ = release_rx
                            .lock()
                            .expect("lock")
                            .recv_timeout(Duration::from_secs(5));
                        let _ = stream.write_all(b"e\r\ndata: second\n\n\r\n0\r\n\r\n");
                        let _ = stream.flush();
                    }
                    "/api/fast" => {
                        let _ = stream
                            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nfast-ok");
                        let _ = stream.flush();
                    }
                    _ => {}
                }
            });
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    stdin.write_all(PIPE_MAGIC).expect("write magic");

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            1,
            br#"{"method":"GET","path":"/api/events","headers":[]}"#,
        ))
        .expect("sse head");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 1, &[]))
        .expect("sse end");
    stdin.flush().expect("flush");

    let (kind, sid, head1) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 1));
    assert!(String::from_utf8_lossy(&head1).contains("text/event-stream"));

    let (kind, sid, chunk1) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_DATA, 1));
    assert_eq!(chunk1, b"data: first\n\n");

    stdin
        .write_all(&wire_frame(FRAME_PING, 0, &[]))
        .expect("ping");
    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            2,
            br#"{"method":"GET","path":"/api/fast","headers":[]}"#,
        ))
        .expect("fast head");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 2, &[]))
        .expect("fast end");
    stdin.flush().expect("flush");

    let mut got_pong = false;
    let mut fast_body = Vec::new();
    let mut fast_ended = false;

    while !(got_pong && fast_ended) {
        let (kind, sid, payload) = read_wire_frame(&mut stdout);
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

    let (kind, sid, chunk2) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_DATA, 1));
    assert_eq!(chunk2, b"data: second\n\n");

    let (kind, sid, end_payload) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_END, 1));
    assert!(end_payload.is_empty());

    drop(stdin);
    let output = child.wait_with_output().expect("wait");
    assert_eq!(output.status.code(), Some(0));

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn frame_rst_cancels_active_stream_and_stdin_eof_exits_cleanly() {
    let home = TempHome::new("rst-and-eof");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);
    let disconnected = Arc::new(AtomicUsize::new(0));
    let server_disconnected = Arc::clone(&disconnected);

    let server = thread::spawn(move || {
        while let Some(mut stream) = accept_until_stopped(&listener, &server_stop) {
            let server_disconnected = Arc::clone(&server_disconnected);
            let server_stop = Arc::clone(&server_stop);
            thread::spawn(move || {
                let Some(_req) = read_http_request(&mut stream) else {
                    return;
                };
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n",
                );
                let _ = stream.write_all(b"b\r\ndata: open\n\r\n");
                let _ = stream.flush();

                let mut probe = [0u8; 1];
                let _ = stream.set_read_timeout(Some(Duration::from_millis(50)));
                while !server_stop.load(Ordering::SeqCst) {
                    match stream.read(&mut probe) {
                        Ok(0) => {
                            server_disconnected.fetch_add(1, Ordering::SeqCst);
                            return;
                        }
                        Ok(_) => {}
                        Err(err)
                            if matches!(
                                err.kind(),
                                ErrorKind::WouldBlock
                                    | ErrorKind::TimedOut
                                    | ErrorKind::Interrupted
                            ) => {}
                        Err(_) => {
                            server_disconnected.fetch_add(1, Ordering::SeqCst);
                            return;
                        }
                    }
                }
            });
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    stdin.write_all(PIPE_MAGIC).expect("write magic");

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            1,
            br#"{"method":"GET","path":"/api/stream","headers":[]}"#,
        ))
        .expect("head 1");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 1, &[]))
        .expect("end 1");
    stdin.flush().expect("flush");

    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 1));
    let (kind, sid, data) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_DATA, 1));
    assert_eq!(data, b"data: open\n");

    stdin
        .write_all(&wire_frame(FRAME_RST, 1, &[]))
        .expect("rst 1");
    stdin
        .write_all(&wire_frame(FRAME_PING, 0, &[]))
        .expect("ping");
    stdin.flush().expect("flush");

    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_PONG, 0));

    let deadline = Instant::now() + Duration::from_secs(2);
    while disconnected.load(Ordering::SeqCst) < 1 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(disconnected.load(Ordering::SeqCst), 1);

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            2,
            br#"{"method":"GET","path":"/api/stream","headers":[]}"#,
        ))
        .expect("head 2");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 2, &[]))
        .expect("end 2");
    stdin.flush().expect("flush");

    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 2));
    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_DATA, 2));

    drop(stdin);
    let output = child.wait_with_output().expect("wait");
    assert_eq!(output.status.code(), Some(0));

    let deadline = Instant::now() + Duration::from_secs(2);
    while disconnected.load(Ordering::SeqCst) < 2 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(disconnected.load(Ordering::SeqCst), 2);

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn malformed_req_head_sends_rst_without_killing_pipe() {
    let home = TempHome::new("malformed");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);

    let server = thread::spawn(move || {
        while let Some(stream) = accept_until_stopped(&listener, &server_stop) {
            drop(stream);
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    stdin.write_all(PIPE_MAGIC).expect("write magic");

    stdin
        .write_all(&wire_frame(FRAME_REQ_HEAD, 7, b"{not valid json"))
        .expect("bad json");
    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            8,
            br#"{"method":"GET BAD","path":"/","headers":[]}"#,
        ))
        .expect("bad method");
    stdin
        .write_all(&wire_frame(FRAME_PING, 0, &[]))
        .expect("ping");
    stdin.flush().expect("flush");

    let (kind, sid, payload) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RST, 7));
    assert_eq!(payload, b"malformed request head");

    let (kind, sid, payload) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RST, 8));
    assert_eq!(payload, b"malformed request head");

    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_PONG, 0));

    drop(stdin);
    let output = child.wait_with_output().expect("wait");
    assert_eq!(output.status.code(), Some(0));

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn broken_pipe_on_stdout_exits_cleanly() {
    let home = TempHome::new("epipe");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);

    let server = thread::spawn(move || {
        while let Some(stream) = accept_until_stopped(&listener, &server_stop) {
            drop(stream);
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    drop(stdout);

    let _ = stdin.write_all(PIPE_MAGIC);
    let _ = stdin.write_all(&wire_frame(FRAME_PING, 0, &[]));
    let _ = stdin.flush();
    drop(stdin);

    let status = child.wait().expect("wait");
    assert_eq!(status.code(), Some(0));

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn stalled_large_post_does_not_block_ping_or_rst_cancellation() {
    let home = TempHome::new("stalled-post");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);
    let accepted = Arc::new(AtomicUsize::new(0));
    let server_accepted = Arc::clone(&accepted);

    let server = thread::spawn(move || {
        let mut held = Vec::new();
        while let Some(stream) = accept_until_stopped(&listener, &server_stop) {
            let count = server_accepted.fetch_add(1, Ordering::SeqCst);
            if count == 0 {
                drop(stream);
            } else {
                held.push(stream);
            }
        }
        drop(held);
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    stdin.write_all(PIPE_MAGIC).expect("write magic");

    let req_head = br#"{"method":"POST","path":"/api/stall","headers":[]}"#;
    let payload = vec![0x55u8; 256 * 1024];
    stdin
        .write_all(&wire_frame(FRAME_REQ_HEAD, 1, req_head))
        .expect("head 1");
    stdin
        .write_all(&wire_frame(FRAME_REQ_DATA, 1, &payload))
        .expect("data 1");
    stdin
        .write_all(&wire_frame(FRAME_PING, 0, &[]))
        .expect("ping");
    stdin.flush().expect("flush");

    let (pong_tx, pong_rx) = mpsc::channel();
    let reader = thread::spawn(move || {
        let first = read_wire_frame(&mut stdout);
        let _ = pong_tx.send(first);
        let second = read_wire_frame(&mut stdout);
        let _ = pong_tx.send(second);
    });

    let (kind, sid, _) = pong_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("FRAME_PONG must not be blocked by stalled upstream POST");
    assert_eq!((kind, sid), (FRAME_PONG, 0));

    stdin
        .write_all(&wire_frame(FRAME_RST, 1, &[]))
        .expect("rst 1");
    stdin
        .write_all(&wire_frame(FRAME_PING, 0, &[]))
        .expect("ping 2");
    stdin.flush().expect("flush 2");

    let (kind, sid, _) = pong_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("FRAME_PONG after FRAME_RST");
    assert_eq!((kind, sid), (FRAME_PONG, 0));

    drop(stdin);
    let deadline = Instant::now() + Duration::from_secs(2);
    let exit_status = loop {
        if let Some(status) = child.try_wait().expect("try_wait") {
            break status;
        }
        assert!(
            Instant::now() < deadline,
            "vibest-connect hung after FRAME_RST and stdin EOF"
        );
        thread::sleep(Duration::from_millis(10));
    };
    assert_eq!(exit_status.code(), Some(0));

    reader.join().expect("join reader");
    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn rejects_malformed_headers_smuggling_and_duplicate_host() {
    let home = TempHome::new("header-validation");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);
    let requests_seen = Arc::new(AtomicUsize::new(0));
    let server_requests = Arc::clone(&requests_seen);

    let server = thread::spawn(move || {
        while let Some(mut stream) = accept_until_stopped(&listener, &server_stop) {
            if read_http_request(&mut stream).is_some() {
                server_requests.fetch_add(1, Ordering::SeqCst);
            }
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    stdin.write_all(PIPE_MAGIC).expect("write magic");

    let cases: &[&[u8]] = &[
        br#"{"method":"GET","path":"/a","headers":[["bad name","v"]]}"#,
        br#"{"method":"GET","path":"/a","headers":[["x-test","v\r\nX-Injected: 1"]]}"#,
        br#"{"method":"GET","path":"/a","headers":[["x-test","v\u0000nul"]]}"#,
        br#"{"method":"POST","path":"/a","headers":[["content-length","5"],["transfer-encoding","chunked"]]}"#,
        br#"{"method":"GET","path":"/a","headers":[["host","a"],["Host","b"]]}"#,
        br#"{"method":"POST","path":"/a","headers":[["content-length","notanumber"]]}"#,
    ];

    for (index, payload) in cases.iter().enumerate() {
        let sid = (index + 1) as u32;
        stdin
            .write_all(&wire_frame(FRAME_REQ_HEAD, sid, payload))
            .expect("write bad req head");
    }
    stdin
        .write_all(&wire_frame(FRAME_PING, 0, &[]))
        .expect("write ping");
    stdin.flush().expect("flush");

    for index in 0..cases.len() {
        let expected_sid = (index + 1) as u32;
        let (kind, sid, payload) = read_wire_frame(&mut stdout);
        assert_eq!((kind, sid), (FRAME_RST, expected_sid));
        assert_eq!(payload, b"malformed request head");
    }

    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_PONG, 0));
    assert_eq!(requests_seen.load(Ordering::SeqCst), 0);

    drop(stdin);
    let output = child.wait_with_output().expect("wait");
    assert_eq!(output.status.code(), Some(0));

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn closing_stdout_with_open_stdin_during_sse_exits_promptly() {
    let home = TempHome::new("stdout-close-open-stdin");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);

    let server = thread::spawn(move || {
        while let Some(mut stream) = accept_until_stopped(&listener, &server_stop) {
            let server_stop = Arc::clone(&server_stop);
            thread::spawn(move || {
                let Some(_req) = read_http_request(&mut stream) else {
                    return;
                };
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n",
                );
                while !server_stop.load(Ordering::SeqCst) {
                    if stream.write_all(b"b\r\ndata: tick\n\r\n").is_err() {
                        return;
                    }
                    thread::sleep(Duration::from_millis(20));
                }
            });
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    stdin.write_all(PIPE_MAGIC).expect("write magic");
    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            1,
            br#"{"method":"GET","path":"/api/sse","headers":[]}"#,
        ))
        .expect("head");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 1, &[]))
        .expect("end");
    stdin.flush().expect("flush");

    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 1));
    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_DATA, 1));

    drop(stdout);

    let deadline = Instant::now() + Duration::from_secs(2);
    let status = loop {
        if let Some(status) = child.try_wait().expect("try_wait") {
            break status;
        }
        assert!(
            Instant::now() < deadline,
            "vibest-connect hung on stdout BrokenPipe while stdin remained open"
        );
        thread::sleep(Duration::from_millis(10));
    };
    assert_eq!(status.code(), Some(0));

    drop(stdin);
    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

#[test]
fn handles_100_continue_304_not_modified_and_eof_delimited_bodies() {
    let home = TempHome::new("http-edge-responses");
    let listener = UnixListener::bind(home.socket_path()).expect("bind");
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);

    let server = thread::spawn(move || {
        while let Some(mut stream) = accept_until_stopped(&listener, &server_stop) {
            thread::spawn(move || {
                let Some(req) = read_http_request(&mut stream) else {
                    return;
                };
                match req.path.as_str() {
                    "/api/continue" => {
                        let _ = stream.write_all(
                            b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\ndone",
                        );
                    }
                    "/api/not-modified" => {
                        let _ =
                            stream.write_all(b"HTTP/1.1 304 Not Modified\r\nETag: \"v1\"\r\n\r\n");
                    }
                    "/api/eof-body" => {
                        let _ = stream.write_all(
                            b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nuntil-close",
                        );
                    }
                    _ => {}
                }
            });
        }
    });

    let mut child = spawn_connect(home.path(), &[], &[]);
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut magic = [0u8; 8];
    stdout.read_exact(&mut magic).expect("magic");
    stdin.write_all(PIPE_MAGIC).expect("write magic");

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            1,
            br#"{"method":"POST","path":"/api/continue","headers":[]}"#,
        ))
        .expect("head 1");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 1, &[]))
        .expect("end 1");
    stdin.flush().expect("flush 1");

    let (kind, sid, head1) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 1));
    assert!(String::from_utf8_lossy(&head1).contains("\"status\":200"));
    let (kind, sid, body1) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_DATA, 1));
    assert_eq!(body1, b"done");
    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_END, 1));

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            2,
            br#"{"method":"GET","path":"/api/not-modified","headers":[]}"#,
        ))
        .expect("head 2");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 2, &[]))
        .expect("end 2");
    stdin.flush().expect("flush 2");

    let (kind, sid, head2) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 2));
    assert!(String::from_utf8_lossy(&head2).contains("\"status\":304"));
    let (kind, sid, _) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_END, 2));

    stdin
        .write_all(&wire_frame(
            FRAME_REQ_HEAD,
            3,
            br#"{"method":"GET","path":"/api/eof-body","headers":[]}"#,
        ))
        .expect("head 3");
    stdin
        .write_all(&wire_frame(FRAME_REQ_END, 3, &[]))
        .expect("end 3");
    stdin.flush().expect("flush 3");

    let (kind, sid, head3) = read_wire_frame(&mut stdout);
    assert_eq!((kind, sid), (FRAME_RES_HEAD, 3));
    assert!(String::from_utf8_lossy(&head3).contains("\"status\":200"));
    let mut eof_body = Vec::new();
    loop {
        let (kind, sid, payload) = read_wire_frame(&mut stdout);
        assert_eq!(sid, 3);
        match kind {
            FRAME_RES_DATA => eof_body.extend_from_slice(&payload),
            FRAME_RES_END => break,
            other => panic!("unexpected frame {other}"),
        }
    }
    assert_eq!(eof_body, b"until-close");

    drop(stdin);
    let output = child.wait_with_output().expect("wait");
    assert_eq!(output.status.code(), Some(0));

    stop.store(true, Ordering::SeqCst);
    server.join().expect("join server");
}

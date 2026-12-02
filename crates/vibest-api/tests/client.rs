use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixListener;
use vibest_api::{
    ApiError, CallerHeaders, Client, DaemonOptions, EFFECT_STREAM_FAILURE_EVENT, ensure_daemon,
    resolve_daemon_exec_from, socket_path_in,
};
use vibest_api_types::{
    DaemonStopRequest, DaemonStopResponse, EventSubscribeQuery, EventSubscribeQueryFollow,
    PROTOCOL, PingResult, StoredEvent, endpoints, headers,
};

struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/va-it-{}-{label}-{id}", std::process::id()));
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

#[derive(Debug)]
struct CapturedRequest {
    method: String,
    target: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

async fn read_http_request(stream: &mut tokio::net::UnixStream) -> Option<CapturedRequest> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let n = reader.read_line(&mut request_line).await.ok()?;
    if n == 0 {
        return None;
    }
    let mut parts = request_line.trim_end_matches(['\r', '\n']).splitn(3, ' ');
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();

    let mut hdrs = HashMap::new();
    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line).await.ok()?;
        if read == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            let key = name.trim().to_ascii_lowercase();
            let val = value.trim().to_string();
            if key == "content-length" {
                content_length = val.parse().unwrap_or(0);
            }
            hdrs.insert(key, val);
        }
    }

    let mut body = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut body).await.ok()?;
    }

    Some(CapturedRequest {
        method,
        target,
        headers: hdrs,
        body,
    })
}

async fn write_json_response(stream: &mut tokio::net::UnixStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.flush().await;
}

async fn write_chunk(stream: &mut tokio::net::UnixStream, chunk: &[u8]) {
    let header = format!("{:x}\r\n", chunk.len());
    let _ = stream.write_all(header.as_bytes()).await;
    let _ = stream.write_all(chunk).await;
    let _ = stream.write_all(b"\r\n").await;
    let _ = stream.flush().await;
}

#[tokio::test]
async fn unix_socket_json_rpc_propagates_headers_and_preserves_key_order() {
    let dir = TempDir::new("json");
    let sock = socket_path_in(&dir.0);
    let listener = UnixListener::bind(&sock).expect("bind unix listener");

    let server = tokio::spawn(async move {
        let mut captured = Vec::new();
        for _ in 0..3 {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let req = read_http_request(&mut stream).await.expect("read req");
            match (req.method.as_str(), req.target.as_str()) {
                ("GET", "/api/daemon/ping") => {
                    write_json_response(
                        &mut stream,
                        "200 OK",
                        r#"{"protocol":20,"version":"0.0.2-dev","pid":42,"instance":"inst_a","capabilities":{"events":true}}"#,
                    )
                    .await;
                }
                ("POST", "/api/daemon/stop") => {
                    let parsed: DaemonStopRequest =
                        serde_json::from_slice(&req.body).expect("decode stop req");
                    let reply = serde_json::to_string(&DaemonStopResponse {
                        instance: parsed.instance,
                    })
                    .expect("encode stop resp");
                    write_json_response(&mut stream, "200 OK", &reply).await;
                }
                ("GET", "/api/session/raw-order") => {
                    write_json_response(&mut stream, "200 OK", r#"{"z":1,"a":2,"m":3}"#).await;
                }
                other => panic!("unexpected request: {other:?}"),
            }
            captured.push(req);
        }
        captured
    });

    let mut caller = CallerHeaders::session("ses_123", Some("prj_456".to_string()));
    caller.repository = Some("/tmp/my repo".to_string());
    caller.cwd = Some("/tmp/my repo/中文".to_string());
    let client = Client::unix_with_headers(&sock, caller).expect("build client");

    let ping: PingResult = client.ping().await.expect("ping");
    assert_eq!(ping.protocol, Some(PROTOCOL as f64));
    assert_eq!(ping.version, "0.0.2-dev");
    assert_eq!(ping.instance.as_deref(), Some("inst_a"));

    let stop: DaemonStopResponse = client
        .post_json(
            endpoints::DAEMON_STOP.path,
            &DaemonStopRequest {
                instance: "inst_a".to_string(),
            },
        )
        .await
        .expect("post stop");
    assert_eq!(stop.instance, "inst_a");

    let raw: Value = client
        .get_json("/api/session/raw-order")
        .await
        .expect("get raw value");
    assert_eq!(
        serde_json::to_string(&raw).expect("serialize raw"),
        r#"{"z":1,"a":2,"m":3}"#
    );

    let captured = server.await.expect("server join");
    assert_eq!(captured.len(), 3);
    for req in &captured {
        assert_eq!(
            req.headers.get(headers::PROTOCOL).map(String::as_str),
            Some(PROTOCOL.to_string().as_str())
        );
        assert_eq!(
            req.headers.get(headers::CALLER).map(String::as_str),
            Some("session")
        );
        assert_eq!(
            req.headers.get(headers::SESSION_ID).map(String::as_str),
            Some("ses_123")
        );
        assert_eq!(
            req.headers.get(headers::PROJECT_ID).map(String::as_str),
            Some("prj_456")
        );
        assert_eq!(
            req.headers.get(headers::REPOSITORY).map(String::as_str),
            Some("/tmp/my repo")
        );
        assert_eq!(
            req.headers.get(headers::CWD).map(String::as_str),
            Some("%2Ftmp%2Fmy%20repo%2F%E4%B8%AD%E6%96%87")
        );
    }
}

#[tokio::test]
async fn structured_api_errors_decode_tagged_and_plain_responses() {
    let dir = TempDir::new("errors");
    let sock = socket_path_in(&dir.0);
    let listener = UnixListener::bind(&sock).expect("bind unix listener");

    let server = tokio::spawn(async move {
        let responses = [
            (
                "404 Not Found",
                r#"{"_tag":"NoSuchSession","id":"ses_missing","message":"no session ses_missing"}"#,
            ),
            (
                "409 Conflict",
                r#"{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}"#,
            ),
            (
                "409 Conflict",
                r#"{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"mismatch","action":"vibest update","method":"session.list","callerProtocol":"20"}"#,
            ),
            (
                "409 Conflict",
                r#"{"_tag":"DaemonBusy","blockers":[{"id":"ses_1","reason":"running"}]}"#,
            ),
            (
                "426 Upgrade Required",
                r#"{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"upgrade required","action":"vibest update","method":"session.list","callerProtocol":"20"}"#,
            ),
            ("500 Internal Server Error", r#"{"message":"boom"}"#),
        ];

        for (status, body) in responses {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let _ = read_http_request(&mut stream).await.expect("read req");
            write_json_response(&mut stream, status, body).await;
        }
    });

    let client = Client::unix(&sock).expect("build client");

    let err1 = client.get_json::<Value>("/api/e1").await.unwrap_err();
    assert_eq!(err1.status(), Some(404));
    assert_eq!(err1.to_string(), "NoSuchSession: no session ses_missing");
    assert!(!err1.is_protocol_rejected());

    let err2 = client.get_json::<Value>("/api/e2").await.unwrap_err();
    assert_eq!(err2.status(), Some(409));
    assert_eq!(
        err2.to_string(),
        "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id"
    );

    let err3 = client.get_json::<Value>("/api/e3").await.unwrap_err();
    assert!(err3.is_protocol_rejected());
    assert_eq!(err3.to_string(), "ProtocolRejected: mismatch");

    let err4 = client.get_json::<Value>("/api/e4").await.unwrap_err();
    assert_eq!(
        err4.to_string(),
        "DaemonBusy: vibestd was not stopped; still in use by:\n  ses_1: running"
    );

    let err_426 = client.get_json::<Value>("/api/e426").await.unwrap_err();
    assert_eq!(err_426.status(), Some(426));
    assert!(err_426.is_protocol_rejected());
    assert_eq!(err_426.to_string(), "ProtocolRejected: upgrade required");

    let err5 = client.get_json::<Value>("/api/e5").await.unwrap_err();
    assert_eq!(err5.status(), Some(500));
    assert_eq!(err5.to_string(), "boom");

    server.await.expect("server join");
}

#[tokio::test]
async fn chunked_sse_stream_skips_keepalive_and_decodes_typed_stored_events() {
    let dir = TempDir::new("sse");
    let sock = socket_path_in(&dir.0);
    let listener = UnixListener::bind(&sock).expect("bind unix listener");

    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.expect("accept");
        let req = read_http_request(&mut stream).await.expect("read sse req");

        let headers_out = concat!(
            "HTTP/1.1 200 OK\r\n",
            "Content-Type: text/event-stream\r\n",
            "Transfer-Encoding: chunked\r\n",
            "Connection: close\r\n\r\n"
        );
        stream.write_all(headers_out.as_bytes()).await.unwrap();
        stream.flush().await.unwrap();

        write_chunk(&mut stream, b": keep-alive\n\n").await;
        tokio::time::sleep(Duration::from_millis(10)).await;

        let ev1 = r#"event: message
data: {"id":"evt_1","type":"project.added","created":100,"durable":{"aggregateId":"prj_1","seq":1,"version":1},"data":{"ok":true}}

"#;
        write_chunk(&mut stream, &ev1.as_bytes()[..35]).await;
        tokio::time::sleep(Duration::from_millis(10)).await;
        write_chunk(&mut stream, &ev1.as_bytes()[35..]).await;

        write_chunk(&mut stream, b": heartbeat\n\n").await;

        let ev2 = r#"data: {"id":"evt_2","type":"session.created","created":200,"durable":{"aggregateId":"ses_1","seq":2,"version":1},"data":{"agent":"general"}}

"#;
        write_chunk(&mut stream, ev2.as_bytes()).await;

        let failure = format!(
            "event: {EFFECT_STREAM_FAILURE_EVENT}\ndata: {{\"_tag\":\"WatchLagged\",\"message\":\"consumer fell behind\"}}\n\n"
        );
        write_chunk(&mut stream, failure.as_bytes()).await;

        stream.write_all(b"0\r\n\r\n").await.unwrap();
        stream.flush().await.unwrap();
        req
    });

    let client = Client::unix_with_headers(&sock, CallerHeaders::cli("/tmp/repo")).expect("client");
    let query = EventSubscribeQuery {
        session: Some("ses_1".to_string()),
        after: Some("0".to_string()),
        follow: Some(EventSubscribeQueryFollow::True),
    };

    let mut stream = client
        .get_sse_query::<_, StoredEvent>(endpoints::EVENT_SUBSCRIBE.path, &query)
        .await
        .expect("open sse");

    let first = stream
        .next()
        .await
        .expect("first item")
        .expect("decode first");
    assert_eq!(first.id, "evt_1");
    assert_eq!(first.r#type, "project.added");
    assert_eq!(first.created, 100);
    assert_eq!(first.durable.aggregate_id, "prj_1");
    assert_eq!(first.durable.seq, 1);
    assert_eq!(first.data, json!({"ok": true}));

    let second = stream
        .next()
        .await
        .expect("second item")
        .expect("decode second");
    assert_eq!(second.id, "evt_2");
    assert_eq!(second.r#type, "session.created");
    assert_eq!(second.durable.seq, 2);

    let third = stream.next().await.expect("third item");
    let err = third.expect_err("stream failure event");
    assert_eq!(err.to_string(), "WatchLagged: consumer fell behind");
    assert!(matches!(
        err,
        ApiError::SseFailure {
            tagged: Some(_),
            ..
        }
    ));

    assert!(stream.next().await.is_none());

    let req = server.await.expect("server join");
    assert_eq!(req.target, "/api/event?session=ses_1&after=0&follow=true");
    assert_eq!(
        req.headers.get("accept").map(String::as_str),
        Some("text/event-stream")
    );
}

#[tokio::test]
async fn without_timeout_waits_for_slow_response_beyond_short_timeout() {
    let dir = TempDir::new("without-timeout");
    let sock = socket_path_in(&dir.0);
    let listener = UnixListener::bind(&sock).expect("bind unix listener");

    let server = tokio::spawn(async move {
        for _ in 0..2 {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let _ = read_http_request(&mut stream).await;
            tokio::time::sleep(Duration::from_millis(120)).await;
            write_json_response(&mut stream, "200 OK", r#"{"ok":true}"#).await;
        }
    });

    let short = Client::unix(&sock)
        .expect("client")
        .with_timeout(Duration::from_millis(35));
    let timed_out = short.get_json::<Value>("/api/slow").await.unwrap_err();
    assert!(timed_out.is_timeout());

    let unlimited = short.without_timeout();
    let ok: Value = unlimited
        .get_json("/api/slow")
        .await
        .expect("without_timeout succeeds");
    assert_eq!(ok, json!({"ok": true}));

    server.await.expect("server join");
}

#[tokio::test]
async fn sse_header_wait_timeout_sets_is_timeout() {
    let dir = TempDir::new("sse-timeout");
    let sock = socket_path_in(&dir.0);
    let listener = UnixListener::bind(&sock).expect("bind unix listener");

    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.expect("accept");
        let _ = read_http_request(&mut stream).await;
        tokio::time::sleep(Duration::from_millis(250)).await;
    });

    let client = Client::unix(&sock)
        .expect("client")
        .with_timeout(Duration::from_millis(50));
    let err = match client
        .get_sse::<StoredEvent>(endpoints::EVENT_SUBSCRIBE.path)
        .await
    {
        Ok(_) => panic!("expected SSE header timeout"),
        Err(err) => err,
    };
    assert!(err.is_timeout());
    assert!(matches!(err, ApiError::Timeout(_)));

    server.await.expect("server join");
}

#[tokio::test]
async fn ensure_daemon_returns_immediately_when_already_running() {
    let dir = TempDir::new("already-up");
    let sock = socket_path_in(&dir.0);
    let listener = UnixListener::bind(&sock).expect("bind unix listener");

    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.expect("accept");
        let _ = read_http_request(&mut stream).await.expect("read ping");
        write_json_response(
            &mut stream,
            "200 OK",
            r#"{"protocol":20,"version":"0.0.2-dev","instance":"existing_inst"}"#,
        )
        .await;
    });

    let options = DaemonOptions::for_command(
        &dir.0,
        PathBuf::from("/nonexistent/should-not-run"),
        OsString::from("vibest"),
        vec![],
    );
    let ping = ensure_daemon(&options).await.expect("already running");
    assert_eq!(ping.instance.as_deref(), Some("existing_inst"));
    server.await.expect("server join");
}

fn kill_pid(pid: i32) {
    unsafe {
        let _ = libc::kill(pid, libc::SIGTERM);
    }
}

fn write_executable(path: &Path, content: &str) {
    fs::write(path, content).expect("write script");
    let mut perms = fs::metadata(path).expect("metadata").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).expect("chmod");
}

#[tokio::test]
async fn ensure_daemon_spawns_detached_process_with_arg0_and_polls_until_ready() {
    let dir = TempDir::new("spawn");
    let script = dir.0.join("fake-daemon.py");
    let pid_file = dir.0.join("daemon.pid");
    let ps_file = dir.0.join("daemon.ps");

    write_executable(
        &script,
        r#"import os, socket, sys, time

home = os.environ["VIBEST_HOME"]
sock_path = os.path.join(home, "vibest.sock")
with open(os.path.join(home, "daemon.pid"), "w") as f:
    f.write(str(os.getpid()))

time.sleep(0.15)
if os.path.exists(sock_path):
    os.unlink(sock_path)
srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
srv.bind(sock_path)
srv.listen(5)
srv.settimeout(5.0)
body = b'{"protocol":20,"version":"0.0.2-dev","instance":"spawned_inst"}'
resp = (
    b"HTTP/1.1 200 OK\r\n"
    b"Content-Type: application/json\r\n"
    + f"Content-Length: {len(body)}\r\n".encode()
    + b"Connection: close\r\n\r\n"
    + body
)
try:
    conn, _ = srv.accept()
    conn.recv(4096)
    conn.sendall(resp)
    conn.close()
finally:
    srv.close()
"#,
    );

    let sh_cmd = format!(
        "ps -p $$ -o command= > \"$VIBEST_HOME/daemon.ps\"; exec python3 {:?} \"$@\"",
        script.display()
    );
    let mut options = DaemonOptions::for_command(
        &dir.0,
        PathBuf::from("/bin/sh"),
        OsString::from("/canonical/bin/vibest"),
        vec![
            OsString::from("-c"),
            OsString::from(sh_cmd),
            OsString::from("/canonical/bin/vibest"),
            OsString::from("daemon"),
            OsString::from("--foreground"),
        ],
    );
    options.timeout = Duration::from_secs(5);
    options.poll_interval = Duration::from_millis(50);

    let ping = ensure_daemon(&options).await.expect("ensure_daemon");
    assert_eq!(ping.instance.as_deref(), Some("spawned_inst"));

    let ps_line = fs::read_to_string(&ps_file).expect("read ps");
    assert!(
        ps_line.trim().starts_with("/canonical/bin/vibest"),
        "expected canonical argv[0] in ps output, got: {ps_line}"
    );
    assert!(
        ps_line.contains("daemon --foreground"),
        "expected daemon args in ps output, got: {ps_line}"
    );

    if let Ok(pid_text) = fs::read_to_string(&pid_file)
        && let Ok(pid) = pid_text.trim().parse::<i32>()
    {
        kill_pid(pid);
    }
}

#[tokio::test]
async fn ensure_daemon_surfaces_tagged_error_from_log_when_child_exits() {
    let dir = TempDir::new("spawn-fail");
    let script = dir.0.join("failing-daemon.sh");

    write_executable(
        &script,
        "#!/bin/sh\necho 'MigrationFailed: catalog schema too old' >&2\nexit 1\n",
    );

    let mut options = DaemonOptions::for_command(
        &dir.0,
        &script,
        OsString::from("/canonical/bin/vibest"),
        vec![OsString::from("daemon"), OsString::from("--foreground")],
    );
    options.timeout = Duration::from_secs(2);
    options.poll_interval = Duration::from_millis(30);

    let err = ensure_daemon(&options).await.expect_err("expected failure");
    assert_eq!(
        err.to_string(),
        "DaemonUnavailable: MigrationFailed: catalog schema too old"
    );
}

#[test]
fn resolve_cli_exec_prefers_override_then_libexec_then_sibling() {
    let dir = TempDir::new("resolve");
    let pkg = dir.0.join("pkg");
    let bin_dir = pkg.join("bin");
    let libexec_dir = pkg.join("libexec");
    fs::create_dir_all(&bin_dir).unwrap();
    fs::create_dir_all(&libexec_dir).unwrap();

    let self_exe = bin_dir.join("vibest");
    let packaged = libexec_dir.join("vibestd");
    let sibling = bin_dir.join("vibestd");
    let explicit = dir.0.join("override-daemon");
    fs::write(&self_exe, "").unwrap();
    fs::write(&sibling, "").unwrap();
    fs::write(&explicit, "").unwrap();

    assert_eq!(
        resolve_daemon_exec_from(&self_exe, Some(explicit.as_os_str())).unwrap(),
        explicit
    );
    assert_eq!(resolve_daemon_exec_from(&self_exe, None).unwrap(), sibling);

    fs::write(&packaged, "").unwrap();
    assert_eq!(resolve_daemon_exec_from(&self_exe, None).unwrap(), packaged);
}

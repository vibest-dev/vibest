mod common;

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::os::unix::net::UnixListener;
use std::path::Path;
use std::process::{Command, ExitCode};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use common::{
    BIN, TempDir, base_command, forbid_cli_script, is_uuid_v4, read_http_request, run_with_stdin,
    spawn_scripted_server, stub_cli_stdin_script, write_executable,
};
use serde_json::{Value, json};
use vibest::commands::run::{FILE_CAP, read_attachments};
use vibest::rpc::{DispatchOutcome, RequestedFailure, block_on, with_requested_on_client_async};
use vibest_api::Client;
use vibest_api_types::{PROTOCOL, PingResult, capabilities, endpoints};

fn ping_with_caps(caps: &str) -> String {
    format!(
        r#"{{"protocol":{},"version":"0.0.2-dev","capabilities":{{{caps}}}}}"#,
        vibest_sock::PROTOCOL
    )
}

fn full_ping() -> String {
    ping_with_caps(
        r#""requests":true,"events":true,"agents":true,"spawnRuntime":true,"remoteSpawnProject":true,"spawnTask":true,"spawnFiles":true"#,
    )
}

fn kill_pid(pid: i32) {
    unsafe {
        let _ = libc::kill(pid, libc::SIGTERM);
    }
}

#[test]
fn read_attachments_encodes_base64_and_rejects_directories_missing_and_oversized() {
    let dir = TempDir::new("run-attach");
    let file_path = dir.0.join("notes.txt");
    fs::write(&file_path, b"hello\x00world").expect("write note");
    let sub_dir = dir.0.join("subdir");
    fs::create_dir_all(&sub_dir).expect("mkdir sub");

    let ok = read_attachments(&dir.0, &["notes.txt".to_string()]).expect("read ok");
    assert_eq!(ok.len(), 1);
    assert_eq!(ok[0].name, "notes.txt");
    assert_eq!(ok[0].content, STANDARD.encode(b"hello\x00world"));

    let dir_err = read_attachments(&dir.0, &["subdir".to_string()]).unwrap_err();
    assert_eq!(dir_err, "FileInput: --file subdir is not a regular file");

    let missing_err = read_attachments(&dir.0, &["missing.txt".to_string()]).unwrap_err();
    assert!(missing_err.starts_with("FileInput: cannot read --file missing.txt: "));

    let big_path = dir.0.join("big.bin");
    let big = fs::File::create(&big_path).expect("create big");
    big.set_len(FILE_CAP + 1).expect("set len");
    let big_err = read_attachments(&dir.0, &["big.bin".to_string()]).unwrap_err();
    assert_eq!(big_err, "FileInput: --file big.bin is larger than 10 MiB");
}

#[test]
fn run_validation_attachments_capability_gates_and_harness_guard() {
    let dir = TempDir::new("run-val");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let no_session = base_command(&dir.0, &stub, &dir.0)
        .args(["run", "do work"])
        .output()
        .expect("run without session");
    assert_eq!(no_session.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&no_session.stderr),
        "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal\n"
    );
    assert!(!sentinel.exists());

    let empty = base_command(&dir.0, &stub, &dir.0)
        .args(["run", "   "])
        .env("VIBEST_SESSION_ID", "ses_parent")
        .output()
        .expect("run empty prompt");
    assert_eq!(empty.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&empty.stderr),
        "EmptyInput: the prompt is empty\n"
    );

    let subdir = dir.0.join("folder");
    fs::create_dir_all(&subdir).expect("mkdir");
    let dir_attach = base_command(&dir.0, &stub, &dir.0)
        .args(["run", "--file", "folder", "do work"])
        .env("VIBEST_SESSION_ID", "ses_parent")
        .output()
        .expect("run dir file");
    assert_eq!(dir_attach.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&dir_attach.stderr),
        "FileInput: --file folder is not a regular file\n"
    );

    let stopped = base_command(&dir.0, &stub, &dir.0)
        .args(["run", "do work"])
        .env("VIBEST_SESSION_ID", "ses_parent")
        .output()
        .expect("run stopped daemon");
    assert_eq!(stopped.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&stopped.stderr)
            .starts_with("DaemonUnavailable: vibestd is unreachable on ")
    );
    assert!(!sentinel.exists());

    let sample = dir.0.join("doc.txt");
    fs::write(&sample, b"hi").expect("write sample");

    for (args, caps, expected) in [
        (
            &["run", "--runtime", "hc", "do work"][..],
            r#""requests":true"#,
            "LaunchFailed: this vibestd does not take --runtime on vibest run; run vibest update\n",
        ),
        (
            &["run", "--project", "prj_1", "do work"][..],
            r#""requests":true,"spawnRuntime":true"#,
            "LaunchFailed: this vibestd does not take --project on vibest run; run vibest update\n",
        ),
        (
            &["run", "--task", "T-1", "do work"][..],
            r#""requests":true,"spawnRuntime":true,"remoteSpawnProject":true"#,
            "LaunchFailed: this vibestd does not take --task on vibest run; run vibest update\n",
        ),
        (
            &["run", "--file", "doc.txt", "do work"][..],
            r#""requests":true,"spawnRuntime":true,"remoteSpawnProject":true,"spawnTask":true"#,
            "LaunchFailed: this vibestd does not take --file on vibest run; run vibest update\n",
        ),
    ] {
        let _ = fs::remove_file(&sock);
        let server = spawn_scripted_server(&sock, vec![Some(("200 OK", ping_with_caps(caps)))]);
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(args)
            .env("VIBEST_SESSION_ID", "ses_parent")
            .output()
            .expect("run cap check");
        let _ = server.join().expect("join");
        assert_eq!(out.status.code(), Some(1));
        assert_eq!(String::from_utf8_lossy(&out.stderr), expected);
    }

    let _ = fs::remove_file(&sock);
    let harness_list = r#"[{"harness":"claude","binary":"claude","problem":null,"models":[]}]"#;
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", harness_list.to_string())),
        ],
    );
    let guard_out = base_command(&dir.0, &stub, &dir.0)
        .args(["run", "claude"])
        .env("VIBEST_SESSION_ID", "ses_parent")
        .output()
        .expect("run harness guard");
    let reqs = server.join().expect("join guard");
    assert_eq!(reqs.len(), 2);
    assert_eq!(reqs[1].route, "/api/harness");
    assert_eq!(guard_out.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&guard_out.stderr),
        "EmptyInput: the prompt is missing: claude is a harness; give the prompt after it\n"
    );
    assert!(!sentinel.exists());
}

#[test]
fn run_spawns_with_full_payload_base64_attachments_uuid_and_drop_retry() {
    let dir = TempDir::new("run-spawn");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let note_path = dir.0.join("spec.bin");
    fs::write(&note_path, b"\x00abc\xff").expect("write spec");

    let spawn_resp =
        r#"{"id":"ses_child","machine":"mini","harness":"claude","decidedBy":{},"trace":[]}"#;
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", full_ping())),
            None,
            Some(("200 OK", full_ping())),
            Some(("200 OK", spawn_resp.to_string())),
        ],
    );

    let args: Vec<&str> = "run claude - --title Fix --provider anthropic --model opus --env K=V --share ses_shared --runtime hc --machine mini --project prj_remote --agent reviewer --file spec.bin --from ses_a --to ses_b --with ses_c --task T-43 --session rt_1"
        .split(' ')
        .collect();
    let out = run_with_stdin(
        base_command(&dir.0, &stub, &dir.0)
            .args(&args)
            .env("VIBEST_SESSION_ID", "ses_parent")
            .env("VIBEST_PROJECT_ID", "prj_parent"),
        b"prompt from stdin\n",
    );
    let reqs = server.join().expect("join spawn retry server");

    assert!(out.status.success(), "run failed: {out:?}");
    assert!(!sentinel.exists());
    assert!(out.stderr.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"id\":\"ses_child\",\"machine\":\"mini\"}\n"
    );
    assert_eq!(reqs.len(), 4);
    assert_eq!(reqs[1].method, "POST");
    assert_eq!(reqs[1].route, "/api/session/spawn");
    assert_eq!(reqs[3].route, "/api/session/spawn");

    let first_body: Value = serde_json::from_str(&reqs[1].body).expect("parse first body");
    let second_body: Value = serde_json::from_str(&reqs[3].body).expect("parse second body");
    let req_id_1 = first_body["request"].as_str().expect("request uuid 1");
    let req_id_2 = second_body["request"].as_str().expect("request uuid 2");
    assert!(is_uuid_v4(req_id_1));
    assert_eq!(req_id_1, req_id_2);
    assert_eq!(first_body["harness"], "claude");
    assert_eq!(first_body["prompt"], "prompt from stdin\n");
    assert_eq!(first_body["name"], "Fix");
    assert_eq!(first_body["provider"], "anthropic");
    assert_eq!(first_body["model"], "opus");
    assert_eq!(first_body["env"]["K"], "V");
    assert_eq!(first_body["share"], "ses_shared");
    assert_eq!(first_body["runtime"], "hc");
    assert_eq!(first_body["machine"], "mini");
    assert_eq!(first_body["project"], "prj_remote");
    assert_eq!(first_body["agent"], "reviewer");
    assert_eq!(first_body["task"], "T-43");
    assert_eq!(first_body["runtimeSession"], "rt_1");
    assert_eq!(first_body["files"][0]["name"], "spec.bin");
    assert_eq!(
        first_body["files"][0]["content"],
        STANDARD.encode(b"\x00abc\xff")
    );
    assert_eq!(first_body["from"][0]["id"], "ses_a");
    assert_eq!(first_body["to"][0]["id"], "ses_b");
    assert_eq!(first_body["with"][0]["id"], "ses_c");
    assert_eq!(first_body["callerEnv"]["VIBEST_SESSION_ID"], "ses_parent");

    let _ = fs::remove_file(&sock);
    let stdin_stub = dir.0.join("stdin-stub");
    write_executable(&stdin_stub, stub_cli_stdin_script());
    let mismatch_server = spawn_scripted_server(
        &sock,
        vec![Some((
            "200 OK",
            r#"{"protocol":999,"version":"9.0.0"}"#.to_string(),
        ))],
    );
    let fallback = run_with_stdin(
        base_command(&dir.0, &stdin_stub, &dir.0)
            .args(["run", "-"])
            .env("VIBEST_SESSION_ID", "ses_parent"),
        b"preserved stdin",
    );
    let _ = mismatch_server.join().expect("join mismatch");
    assert!(fallback.status.success());
    assert!(
        String::from_utf8_lossy(&fallback.stdout).ends_with("STDIN:preserved stdin"),
        "stdout={}",
        String::from_utf8_lossy(&fallback.stdout)
    );
}

#[test]
fn ensure_daemon_auto_starts_natively_for_cli_never_for_agent_or_status() {
    let dir = TempDir::new("autostart");
    let pid_file = dir.0.join("mock-daemon.pid");
    let args_file = dir.0.join("mock-daemon.args");
    let daemon_script = dir.0.join("mock-vibest-cli");

    write_executable(
        &daemon_script,
        r#"#!/usr/bin/env python3
import os, socket, sys

home = os.environ["VIBEST_HOME"]
with open(os.path.join(home, "mock-daemon.args"), "w") as f:
    f.write(" ".join(sys.argv[1:]))
with open(os.path.join(home, "mock-daemon.pid"), "w") as f:
    f.write(str(os.getpid()))

sock_path = os.path.join(home, "vibest.sock")
if os.path.exists(sock_path):
    os.unlink(sock_path)
srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
srv.bind(sock_path)
srv.listen(8)
srv.settimeout(5.0)

ping_body = b'{"protocol":20,"version":"0.0.2-dev","capabilities":{"requests":true}}'
ls_body = b'{"sessions":[],"machines":[]}'
sub_body = b'[]'

def respond(conn, body):
    resp = (
        b"HTTP/1.1 200 OK\r\n"
        b"Content-Type: application/json\r\n"
        + f"Content-Length: {len(body)}\r\n".encode()
        + b"Connection: close\r\n\r\n"
        + body
    )
    conn.sendall(resp)

try:
    for _ in range(4):
        conn, _ = srv.accept()
        raw = conn.recv(4096).decode("utf-8", "ignore")
        first = raw.splitlines()[0] if raw else ""
        if "/api/daemon/ping" in first:
            respond(conn, ping_body)
        elif "/api/session" in first:
            respond(conn, ls_body)
        elif "/api/subscription" in first:
            respond(conn, sub_body)
        conn.close()
finally:
    srv.close()
"#,
    );

    let status_out = Command::new(BIN)
        .args(["status"])
        .current_dir(&dir.0)
        .env("VIBEST_HOME", &dir.0)
        .env("VIBEST_CLI_EXEC", &daemon_script)
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run status before start");
    assert!(status_out.status.success());
    assert!(
        !Path::new(&args_file).exists(),
        "status must not start daemon"
    );

    let ls_out = base_command(&dir.0, &daemon_script, &dir.0)
        .args(["ls"])
        .output()
        .expect("run ls autostart");
    assert!(ls_out.status.success(), "ls autostart failed: {ls_out:?}");
    assert_eq!(
        String::from_utf8_lossy(&ls_out.stdout),
        "{\"sessions\":[],\"machines\":[]}\n"
    );
    assert_eq!(
        fs::read_to_string(&args_file).expect("read args"),
        "daemon --foreground"
    );

    let usage_out = base_command(&dir.0, &daemon_script, &dir.0)
        .args(["harness", "usage"])
        .output()
        .expect("run usage on autostarted daemon");
    assert!(usage_out.status.success(), "usage failed: {usage_out:?}");
    assert_eq!(String::from_utf8_lossy(&usage_out.stdout), "[]\n");

    if let Ok(pid_text) = fs::read_to_string(&pid_file)
        && let Ok(pid) = pid_text.trim().parse::<i32>()
    {
        kill_pid(pid);
    }
}

#[test]
fn requested_timeout_does_not_retry_session_spawn() {
    let dir = TempDir::new("spawn-timeout-no-retry");
    let sock = dir.0.join("vibest.sock");
    let listener = UnixListener::bind(&sock).expect("bind unix socket");
    listener
        .set_nonblocking(false)
        .expect("configure blocking listener");

    let spawn_hits = Arc::new(AtomicUsize::new(0));
    let hits_for_server = Arc::clone(&spawn_hits);
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept spawn");
        let req = read_http_request(&mut stream);
        assert_eq!(req.method, "POST");
        assert_eq!(req.route, endpoints::SESSION_SPAWN.path);
        hits_for_server.fetch_add(1, Ordering::SeqCst);
        thread::sleep(Duration::from_millis(120));
        let _ = stream.write_all(
            b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
        );
        listener.set_nonblocking(true).expect("set nonblocking");
        if let Ok((mut extra, _)) = listener.accept() {
            let _ = read_http_request(&mut extra);
            hits_for_server.fetch_add(1, Ordering::SeqCst);
        }
    });

    let client = Client::unix(&sock)
        .expect("client")
        .with_timeout(Duration::from_millis(35));
    let ping = PingResult {
        protocol: Some(f64::from(PROTOCOL)),
        version: "0.0.2-dev".to_string(),
        machine_kind: None,
        runtimes: None,
        update: None,
        pid: None,
        instance: None,
        command: None,
        started_at: None,
        capabilities: Some(BTreeMap::from([(capabilities::REQUESTS.to_string(), true)])),
    };

    let result: Result<Value, DispatchOutcome> = block_on(with_requested_on_client_async(
        client,
        ping,
        |c, _, req_id| async move {
            c.post_json(
                endpoints::SESSION_SPAWN.path,
                &json!({ "prompt": "slow", "request": req_id }),
            )
            .await
            .map_err(RequestedFailure::Api)
        },
    ));

    server.join().expect("join server");
    assert!(matches!(result, Err(DispatchOutcome::Exit(code)) if code == ExitCode::FAILURE));
    assert_eq!(spawn_hits.load(Ordering::SeqCst), 1);
}

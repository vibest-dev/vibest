mod common;

use std::fs;

use common::{
    TempDir, base_command, forbid_cli_script, is_uuid_v4, ping_body, run_with_stdin,
    spawn_one_shot_server, spawn_scripted_server, stub_cli_script, stub_cli_stdin_script,
    write_executable,
};
use serde_json::Value;

#[test]
fn send_inline_and_machine_match_request_and_output_json() {
    let dir = TempDir::new("send-inline");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", ping_body(true))),
            Some(("200 OK", r#"{"id":"ses_full"}"#.to_string())),
        ],
    );
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "--", "-hello world"])
        .env("VIBEST_SESSION_ID", "ses_caller")
        .env("VIBEST_PROJECT_ID", "prj_1")
        .output()
        .expect("run vibest send");
    let reqs = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert!(out.stderr.is_empty());
    assert_eq!(reqs.len(), 2);
    assert_eq!(reqs[0].method, "GET");
    assert_eq!(reqs[0].route, "/api/daemon/ping");
    assert_eq!(reqs[1].method, "POST");
    assert_eq!(reqs[1].route, "/api/session/ses_1/send");
    assert_eq!(
        reqs[1].headers.get("content-type").map(String::as_str),
        Some("application/json")
    );
    assert_eq!(
        reqs[1].headers.get("vibest-caller").map(String::as_str),
        Some("session")
    );
    assert_eq!(
        reqs[1].headers.get("vibest-session-id").map(String::as_str),
        Some("ses_caller")
    );
    let parsed: Value = serde_json::from_str(&reqs[1].body).expect("parse send body");
    assert_eq!(
        parsed.get("message").and_then(Value::as_str),
        Some("-hello world")
    );
    assert!(
        parsed
            .get("request")
            .and_then(Value::as_str)
            .is_some_and(is_uuid_v4)
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"id\":\"ses_full\",\"queued\":true}\n"
    );

    let _ = fs::remove_file(&sock);
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", ping_body(false))),
            Some((
                "200 OK",
                r#"{"id":"ses_remote","machine":"mini"}"#.to_string(),
            )),
        ],
    );
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "--machine", "mini", "ses_r", "ping"])
        .output()
        .expect("run vibest send remote");
    let reqs = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(reqs[1].route, "/api/session/ses_r/send");
    assert_eq!(reqs[1].body, r#"{"machine":"mini","message":"ping"}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"id\":\"ses_remote\",\"machine\":\"mini\",\"queued\":true}\n"
    );
}

#[test]
fn send_recovers_on_drop_with_same_uuid_when_requests_supported_and_never_retries_otherwise() {
    let dir = TempDir::new("send-retry");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", ping_body(true))),
            None,
            Some(("200 OK", ping_body(true))),
            Some(("200 OK", r#"{"id":"ses_1"}"#.to_string())),
        ],
    );
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "hi"])
        .output()
        .expect("run send retry");
    let reqs = server.join().expect("join retry server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(reqs.len(), 4);
    assert_eq!(reqs[0].route, "/api/daemon/ping");
    assert_eq!(reqs[1].route, "/api/session/ses_1/send");
    assert_eq!(reqs[2].route, "/api/daemon/ping");
    assert_eq!(reqs[3].route, "/api/session/ses_1/send");
    let first: Value = serde_json::from_str(&reqs[1].body).expect("first body");
    let second: Value = serde_json::from_str(&reqs[3].body).expect("second body");
    let first_uuid = first
        .get("request")
        .and_then(Value::as_str)
        .expect("uuid 1");
    let second_uuid = second
        .get("request")
        .and_then(Value::as_str)
        .expect("uuid 2");
    assert!(is_uuid_v4(first_uuid));
    assert_eq!(first_uuid, second_uuid);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"id\":\"ses_1\",\"queued\":true}\n"
    );

    let _ = fs::remove_file(&sock);
    let server = spawn_scripted_server(&sock, vec![Some(("200 OK", ping_body(false))), None]);
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "hi"])
        .output()
        .expect("run send no retry");
    let reqs = server.join().expect("join no-retry server");

    assert_eq!(out.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(out.stdout.is_empty());
    assert!(String::from_utf8_lossy(&out.stderr).starts_with("ECONNRESET:"));
    assert_eq!(reqs.len(), 2);
    assert_eq!(reqs[1].body, r#"{"message":"hi"}"#);
}

#[test]
fn send_stdin_reads_message_rejects_empty_and_handles_large_and_early_exit_fallbacks() {
    let dir = TempDir::new("send-stdin");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", ping_body(false))),
            Some(("200 OK", r#"{"id":"ses_1"}"#.to_string())),
        ],
    );
    let out = run_with_stdin(
        base_command(&dir.0, &stub, &dir.0).args(["send", "ses_1", "-"]),
        b"line 1\nline 2\n",
    );
    let reqs = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(reqs[1].body, r#"{"message":"line 1\nline 2\n"}"#);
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
    let large_payload = vec![b'x'; 192 * 1024];
    let stdin_stub = dir.0.join("stub-stdin-cli");
    write_executable(&stdin_stub, stub_cli_stdin_script());
    let mismatch_ping =
        r#"{"protocol":999,"version":"9.0.0","capabilities":{"requests":true}}"#.to_string();
    let server = spawn_scripted_server(&sock, vec![Some(("200 OK", mismatch_ping.clone()))]);
    let fallback_out = run_with_stdin(
        base_command(&dir.0, &stdin_stub, &dir.0).args(["send", "ses_1", "-"]),
        &large_payload,
    );
    let _ = server.join().expect("join mismatch server");
    assert!(fallback_out.status.success(), "failed: {:?}", fallback_out);
    let prefix = b"ARGC:3\nARG:send\nARG:ses_1\nARG:-\nSTDIN:";
    assert!(fallback_out.stdout.starts_with(prefix));
    assert_eq!(
        &fallback_out.stdout[prefix.len()..],
        large_payload.as_slice()
    );

    let _ = fs::remove_file(&sock);
    let early_stub = dir.0.join("stub-early-exit");
    write_executable(&early_stub, "#!/bin/sh\nexit 42\n");
    let server = spawn_scripted_server(&sock, vec![Some(("200 OK", mismatch_ping))]);
    let early_out = run_with_stdin(
        base_command(&dir.0, &early_stub, &dir.0).args(["send", "ses_1", "-"]),
        &large_payload,
    );
    let _ = server.join().expect("join early mismatch server");
    assert_eq!(early_out.status.code(), Some(42));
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
fn mutating_errors_and_action_drops_never_retry_or_fallback_to_bun() {
    let cases: &[(&[&str], bool, &str, &str, &str)] = &[
        (
            &["send", "ses_1", "hi"],
            true,
            "404 Not Found",
            r#"{"_tag":"NoSuchSession","id":"ses_1","message":"no session ses_1"}"#,
            "NoSuchSession: no session ses_1\n",
        ),
        (
            &["send", "ses_1", "hi"],
            true,
            "503 Service Unavailable",
            r#"{"_tag":"DaemonStopping","method":"session.send"}"#,
            "DaemonStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest status)\n",
        ),
        (
            &["interrupt", "ses_1"],
            false,
            "409 Conflict",
            r#"{"_tag":"SessionBusy","id":"ses_1","message":"session busy"}"#,
            "SessionBusy: session busy\n",
        ),
        (
            &["stop", "ses_1"],
            false,
            "403 Forbidden",
            r#"{"_tag":"Forbidden","method":"session.stop","message":"not started by this session"}"#,
            "Forbidden: not started by this session\n",
        ),
        (
            &["archive", "ses_1"],
            false,
            "503 Service Unavailable",
            r#"{"_tag":"RuntimeUnreachable","session":"ses_1","message":"herdr offline"}"#,
            "RuntimeUnreachable: herdr offline\n",
        ),
        (
            &["archive", "ses_1"],
            false,
            "400 Bad Request",
            r#"{"_tag":"FutureTag","code":7}"#,
            "FutureTag\n",
        ),
        (
            &["send", "ses_1", "hi"],
            true,
            "500 Internal Server Error",
            "plain server crash",
            "HTTP 500: plain server crash\n",
        ),
        (
            &["stop", "ses_1"],
            false,
            "200 OK",
            "not-json",
            "InvalidResponse: malformed JSON response\n",
        ),
    ];

    for &(args, needs_ping, status_line, body, expected_stderr) in cases {
        let dir = TempDir::new("no-retry");
        let sock = dir.0.join("vibest.sock");
        let sentinel = dir.0.join("cli-invoked");
        let stub = dir.0.join("stub-cli");
        write_executable(&stub, &forbid_cli_script(&sentinel));

        let mut steps = Vec::new();
        if needs_ping {
            steps.push(Some(("200 OK", ping_body(true))));
        }
        steps.push(Some((status_line, body.to_string())));
        let server = spawn_scripted_server(&sock, steps);
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(args)
            .output()
            .expect("run mutating error");
        let _ = server.join().expect("join server");

        assert_eq!(out.status.code(), Some(1), "case {args:?} {status_line}");
        assert!(!sentinel.exists(), "must never fall back for {status_line}");
        assert!(out.stdout.is_empty());
        assert_eq!(String::from_utf8_lossy(&out.stderr), expected_stderr);
    }

    for args in [
        &["interrupt", "ses_1"][..],
        &["stop", "ses_1"][..],
        &["archive", "ses_1"][..],
    ] {
        let dir = TempDir::new("action-drop");
        let sock = dir.0.join("vibest.sock");
        let sentinel = dir.0.join("cli-invoked");
        let stub = dir.0.join("stub-cli");
        write_executable(&stub, &forbid_cli_script(&sentinel));

        let server = spawn_scripted_server(&sock, vec![None]);
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(args)
            .output()
            .expect("run dropped action");
        let reqs = server.join().expect("join drop server");

        assert_eq!(reqs.len(), 1);
        assert_eq!(out.status.code(), Some(1), "drop {args:?}");
        assert!(!sentinel.exists(), "must never fall back on drop {args:?}");
        assert!(out.stdout.is_empty());
        assert!(String::from_utf8_lossy(&out.stderr).starts_with("ECONNRESET:"));
    }
}

#[test]
fn unreachable_protocol_mismatch_and_invalid_flags_fallback_before_mutation() {
    let dir = TempDir::new("pre-mutation-fallback");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, stub_cli_script());

    let usage_cases: &[&[&str]] = &[
        &["send", "ses_1"],
        &["send", "ses_1", "--file", "a.txt", "hello"],
        &["stop", "--unknown", "ses_1"],
    ];

    for argv in usage_cases {
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(*argv)
            .output()
            .expect("run native usage error");
        assert_eq!(out.status.code(), Some(2), "{argv:?}: {:?}", out);
        assert!(String::from_utf8_lossy(&out.stdout).contains("USAGE\n  vibest"));
        assert!(String::from_utf8_lossy(&out.stderr).starts_with("\nERROR\n"));
    }

    let cases: &[&[&str]] = &[&["archive", "ses_1", "--log-level", "debug"]];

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

    for (args, steps) in [
        (
            &["stop", "ses_1"][..],
            vec![Some(("426 Upgrade Required", r#"{"message":"upgrade"}"#.to_string()))],
        ),
        (
            &["stop", "ses_1"][..],
            vec![Some((
                "409 Conflict",
                r#"{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"session.stop","callerProtocol":"20"}"#.to_string(),
            ))],
        ),
        (
            &["send", "ses_1", "hello"][..],
            vec![Some((
                "200 OK",
                r#"{"protocol":999,"version":"9.0.0","capabilities":{"requests":true}}"#.to_string(),
            ))],
        ),
    ] {
        let mismatch_dir = TempDir::new("protocol-mismatch");
        let sock = mismatch_dir.0.join("vibest.sock");
        let mismatch_stub = mismatch_dir.0.join("stub-cli");
        write_executable(&mismatch_stub, stub_cli_script());

        let server = spawn_scripted_server(&sock, steps);
        let out = base_command(&mismatch_dir.0, &mismatch_stub, &mismatch_dir.0)
            .args(args)
            .output()
            .expect("run mismatch fallback");
        let _ = server.join().expect("join server");

        assert!(out.status.success(), "{args:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = stdout.lines().collect();
        assert_eq!(lines[0], format!("ARGC:{}", args.len()));
    }
}

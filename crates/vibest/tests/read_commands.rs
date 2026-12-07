mod common;

use std::fs;

use common::{Harness, base_command, spawn_one_shot_server, write_executable};

#[test]
fn ls_default_and_all_flags_transform_titled_and_send_cli_headers() {
    for (args, expected_route) in [
        (&["ls"][..], "/api/session?stopped=false"),
        (&["ls", "-a"][..], "/api/session?stopped=true"),
        (&["ls", "--all"][..], "/api/session?stopped=true"),
    ] {
        let h = Harness::new("ls", false);

        let body = r#"{"sessions":[{"id":"ses_1","name":"Build feature","agent":"general","status":"working"}],"machines":[{"name":"mini","state":"connected"}]}"#;
        let server = spawn_one_shot_server(&h.sock, "200 OK", body);

        let out = h.cmd().args(args).output().expect("run vibest ls");
        let req = server.join().expect("join server");

        assert!(out.status.success(), "{args:?} failed: {:?}", out);
        assert!(!h.sentinel.exists(), "stub cli should not run for {args:?}");
        assert!(out.stderr.is_empty());
        assert_eq!(req.method, "GET");
        assert_eq!(req.route, expected_route);
        assert_eq!(
            req.headers.get("vibest-protocol").map(String::as_str),
            Some(vibest_sock::PROTOCOL.to_string().as_str())
        );
        assert_eq!(
            req.headers.get("vibest-caller").map(String::as_str),
            Some("cli")
        );
        let canonical_dir = fs::canonicalize(&h.dir.0).expect("canonical dir");
        assert_eq!(
            req.headers.get("vibest-repository").map(String::as_str),
            Some(canonical_dir.to_str().expect("utf8 dir"))
        );
        assert!(!req.headers.contains_key("vibest-session-id"));
        assert_eq!(
            String::from_utf8_lossy(&out.stdout),
            "{\"sessions\":[{\"title\":\"Build feature\",\"id\":\"ses_1\",\"agent\":\"general\",\"status\":\"working\"}],\"machines\":[{\"name\":\"mini\",\"state\":\"connected\"}]}\n"
        );
    }
}

#[test]
fn ls_from_agent_session_sends_full_session_headers() {
    let h = Harness::new("ls-agent", false);

    let server = spawn_one_shot_server(&h.sock, "200 OK", r#"{"sessions":[],"machines":[]}"#);

    let out = h
        .cmd()
        .arg("ls")
        .env("VIBEST_SESSION_ID", "ses_caller")
        .env("VIBEST_PROJECT_ID", "prj_caller")
        .env("VIBEST_HARNESS", "claude")
        .env("VIBEST_RUNTIME", "herdr")
        .env("VIBEST_PROCESS", "7")
        .output()
        .expect("run vibest ls as agent");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!h.sentinel.exists());
    assert_eq!(
        req.headers.get("vibest-caller").map(String::as_str),
        Some("session")
    );
    assert_eq!(
        req.headers.get("vibest-session-id").map(String::as_str),
        Some("ses_caller")
    );
    assert_eq!(
        req.headers.get("vibest-project-id").map(String::as_str),
        Some("prj_caller")
    );
    assert_eq!(
        req.headers.get("vibest-harness").map(String::as_str),
        Some("claude")
    );
    assert_eq!(
        req.headers.get("vibest-runtime").map(String::as_str),
        Some("herdr")
    );
    assert_eq!(
        req.headers.get("vibest-process").map(String::as_str),
        Some("7")
    );
    assert!(req.headers.contains_key("vibest-cwd"));
    assert!(req.headers.contains_key("vibest-repository"));
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"sessions\":[],\"machines\":[]}\n"
    );
}

#[test]
fn result_formats_titled_and_errors() {
    let h = Harness::new("result", false);

    let body = r#"{"id":"ses_abc","name":"Check tests","agent":"general","reply":null}"#;
    let server = spawn_one_shot_server(&h.sock, "200 OK", body);

    let out = h
        .cmd()
        .args(["result", "ses_abc"])
        .output()
        .expect("run vibest result");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_abc");
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"title\":\"Check tests\",\"id\":\"ses_abc\",\"agent\":\"general\",\"reply\":null}\n"
    );
    assert!(out.stderr.is_empty());

    let _ = fs::remove_file(&h.sock);
    let err_body = r#"{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}"#;
    let server = spawn_one_shot_server(&h.sock, "409 Conflict", err_body);
    let err_out = h
        .cmd()
        .args(["result", "ses_a"])
        .output()
        .expect("run vibest result ambiguous");
    let _ = server.join().expect("join server");

    assert_eq!(err_out.status.code(), Some(1));
    assert!(!h.sentinel.exists());
    assert!(err_out.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&err_out.stderr),
        "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id\n"
    );
}

#[test]
fn peek_handles_query_params_and_stderr_terminal_and_view_notices() {
    let h = Harness::new("peek", false);

    let body = r#"{"text":"line 1\nline 2","terminal":{"runtime":"herdr","target":{"workspace":"ws1","pane":"%9"}},"view":"open herdr"}"#;
    let server = spawn_one_shot_server(&h.sock, "200 OK", body);

    let out = h
        .cmd()
        .args(["peek", "ses_9", "-n", "40"])
        .output()
        .expect("run vibest peek");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_9/peek?lines=40");
    assert_eq!(String::from_utf8_lossy(&out.stdout), "line 1\nline 2\n");
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "terminal here: pane=%9 workspace=ws1\nnot shown here: open herdr\n"
    );

    let _ = fs::remove_file(&h.sock);
    let remote_body = r#"{"text":"remote ok","terminal":{"runtime":"hc","machine":"box","target":{"pane":"p1"}}}"#;
    let server = spawn_one_shot_server(&h.sock, "200 OK", remote_body);

    let remote_out = h
        .cmd()
        .args(["peek", "ses_9"])
        .output()
        .expect("run vibest peek remote");
    let req = server.join().expect("join server");

    assert!(remote_out.status.success());
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_9/peek");
    assert_eq!(String::from_utf8_lossy(&remote_out.stdout), "remote ok\n");
    assert!(remote_out.stderr.is_empty());
}

#[test]
fn project_ls_and_get_enforce_user_only_and_format_json_and_errors() {
    let h = Harness::new("project", false);

    let refused = h
        .cmd()
        .args(["project", "ls"])
        .env("VIBEST_SESSION_ID", "ses_blocked")
        .output()
        .expect("run vibest project ls as agent");
    assert_eq!(refused.status.code(), Some(1));
    assert!(!h.sentinel.exists());
    assert!(refused.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&refused.stderr),
        "Forbidden: an agent may not run vibest project ls; ask the user to. This shell carries agent session ses_blocked. If you are the user, run it as env -u VIBEST_SESSION_ID vibest project ls, or open a terminal that was not started from an agent.\n"
    );

    let list_body = r#"[{"id":"prj_1","directory":"/tmp/repo","archivedAt":null}]"#;
    let server = spawn_one_shot_server(&h.sock, "200 OK", list_body);
    let listed = h
        .cmd()
        .args(["project", "ls", "--all"])
        .output()
        .expect("run vibest project ls --all");
    let req = server.join().expect("join server");
    assert!(listed.status.success());
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/project/list?all=true");
    assert_eq!(
        String::from_utf8_lossy(&listed.stdout),
        format!("{list_body}\n")
    );
}

#[test]
fn unreachable_server_reports_server_unavailable_for_agent_and_failed_autostart_for_cli() {
    let h = Harness::new("unreachable", false);

    let agent_out = h
        .cmd()
        .args(["ls"])
        .env("VIBEST_SESSION_ID", "ses_caller")
        .output()
        .expect("run ls as agent with stopped server");
    assert_eq!(agent_out.status.code(), Some(1));
    assert!(
        !h.sentinel.exists(),
        "agent caller must not auto-start server"
    );
    assert!(agent_out.stdout.is_empty());
    assert!(
        String::from_utf8_lossy(&agent_out.stderr)
            .starts_with("ServerUnavailable: vibestd is unreachable on ")
    );

    let fail_stub = h.dir.0.join("failing-server");
    write_executable(
        &fail_stub,
        "#!/bin/sh\necho 'MigrationFailed: schema mismatch' >&2\nexit 1\n",
    );
    let cli_out = base_command(&h.dir.0, &fail_stub, &h.dir.0)
        .args(["ls"])
        .output()
        .expect("run ls with failing server autostart");
    assert_eq!(cli_out.status.code(), Some(1));
    assert!(cli_out.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&cli_out.stderr),
        "ServerUnavailable: MigrationFailed: schema mismatch\n"
    );
}

#[test]
fn protocol_mismatch_426_and_409_report_incompatible_server_natively() {
    for (status_line, body, expected_version) in [
        (
            "426 Upgrade Required",
            r#"{"message":"upgrade"}"#,
            "unknown",
        ),
        (
            "409 Conflict",
            r#"{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"session.list","callerProtocol":"20"}"#,
            "9.0.0",
        ),
    ] {
        let h = Harness::new("mismatch", true);

        let server = spawn_one_shot_server(&h.sock, status_line, body);
        let out = h.cmd().args(["ls", "-a"]).output().expect("run mismatch");
        let _ = server.join().expect("join server");

        assert_eq!(out.status.code(), Some(1), "{status_line}: {:?}", out);
        assert!(out.stdout.is_empty());
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.starts_with("IncompatibleServer: "),
            "{status_line} stderr={stderr}"
        );
        assert!(
            stderr.contains(expected_version),
            "{status_line} stderr={stderr}"
        );
        assert!(
            stderr.contains("vibest update"),
            "{status_line} stderr={stderr}"
        );
    }
}

#[test]
fn help_and_usage_errors_render_natively_without_touching_socket() {
    let h = Harness::new("flags", true);

    let help_cases: &[&[&str]] = &[
        &["ls", "--help"],
        &["ls", "-h"],
        &["result", "--help"],
        &["peek", "--help"],
        &["project", "ls", "-h"],
    ];

    for argv in help_cases {
        let out = h.cmd().args(*argv).output().expect("run native help");
        assert!(out.status.success(), "{argv:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(stdout.contains("Usage: vibest"), "{argv:?}: {stdout}");
        assert!(out.stderr.is_empty());
    }

    let usage_cases: &[&[&str]] = &[
        &["ls", "--bogus"],
        &["result", "-m", "mini", "ses_1"],
        &["result"],
        &["peek", "ses_1", "-n", "notanint"],
        &["peek", "ses_1", "-n", "9007199254740992"],
        &["project", "ls", "-a"],
    ];

    for argv in usage_cases {
        let out = h
            .cmd()
            .args(*argv)
            .output()
            .expect("run native usage error");
        assert_eq!(out.status.code(), Some(2), "{argv:?}: {:?}", out);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(stderr.starts_with("error: "), "{argv:?}: {stderr}");
        assert!(stderr.contains("Usage: vibest"), "{argv:?}: {stderr}");
    }
}

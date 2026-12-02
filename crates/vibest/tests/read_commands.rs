mod common;

use std::fs;

use common::Harness;

#[test]
fn ls_default_and_all_flags_transform_titled_and_send_cli_headers() {
    for (args, expected_route) in [
        (&["ls"][..], "/api/session?stopped=false"),
        (&["ls", "-a"][..], "/api/session?stopped=true"),
        (&["ls", "--all"][..], "/api/session?stopped=true"),
    ] {
        let h = Harness::new("read", "ls", false);
        let body = r#"{"sessions":[{"id":"ses_1","name":"Build feature","agent":"general","status":"working"}],"machines":[{"name":"mini","state":"connected"}]}"#;
        let (out, req) = h.mock(args, "200 OK", body);

        assert!(out.status.success(), "{args:?} failed: {out:?}");
        assert!(!h.sentinel.exists(), "stub cli should not run for {args:?}");
        assert!(out.stderr.is_empty());
        assert_eq!(req.method, "GET");
        assert_eq!(req.route, expected_route);
        assert!(req.body.is_empty());
        assert_eq!(
            req.headers.get("vibest-protocol").map(String::as_str),
            Some("20")
        );
        assert_eq!(
            req.headers.get("vibest-caller").map(String::as_str),
            Some("cli")
        );
        let canonical_dir = fs::canonicalize(&h.dir).expect("canonical dir");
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
    let h = Harness::new("read", "ls-agent", false);
    let server = h.spawn_server("200 OK", r#"{"sessions":[],"machines":[]}"#);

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

    assert!(out.status.success(), "failed: {out:?}");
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
fn result_supports_optional_machine_and_formats_titled_and_errors() {
    let h = Harness::new("read", "result", false);
    let body = r#"{"id":"ses_abc","name":"Check tests","agent":"general","reply":null}"#;
    let (out, req) = h.mock(&["result", "--machine", "mini", "ses_abc"], "200 OK", body);

    assert!(out.status.success(), "failed: {out:?}");
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_abc?machine=mini");
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"title\":\"Check tests\",\"id\":\"ses_abc\",\"agent\":\"general\",\"reply\":null}\n"
    );
    assert!(out.stderr.is_empty());

    let err_body = r#"{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}"#;
    let (err_out, _) = h.mock(&["result", "ses_a"], "409 Conflict", err_body);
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
    let h = Harness::new("read", "peek", false);
    let body = r#"{"text":"line 1\nline 2","terminal":{"runtime":"herdr","target":{"workspace":"ws1","pane":"%9"}},"view":"open herdr"}"#;
    let (out, req) = h.mock(
        &["peek", "ses_9", "-n", "40", "--machine=box"],
        "200 OK",
        body,
    );

    assert!(out.status.success(), "failed: {out:?}");
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_9/peek?machine=box&lines=40");
    assert_eq!(String::from_utf8_lossy(&out.stdout), "line 1\nline 2\n");
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "terminal here: pane=%9 workspace=ws1\nnot shown here: open herdr\n"
    );

    let remote_body = r#"{"text":"remote ok","terminal":{"runtime":"hc","machine":"box","target":{"pane":"p1"}}}"#;
    let (remote_out, req) = h.mock(&["peek", "ses_9"], "200 OK", remote_body);

    assert!(remote_out.status.success());
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_9/peek");
    assert_eq!(String::from_utf8_lossy(&remote_out.stdout), "remote ok\n");
    assert!(remote_out.stderr.is_empty());
}

#[test]
fn project_ls_and_get_enforce_user_only_and_format_json_and_errors() {
    let h = Harness::new("read", "project", false);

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
    let (listed, req) = h.mock(&["project", "ls", "--all"], "200 OK", list_body);
    assert!(listed.status.success());
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/project/list?all=true");
    assert_eq!(
        String::from_utf8_lossy(&listed.stdout),
        format!("{list_body}\n")
    );

    let info_body = r#"{"directory":"/p","preferences":"/p/preferences.md","notes":"/p/notes.md","memories":"/p/memories","artifacts":"/p/artifacts"}"#;
    let (got, req) = h.mock(&["project", "get"], "200 OK", info_body);
    assert!(got.status.success());
    assert!(!h.sentinel.exists());
    assert_eq!(req.route, "/api/project/info");
    assert_eq!(
        String::from_utf8_lossy(&got.stdout),
        format!("{info_body}\n")
    );

    let err_body = r#"{"_tag":"NotInRepository","path":"/tmp/plain"}"#;
    let (not_repo, _) = h.mock(&["project", "get"], "422 Unprocessable Entity", err_body);
    assert_eq!(not_repo.status.code(), Some(1));
    assert!(!h.sentinel.exists());
    assert!(not_repo.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&not_repo.stderr),
        "NotInRepository: /tmp/plain is not inside a git repository\n"
    );
}

#[test]
fn unreachable_daemon_falls_back_seamlessly_to_bun_cli() {
    let h = Harness::new("read", "unreachable", true);

    for argv in [
        &["ls"][..],
        &["ls", "-a"][..],
        &["result", "ses_1"][..],
        &["peek", "ses_1", "-n", "10"][..],
        &["project", "ls"][..],
        &["project", "get"][..],
    ] {
        h.assert_passthrough(argv);
    }
}

#[test]
fn protocol_mismatch_426_and_409_fall_back_seamlessly_to_bun_cli() {
    for (status_line, body) in [
        ("426 Upgrade Required", r#"{"message":"upgrade"}"#),
        (
            "409 Conflict",
            r#"{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"session.list","callerProtocol":"20"}"#,
        ),
    ] {
        let h = Harness::new("read", "mismatch", true);
        let (out, _) = h.mock(&["ls", "-a"], status_line, body);

        assert!(out.status.success(), "{status_line} failed: {out:?}");
        assert_eq!(
            String::from_utf8_lossy(&out.stdout),
            "ARGC:2\nARG:ls\nARG:-a\n"
        );
    }
}

#[test]
fn help_and_unknown_flags_fall_back_without_touching_socket() {
    let h = Harness::new("read", "flags", true);

    let cases: &[&[&str]] = &[
        &["ls", "--help"],
        &["ls", "-h"],
        &["ls", "--bogus"],
        &["ls", "--log-level", "debug"],
        &["result", "--help"],
        &["result", "-m", "mini", "ses_1"],
        &["result"],
        &["peek", "--help"],
        &["peek", "ses_1", "-n", "notanint"],
        &["peek", "ses_1", "-n", "9007199254740992"],
        &["project", "ls", "-h"],
        &["project", "ls", "-a"],
        &["project", "get", "--help"],
        &["project", "get", "prj_extra"],
    ];

    for argv in cases {
        h.assert_passthrough(argv);
    }
}

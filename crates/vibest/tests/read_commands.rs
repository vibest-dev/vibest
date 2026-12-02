mod common;

use std::fs;

use common::{
    TempDir, base_command, forbid_cli_script, spawn_one_shot_server, stub_cli_script,
    write_executable,
};

#[test]
fn ls_default_and_all_flags_transform_titled_and_send_cli_headers() {
    for (args, expected_route) in [
        (&["ls"][..], "/api/session?stopped=false"),
        (&["ls", "-a"][..], "/api/session?stopped=true"),
        (&["ls", "--all"][..], "/api/session?stopped=true"),
    ] {
        let dir = TempDir::new("ls");
        let sock = dir.0.join("vibest.sock");
        let sentinel = dir.0.join("cli-invoked");
        let stub = dir.0.join("stub-cli");
        write_executable(&stub, &forbid_cli_script(&sentinel));

        let body = r#"{"sessions":[{"id":"ses_1","name":"Build feature","agent":"general","status":"working"}],"machines":[{"name":"mini","state":"connected"}]}"#;
        let server = spawn_one_shot_server(&sock, "200 OK", body);

        let out = base_command(&dir.0, &stub, &dir.0)
            .args(args)
            .output()
            .expect("run vibest ls");
        let req = server.join().expect("join server");

        assert!(out.status.success(), "{args:?} failed: {:?}", out);
        assert!(!sentinel.exists(), "stub cli should not run for {args:?}");
        assert!(out.stderr.is_empty());
        assert_eq!(req.method, "GET");
        assert_eq!(req.route, expected_route);
        assert_eq!(
            req.headers.get("vibest-protocol").map(String::as_str),
            Some("20")
        );
        assert_eq!(
            req.headers.get("vibest-caller").map(String::as_str),
            Some("cli")
        );
        let canonical_dir = fs::canonicalize(&dir.0).expect("canonical dir");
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
    let dir = TempDir::new("ls-agent");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let server = spawn_one_shot_server(&sock, "200 OK", r#"{"sessions":[],"machines":[]}"#);

    let out = base_command(&dir.0, &stub, &dir.0)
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
    assert!(!sentinel.exists());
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
    let dir = TempDir::new("result");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let body = r#"{"id":"ses_abc","name":"Check tests","agent":"general","reply":null}"#;
    let server = spawn_one_shot_server(&sock, "200 OK", body);

    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["result", "--machine", "mini", "ses_abc"])
        .output()
        .expect("run vibest result");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_abc?machine=mini");
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"title\":\"Check tests\",\"id\":\"ses_abc\",\"agent\":\"general\",\"reply\":null}\n"
    );
    assert!(out.stderr.is_empty());

    let _ = fs::remove_file(&sock);
    let err_body = r#"{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}"#;
    let server = spawn_one_shot_server(&sock, "409 Conflict", err_body);
    let err_out = base_command(&dir.0, &stub, &dir.0)
        .args(["result", "ses_a"])
        .output()
        .expect("run vibest result ambiguous");
    let _ = server.join().expect("join server");

    assert_eq!(err_out.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(err_out.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&err_out.stderr),
        "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id\n"
    );
}

#[test]
fn peek_handles_query_params_and_stderr_terminal_and_view_notices() {
    let dir = TempDir::new("peek");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let body = r#"{"text":"line 1\nline 2","terminal":{"runtime":"herdr","target":{"workspace":"ws1","pane":"%9"}},"view":"open herdr"}"#;
    let server = spawn_one_shot_server(&sock, "200 OK", body);

    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["peek", "ses_9", "-n", "40", "--machine=box"])
        .output()
        .expect("run vibest peek");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_9/peek?machine=box&lines=40");
    assert_eq!(String::from_utf8_lossy(&out.stdout), "line 1\nline 2\n");
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "terminal here: pane=%9 workspace=ws1\nnot shown here: open herdr\n"
    );

    let _ = fs::remove_file(&sock);
    let remote_body = r#"{"text":"remote ok","terminal":{"runtime":"hc","machine":"box","target":{"pane":"p1"}}}"#;
    let server = spawn_one_shot_server(&sock, "200 OK", remote_body);

    let remote_out = base_command(&dir.0, &stub, &dir.0)
        .args(["peek", "ses_9"])
        .output()
        .expect("run vibest peek remote");
    let req = server.join().expect("join server");

    assert!(remote_out.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/session/ses_9/peek");
    assert_eq!(String::from_utf8_lossy(&remote_out.stdout), "remote ok\n");
    assert!(remote_out.stderr.is_empty());
}

#[test]
fn project_ls_and_get_enforce_user_only_and_format_json_and_errors() {
    let dir = TempDir::new("project");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let refused = base_command(&dir.0, &stub, &dir.0)
        .args(["project", "ls"])
        .env("VIBEST_SESSION_ID", "ses_blocked")
        .output()
        .expect("run vibest project ls as agent");
    assert_eq!(refused.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(refused.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&refused.stderr),
        "Forbidden: an agent may not run vibest project ls; ask the user to. This shell carries agent session ses_blocked. If you are the user, run it as env -u VIBEST_SESSION_ID vibest project ls, or open a terminal that was not started from an agent.\n"
    );

    let list_body = r#"[{"id":"prj_1","directory":"/tmp/repo","archivedAt":null}]"#;
    let server = spawn_one_shot_server(&sock, "200 OK", list_body);
    let listed = base_command(&dir.0, &stub, &dir.0)
        .args(["project", "ls", "--all"])
        .output()
        .expect("run vibest project ls --all");
    let req = server.join().expect("join server");
    assert!(listed.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/project/list?all=true");
    assert_eq!(
        String::from_utf8_lossy(&listed.stdout),
        format!("{list_body}\n")
    );

    let _ = fs::remove_file(&sock);
    let info_body = r#"{"directory":"/p","preferences":"/p/preferences.md","notes":"/p/notes.md","memories":"/p/memories","artifacts":"/p/artifacts"}"#;
    let server = spawn_one_shot_server(&sock, "200 OK", info_body);
    let got = base_command(&dir.0, &stub, &dir.0)
        .args(["project", "get"])
        .output()
        .expect("run vibest project get");
    let req = server.join().expect("join server");
    assert!(got.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/project/info");
    assert_eq!(
        String::from_utf8_lossy(&got.stdout),
        format!("{info_body}\n")
    );

    let _ = fs::remove_file(&sock);
    let err_body = r#"{"_tag":"NotInRepository","path":"/tmp/plain"}"#;
    let server = spawn_one_shot_server(&sock, "422 Unprocessable Entity", err_body);
    let not_repo = base_command(&dir.0, &stub, &dir.0)
        .args(["project", "get"])
        .output()
        .expect("run vibest project get outside repo");
    let _ = server.join().expect("join server");
    assert_eq!(not_repo.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(not_repo.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&not_repo.stderr),
        "NotInRepository: /tmp/plain is not inside a git repository\n"
    );
}

#[test]
fn unreachable_daemon_reports_daemon_unavailable_for_agent_and_failed_autostart_for_cli() {
    let dir = TempDir::new("unreachable");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let agent_out = base_command(&dir.0, &stub, &dir.0)
        .args(["ls"])
        .env("VIBEST_SESSION_ID", "ses_caller")
        .output()
        .expect("run ls as agent with stopped daemon");
    assert_eq!(agent_out.status.code(), Some(1));
    assert!(
        !sentinel.exists(),
        "agent caller must not auto-start daemon"
    );
    assert!(agent_out.stdout.is_empty());
    assert!(
        String::from_utf8_lossy(&agent_out.stderr)
            .starts_with("DaemonUnavailable: vibestd is unreachable on ")
    );

    let fail_stub = dir.0.join("failing-daemon");
    write_executable(
        &fail_stub,
        "#!/bin/sh\necho 'MigrationFailed: schema mismatch' >&2\nexit 1\n",
    );
    let cli_out = base_command(&dir.0, &fail_stub, &dir.0)
        .args(["ls"])
        .output()
        .expect("run ls with failing daemon autostart");
    assert_eq!(cli_out.status.code(), Some(1));
    assert!(cli_out.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&cli_out.stderr),
        "DaemonUnavailable: MigrationFailed: schema mismatch\n"
    );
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
        let dir = TempDir::new("mismatch");
        let sock = dir.0.join("vibest.sock");
        let stub = dir.0.join("stub-cli");
        write_executable(&stub, stub_cli_script());

        let server = spawn_one_shot_server(&sock, status_line, body);
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(["ls", "-a"])
            .output()
            .expect("run mismatch fallback");
        let _ = server.join().expect("join server");

        assert!(out.status.success(), "{status_line} failed: {:?}", out);
        assert_eq!(
            String::from_utf8_lossy(&out.stdout),
            "ARGC:2\nARG:ls\nARG:-a\n"
        );
    }
}

#[test]
fn help_renders_natively_and_unknown_flags_fall_back_without_touching_socket() {
    let dir = TempDir::new("flags");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, stub_cli_script());

    let help_cases: &[&[&str]] = &[
        &["ls", "--help"],
        &["ls", "-h"],
        &["result", "--help"],
        &["peek", "--help"],
        &["project", "ls", "-h"],
        &["project", "get", "--help"],
    ];

    for argv in help_cases {
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(*argv)
            .output()
            .expect("run native help");
        assert!(out.status.success(), "{argv:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(stdout.contains("USAGE\n  vibest"), "{argv:?}: {stdout}");
        assert!(out.stderr.is_empty());
    }

    let usage_cases: &[&[&str]] = &[
        &["ls", "--bogus"],
        &["result", "-m", "mini", "ses_1"],
        &["result"],
        &["peek", "ses_1", "-n", "notanint"],
        &["peek", "ses_1", "-n", "9007199254740992"],
        &["project", "ls", "-a"],
        &["project", "get", "prj_extra"],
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

    let fallback_cases: &[&[&str]] = &[&["ls", "--log-level", "debug"]];

    for argv in fallback_cases {
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(*argv)
            .output()
            .expect("run passthrough");
        assert!(out.status.success(), "{argv:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = stdout.lines().collect();
        assert_eq!(lines[0], format!("ARGC:{}", argv.len()));
        for (idx, expected) in argv.iter().enumerate() {
            assert_eq!(lines[1 + idx], format!("ARG:{expected}"));
        }
    }
}

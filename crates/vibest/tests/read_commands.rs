mod common;

use common::{
    TempDir, base_command, forbid_cli_script, ping_body, spawn_scripted_server, write_executable,
};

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
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", ping_body(false))),
            Some(("200 OK", list_body.to_string())),
        ],
    );
    let listed = base_command(&dir.0, &stub, &dir.0)
        .args(["project", "ls", "--all"])
        .output()
        .expect("run vibest project ls --all");
    let req = server.join().expect("join server").remove(1);
    assert!(listed.status.success());
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/project/list?all=true");
    assert_eq!(
        String::from_utf8_lossy(&listed.stdout),
        format!("{list_body}\n")
    );
}

#[test]
fn unreachable_server_reports_server_unavailable_for_agent_and_failed_autostart_for_cli() {
    let dir = TempDir::new("unreachable");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let agent_out = base_command(&dir.0, &stub, &dir.0)
        .args(["ls"])
        .env("VIBEST_SESSION_ID", "ses_caller")
        .output()
        .expect("run ls as agent with stopped server");
    assert_eq!(agent_out.status.code(), Some(1));
    assert!(
        !sentinel.exists(),
        "agent caller must not auto-start server"
    );
    assert!(agent_out.stdout.is_empty());
    assert!(
        String::from_utf8_lossy(&agent_out.stderr)
            .starts_with("ServerUnavailable: vibestd is unreachable on ")
    );

    let fail_stub = dir.0.join("failing-server");
    write_executable(
        &fail_stub,
        "#!/bin/sh\necho 'MigrationFailed: schema mismatch' >&2\nexit 1\n",
    );
    let cli_out = base_command(&dir.0, &fail_stub, &dir.0)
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

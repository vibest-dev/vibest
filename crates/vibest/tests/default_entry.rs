#[path = "common/onboard_fixture.rs"]
mod fixture;

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use tokio::process::Command;
use vibest::commands::default::{
    DefaultCommand, EntryContext, EntryOutcome, NO_RUNTIME_DETECTED, RunningAction,
    caller_env_from_os, resolve_running, run_default_with,
};
use vibest::commands::onboard::saved_setting_in;
use vibest_api::types::{
    DaemonPingResponseUpdate, PROTOCOL, PingResult, SessionAttachResponseRunning,
};

use self::fixture::{BIN, MockServer, MockUi, TempDir, env_in};

fn sample_ping(agents_cap: bool, latest_update: Option<&str>) -> PingResult {
    let mut caps = BTreeMap::new();
    caps.insert("agents".to_string(), agents_cap);
    PingResult {
        protocol: Some(f64::from(PROTOCOL)),
        version: vibest::VERSION.to_string(),
        machine_kind: None,
        runtimes: None,
        update: latest_update.map(|latest| DaemonPingResponseUpdate {
            checked: Some(1.0),
            latest: Some(latest.to_string()),
            checking: false,
        }),
        pid: Some(42.0),
        instance: Some("inst_1".to_string()),
        command: None,
        started_at: None,
        capabilities: Some(caps),
    }
}

fn test_env(dir: &Path) -> vibest::commands::onboard::OnboardEnv {
    env_in(dir, "http://127.0.0.1:1")
}

#[test]
fn caller_env_from_os_skips_non_utf8_entries_without_panicking() {
    let bad_key = OsString::from_vec(vec![b'B', 0xFF]);
    let bad_val = OsString::from_vec(vec![0xFE, b'V']);
    let env = caller_env_from_os([
        (OsString::from("TERM"), OsString::from("xterm")),
        (bad_key, OsString::from("ignored")),
        (OsString::from("BAD_VAL"), bad_val),
        (OsString::from("HOME"), OsString::from("/tmp/home")),
    ]);
    assert_eq!(
        env,
        BTreeMap::from([
            ("HOME".to_string(), "/tmp/home".to_string()),
            ("TERM".to_string(), "xterm".to_string()),
        ])
    );
}

#[test]
fn resolve_running_handles_move_new_cancel_eof_and_non_interactive() {
    let running = SessionAttachResponseRunning {
        session_id: "sess-1".to_string(),
        harness: "claude".to_string(),
        place: "herdr w1:p1".to_string(),
        runtime: "herdr".to_string(),
        target: BTreeMap::from([("id".to_string(), "w1:p1".to_string())]),
    };

    assert_eq!(
        resolve_running(None, &mut MockUi::new(false, "")).expect("none"),
        None
    );

    assert_eq!(
        resolve_running(Some(&running), &mut MockUi::new(true, "1\n")).expect("move"),
        Some(RunningAction::Move {
            session_id: "sess-1".to_string()
        })
    );
    assert_eq!(
        resolve_running(Some(&running), &mut MockUi::new(true, "2\n")).expect("new"),
        Some(RunningAction::New)
    );

    for (interactive, input) in [(true, "3\n"), (true, ""), (false, "1\n")] {
        let err = resolve_running(Some(&running), &mut MockUi::new(interactive, input))
            .expect_err("must refuse");
        assert!(err.contains("session sess-1 (claude) runs in herdr w1:p1"));
    }
}

#[tokio::test]
async fn default_attach_to_claim_flow_moves_session_chdirs_and_prints_notices() {
    let dir = TempDir::new("claim");
    let seen: Arc<Mutex<Vec<(String, Value)>>> = Arc::new(Mutex::new(Vec::new()));
    let seen_clone = Arc::clone(&seen);

    let server = MockServer::start(
        &dir.0,
        Arc::new(move |_, path, body| {
            let parsed: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
            seen_clone
                .lock()
                .expect("lock")
                .push((path.to_string(), parsed));
            match path {
                "/api/session/attach" => (
                    200,
                    json!({
                        "projectId": "prj_1",
                        "directory": "/repo/root",
                        "hasRoot": true,
                        "place": { "in": "terminal", "runtime": "herdr", "terminal": { "id": "p1" } },
                        "running": {
                            "sessionId": "ses_old",
                            "harness": "claude",
                            "place": "herdr w1:p2",
                            "runtime": "herdr",
                            "target": { "id": "p2" }
                        }
                    })
                    .to_string(),
                ),
                "/api/session/claim" => (
                    200,
                    json!({
                        "sessionId": "ses_old",
                        "harnessSessionId": "h1",
                        "projectId": "prj_1",
                        "runtime": "herdr",
                        "routing": "claude / opus",
                        "command": {
                            "file": "/usr/local/bin/claude",
                            "args": ["--resume", "h1"],
                            "env": { "VIBEST_SESSION_ID": "ses_old" }
                        }
                    })
                    .to_string(),
                ),
                _ => (404, "{}".to_string()),
            }
        }),
    )
    .await;

    let env_cfg = test_env(&dir.0);
    let ctx = EntryContext {
        here: Path::new("/repo/root/sub"),
        caller_env: BTreeMap::from([("TERM".to_string(), "xterm-256color".to_string())]),
        env_cfg: &env_cfg,
        suppress_update_notice: false,
        pid: 9999,
    };
    let ping = sample_ping(true, Some("99.0.0"));
    let mut ui = MockUi::new(true, "1\n");

    let outcome = run_default_with(
        &server.client(),
        &ping,
        &DefaultCommand::default(),
        &mut ui,
        &ctx,
    )
    .await
    .expect("claim flow succeeds");

    assert_eq!(
        outcome,
        EntryOutcome::Exec {
            file: "/usr/local/bin/claude".to_string(),
            args: vec!["--resume".to_string(), "h1".to_string()],
            env: BTreeMap::from([("VIBEST_SESSION_ID".to_string(), "ses_old".to_string())]),
            chdir: Some(PathBuf::from("/repo/root")),
        }
    );
    assert!(
        ui.stderr
            .iter()
            .any(|line| line.contains("vibest 99.0.0 is available"))
    );
    assert!(
        ui.stderr
            .iter()
            .any(|line| line == "session: claude / opus")
    );

    let calls = seen.lock().expect("lock");
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0].0, "/api/session/attach");
    assert_eq!(calls[1].0, "/api/session/claim");
    assert_eq!(calls[1].1["sessionId"], "ses_old");
    assert_eq!(calls[1].1["move"], true);
    assert_eq!(calls[1].1["fresh"], false);
    assert!(calls[1].1.get("agent").is_none());
    assert!(calls[1].1.get("agentNamed").is_none());
    assert_eq!(calls[1].1["pid"], 9999.0);
}

#[tokio::test]
async fn default_attach_to_launch_flow_handles_detach_and_hc_attach_command() {
    let dir = TempDir::new("launch");
    let env_cfg = test_env(&dir.0);
    fs::create_dir_all(&env_cfg.bin_dir).expect("mkdir bin");
    let hc_path = env_cfg.bin_dir.join("hc");
    fs::write(&hc_path, "#!/bin/sh\n").expect("write hc");
    fs::set_permissions(&hc_path, fs::Permissions::from_mode(0o755)).expect("chmod hc");

    let server = MockServer::start(
        &dir.0,
        Arc::new(|_, path, _| match path {
            "/api/session/attach" => (
                200,
                json!({
                    "projectId": "prj_1",
                    "directory": "/repo/root",
                    "hasRoot": false,
                    "place": { "in": "launch", "runtime": "hc" },
                    "running": null
                })
                .to_string(),
            ),
            "/api/session/launch" => (
                200,
                json!({
                    "sessionId": "ses_new",
                    "projectId": "prj_1",
                    "runtime": "hc",
                    "terminal": { "id": "t1" },
                    "place": "hc t1",
                    "attach": ["env", "HC_SOCKET=/s.sock", "hc", "attach", "t1"],
                    "routing": "claude"
                })
                .to_string(),
            ),
            _ => (404, "{}".to_string()),
        }),
    )
    .await;

    let ping = sample_ping(true, None);
    let ctx = EntryContext {
        here: Path::new("/repo/root"),
        caller_env: BTreeMap::new(),
        env_cfg: &env_cfg,
        suppress_update_notice: true,
        pid: 123,
    };

    let mut detach_ui = MockUi::new(false, "");
    let detach_cmd = DefaultCommand {
        detach: true,
        ..DefaultCommand::default()
    };
    let detach_outcome =
        run_default_with(&server.client(), &ping, &detach_cmd, &mut detach_ui, &ctx)
            .await
            .expect("detach succeeds");
    assert_eq!(detach_outcome, EntryOutcome::Done);
    assert!(
        detach_ui
            .stdout
            .iter()
            .any(|line| line == "session ses_new is starting in hc t1")
    );
    assert!(
        detach_ui
            .stderr
            .iter()
            .any(|line| line == "session: claude")
    );

    let mut attach_ui = MockUi::new(true, "");
    let attach_outcome = run_default_with(
        &server.client(),
        &ping,
        &DefaultCommand::default(),
        &mut attach_ui,
        &ctx,
    )
    .await
    .expect("launch+attach succeeds");
    assert_eq!(
        attach_outcome,
        EntryOutcome::Exec {
            file: "env".to_string(),
            args: vec![
                "HC_SOCKET=/s.sock".to_string(),
                hc_path.to_string_lossy().into_owned(),
                "attach".to_string(),
                "t1".to_string()
            ],
            env: BTreeMap::new(),
            chdir: None,
        }
    );
}

#[tokio::test]
async fn default_no_runtime_detected_falls_back_to_choose_runtime_and_harness() {
    let dir = TempDir::new("first-run");
    let launch_payloads: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let launch_clone = Arc::clone(&launch_payloads);

    let server = MockServer::start(
        &dir.0,
        Arc::new(move |method, path, body| match (method, path) {
            ("POST", "/api/session/attach") => {
                let parsed: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
                if parsed.get("runtime").and_then(Value::as_str).is_none() {
                    return (
                        500,
                        json!({ "_tag": "LaunchFailed", "message": NO_RUNTIME_DETECTED })
                            .to_string(),
                    );
                }
                (
                    200,
                    json!({
                        "projectId": "prj_1",
                        "directory": "/repo/root",
                        "hasRoot": false,
                        "place": { "in": "launch", "runtime": parsed["runtime"] },
                        "running": null
                    })
                    .to_string(),
                )
            }
            ("POST", "/api/runtime/doctor") => (
                200,
                json!([
                    { "kind": "hc", "status": "online", "name": "hc", "checks": [] },
                    { "kind": "rex", "status": "online", "name": "rex", "checks": [] }
                ])
                .to_string(),
            ),
            ("GET", "/api/harness") => (
                200,
                json!({ "data": [
                    { "id": "claude", "binary": "claude", "status": { "type": "available" }, "listing": { "type": "pending" } },
                    { "id": "pi", "binary": "pi", "status": { "type": "available" }, "listing": { "type": "pending" } }
                ] })
                .to_string(),
            ),
            ("POST", "/api/session/launch") => {
                let parsed: Value = serde_json::from_slice(body).expect("launch json");
                launch_clone.lock().expect("lock").push(parsed);
                (
                    200,
                    json!({
                        "sessionId": "ses_first",
                        "projectId": "prj_1",
                        "runtime": "rex",
                        "terminal": { "id": "r1" },
                        "place": "rex r1",
                        "attach": null
                    })
                    .to_string(),
                )
            }
            _ => (404, "{}".to_string()),
        }),
    )
    .await;

    let env_cfg = test_env(&dir.0);
    let ping = sample_ping(true, None);
    let ctx = EntryContext {
        here: Path::new("/repo/root"),
        caller_env: BTreeMap::new(),
        env_cfg: &env_cfg,
        suppress_update_notice: true,
        pid: 1,
    };

    let mut non_tty = MockUi::new(false, "");
    let err = run_default_with(
        &server.client(),
        &ping,
        &DefaultCommand::default(),
        &mut non_tty,
        &ctx,
    )
    .await
    .expect_err("non-tty no runtime fails");
    assert!(err.contains("or run vibest onboard"));

    let mut ui = MockUi::new(true, "2\ny\n2\ny\n");
    let outcome = run_default_with(
        &server.client(),
        &ping,
        &DefaultCommand::default(),
        &mut ui,
        &ctx,
    )
    .await
    .expect("first-run fallback succeeds");
    assert_eq!(outcome, EntryOutcome::Done);
    assert_eq!(
        saved_setting_in(&env_cfg.home, "defaultRuntime").as_deref(),
        Some("rex")
    );
    assert_eq!(
        saved_setting_in(&env_cfg.home, "defaultHarness").as_deref(),
        Some("pi")
    );
    let launches = launch_payloads.lock().expect("lock");
    assert_eq!(launches.len(), 1);
    assert_eq!(launches[0]["runtime"], "rex");
    assert_eq!(launches[0]["harness"], "pi");
}

#[tokio::test]
async fn default_refusals_and_binary_execution_without_cli_fallback() {
    let dir = TempDir::new("refusals");
    let server = MockServer::start(
        &dir.0,
        Arc::new(|method, path, _| match (method, path) {
            ("GET", "/api/daemon/ping") => (
                200,
                json!({ "protocol": PROTOCOL, "version": vibest::VERSION, "capabilities": { "agents": true } })
                    .to_string(),
            ),
            ("POST", "/api/session/attach") => (
                200,
                json!({
                    "projectId": "prj_1",
                    "directory": "/repo/root",
                    "hasRoot": false,
                    "place": { "in": "terminal", "runtime": "herdr", "terminal": { "id": "p1" } },
                    "running": null
                })
                .to_string(),
            ),
            _ => (404, "{}".to_string()),
        }),
    )
    .await;

    let env_cfg = test_env(&dir.0);
    let ctx = EntryContext {
        here: Path::new("/repo/root"),
        caller_env: BTreeMap::new(),
        env_cfg: &env_cfg,
        suppress_update_notice: true,
        pid: 1,
    };

    let no_agent_ping = sample_ping(false, None);
    let agent_err = run_default_with(
        &server.client(),
        &no_agent_ping,
        &DefaultCommand {
            agent: Some("reviewer".to_string()),
            ..DefaultCommand::default()
        },
        &mut MockUi::new(true, ""),
        &ctx,
    )
    .await
    .expect_err("missing agents capability fails");
    assert!(agent_err.contains("this vibestd does not take --agent; run vibest update"));

    let ok_ping = sample_ping(true, None);
    let session_err = run_default_with(
        &server.client(),
        &ok_ping,
        &DefaultCommand {
            session: Some("work".to_string()),
            ..DefaultCommand::default()
        },
        &mut MockUi::new(true, ""),
        &ctx,
    )
    .await
    .expect_err("--session inside terminal fails");
    assert!(session_err.contains("--session work names a runtime's session"));

    let tty_err = run_default_with(
        &server.client(),
        &ok_ping,
        &DefaultCommand::default(),
        &mut MockUi::new(false, ""),
        &ctx,
    )
    .await
    .expect_err("non-tty terminal takeover fails");
    assert!(tty_err.contains("taking over this herdr terminal requires an interactive TTY"));

    let missing_cli = dir.0.join("must-not-exec");
    let agent_out = Command::new(BIN)
        .env("VIBEST_HOME", &dir.0)
        .env("VIBEST_SESSION_ID", "ses_agent")
        .env("VIBEST_SERVER_EXEC", &missing_cli)
        .output()
        .await
        .expect("run vibest as agent");
    assert_eq!(agent_out.status.code(), Some(1));
    assert!(agent_out.stdout.is_empty());
    assert!(
        String::from_utf8_lossy(&agent_out.stderr)
            .contains("Forbidden: an agent may not run vibest;")
    );

    let bin_non_tty = Command::new(BIN)
        .env("VIBEST_HOME", &dir.0)
        .env_remove("VIBEST_SESSION_ID")
        .env("VIBEST_NO_UPDATE_CHECK", "1")
        .env("VIBEST_SERVER_EXEC", &missing_cli)
        .output()
        .await
        .expect("run bare vibest non-interactive");
    let stderr = String::from_utf8_lossy(&bin_non_tty.stderr);
    assert_eq!(bin_non_tty.status.code(), Some(1), "stderr={stderr}");
    assert!(
        stderr.contains("taking over this herdr terminal requires an interactive TTY"),
        "stderr={stderr}"
    );
}

mod common;

use std::fs;

use common::{
    TempDir, base_command, forbid_cli_script, spawn_one_shot_server, spawn_scripted_server,
    write_executable,
};
use serde_json::Value;

#[test]
fn skill_ls_and_get_execute_natively_without_execing_cli_or_daemon() {
    let dir = TempDir::new("skill-native");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-was-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let ls_out = base_command(&home, &stub, &workdir)
        .args(["skill", "ls"])
        .output()
        .expect("run vibest skill ls");
    assert!(ls_out.status.success(), "skill ls failed: {:?}", ls_out);
    assert!(ls_out.stderr.is_empty());
    assert!(!sentinel.exists());
    let listed: Vec<Value> = serde_json::from_slice(&ls_out.stdout).expect("parse skill ls json");
    let names: Vec<&str> = listed
        .iter()
        .map(|item| item["name"].as_str().expect("skill name"))
        .collect();
    assert_eq!(names, vec!["core", "delegate", "mcp", "pipeline"]);

    let core_out = base_command(&home, &stub, &workdir)
        .args(["skill", "get", "core"])
        .output()
        .expect("run vibest skill get core");
    assert!(
        core_out.status.success(),
        "skill get core failed: {:?}",
        core_out
    );
    assert!(core_out.stderr.is_empty());
    let core_stdout = String::from_utf8_lossy(&core_out.stdout);
    assert!(core_stdout.starts_with("---\nname: core\n"));
    assert!(core_stdout.ends_with('\n'));
    assert!(!core_stdout.ends_with("\n\n"));

    for bad in ["nonexistent", "../core", ""] {
        let out = base_command(&home, &stub, &workdir)
            .args(["skill", "get", bad])
            .output()
            .expect("run vibest skill get bad");
        assert_eq!(out.status.code(), Some(1), "expected exit 1 for {bad:?}");
        assert!(out.stdout.is_empty());
        let quoted = serde_json::to_string(bad).expect("quote");
        assert_eq!(
            String::from_utf8_lossy(&out.stderr),
            format!(
                "UnknownSkill: no built-in skill {quoted}; the skills are core, delegate, mcp, pipeline\n"
            )
        );
    }
    assert!(!sentinel.exists());
    assert!(!home.join("vibestd.pid").exists());
}

#[test]
fn status_reports_not_running_natively_without_starting_daemon() {
    let dir = TempDir::new("status-stopped");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-was-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let out = base_command(&home, &stub, &workdir)
        .arg("status")
        .env_remove("VIBEST_NO_UPDATE_CHECK")
        .output()
        .expect("run vibest status");
    assert!(out.status.success(), "status failed: {:?}", out);
    assert!(out.stderr.is_empty());
    assert!(!sentinel.exists());

    let parsed: Value = serde_json::from_slice(&out.stdout).expect("parse status json");
    assert_eq!(parsed["client"]["version"], vibest::VERSION);
    assert_eq!(parsed["daemon"]["status"], "not running");
    assert_eq!(
        parsed["daemon"]["socket"],
        home.join("vibest.sock").to_string_lossy().as_ref()
    );
    assert!(parsed["runtimes"].is_null());
}

#[test]
fn status_reports_running_daemon_load_recorded_pid_and_update_notice() {
    let dir = TempDir::new("status-running");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-was-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let sock = home.join("vibest.sock");
    let pid_file = home.join("vibestd.pid");
    fs::write(
        &pid_file,
        format!(
            r#"{{"pid":4242,"version":"{}","socket":"{}","startedAt":1700000000000}}"#,
            vibest::VERSION,
            sock.display()
        ),
    )
    .expect("write vibestd.pid");

    let ping_body = format!(
        r#"{{"protocol":{},"version":"{}","machineKind":"mac-mini","runtimes":[{{"kind":"hc","status":"online"}}],"update":{{"checked":1,"latest":"99.0.0","checking":false}},"pid":4242,"instance":"ins_1","command":["/bin/vibest"],"startedAt":1700000000000,"capabilities":{{"load":true}}}}"#,
        vibest_sock::PROTOCOL,
        vibest::VERSION
    );
    let load_body = r#"{"sampledAt":1700000001000,"cpu":{"count":8,"utilization":0.15},"memory":{"total":16000,"available":8000},"executions":{"working":0}}"#.to_string();

    let server = spawn_scripted_server(
        &sock,
        vec![Some(("200 OK", ping_body)), Some(("200 OK", load_body))],
    );

    let out = base_command(&home, &stub, &workdir)
        .arg("status")
        .env_remove("VIBEST_NO_UPDATE_CHECK")
        .output()
        .expect("run vibest status");
    let requests = server.join().expect("join server");

    assert!(out.status.success(), "status failed: {:?}", out);
    assert!(!sentinel.exists());
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[0].route, "/api/daemon/ping");
    assert_eq!(requests[1].route, "/api/machine/load");
    assert_eq!(
        requests[1].headers.get("vibest-caller").map(String::as_str),
        Some("cli")
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        format!(
            "vibest 99.0.0 is available (current: {}); update with: vibest update\n",
            vibest::VERSION
        )
    );

    let parsed: Value = serde_json::from_slice(&out.stdout).expect("parse status json");
    assert_eq!(parsed["daemon"]["status"], "running");
    assert_eq!(parsed["daemon"]["pid"], 4242);
    assert_eq!(parsed["daemon"]["recordedPid"], 4242);
    assert_eq!(parsed["daemon"]["sameVersion"], true);
    assert_eq!(parsed["daemon"]["load"]["cpu"]["count"], 8);
    assert_eq!(parsed["runtimes"][0]["kind"], "hc");
}

#[test]
fn status_omits_load_when_capability_absent_and_suppresses_notice_in_session() {
    let dir = TempDir::new("status-no-load");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-was-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let sock = home.join("vibest.sock");
    let server = spawn_one_shot_server(
        &sock,
        "200 OK",
        r#"{"protocol":20,"version":"0.0.0","update":{"checked":1,"latest":"99.0.0","checking":false},"capabilities":{"load":false}}"#,
    );

    let out = base_command(&home, &stub, &workdir)
        .arg("status")
        .env("VIBEST_SESSION_ID", "ses_test")
        .env_remove("VIBEST_NO_UPDATE_CHECK")
        .output()
        .expect("run vibest status");
    let captured = server.join().expect("join server");

    assert!(out.status.success(), "status failed: {:?}", out);
    assert_eq!(captured.route, "/api/daemon/ping");
    assert!(out.stderr.is_empty());
    assert!(!sentinel.exists());

    let parsed: Value = serde_json::from_slice(&out.stdout).expect("parse status json");
    assert_eq!(parsed["daemon"]["status"], "running");
    assert_eq!(parsed["daemon"]["sameVersion"], false);
    assert!(parsed["daemon"]["recordedPid"].is_null());
    assert!(parsed["daemon"].get("load").is_none());
}

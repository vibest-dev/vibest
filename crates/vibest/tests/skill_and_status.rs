mod common;

use std::fs;
use std::path::PathBuf;
use std::process::Command;

use common::{
    TempDir, base_command, forbid_cli_script, spawn_one_shot_server, spawn_scripted_server,
    write_executable,
};
use serde_json::Value;

struct TestEnv {
    _dir: TempDir,
    home: PathBuf,
    workdir: PathBuf,
    sentinel: PathBuf,
    stub: PathBuf,
}

impl TestEnv {
    fn setup(label: &str) -> Self {
        let dir = TempDir::new(label);
        let home = dir.0.join("home");
        let workdir = dir.0.join("workdir");
        let sentinel = dir.0.join("cli-was-invoked");
        let stub = dir.0.join("stub-cli");
        fs::create_dir_all(&home).expect("mkdir home");
        fs::create_dir_all(&workdir).expect("mkdir workdir");
        write_executable(&stub, &forbid_cli_script(&sentinel));
        Self {
            _dir: dir,
            home,
            workdir,
            sentinel,
            stub,
        }
    }

    fn cmd(&self) -> Command {
        base_command(&self.home, &self.stub, &self.workdir)
    }

    fn sock(&self) -> PathBuf {
        self.home.join("vibest.sock")
    }
}

#[test]
fn skill_ls_and_get_execute_natively_without_execing_cli_or_daemon() {
    let env = TestEnv::setup("skill-native");

    let ls_out = env
        .cmd()
        .args(["skill", "ls"])
        .output()
        .expect("run vibest skill ls");
    assert!(ls_out.status.success(), "skill ls failed: {:?}", ls_out);
    assert!(ls_out.stderr.is_empty());
    assert!(!env.sentinel.exists());
    let listed: Vec<Value> = serde_json::from_slice(&ls_out.stdout).expect("parse skill ls json");
    let names: Vec<&str> = listed
        .iter()
        .map(|item| item["name"].as_str().expect("skill name"))
        .collect();
    assert_eq!(names, vec!["core", "delegate", "mcp", "pipeline"]);

    let core_out = env
        .cmd()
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
        let out = env
            .cmd()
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
    assert!(!env.sentinel.exists());
    assert!(!env.home.join("vibestd.pid").exists());
}

#[test]
fn skill_path_materializes_and_reuses_asset_cache_natively_without_daemon() {
    let env = TestEnv::setup("skill-path-fresh");

    let root_out = env
        .cmd()
        .args(["skill", "path"])
        .output()
        .expect("run vibest skill path");
    assert!(
        root_out.status.success(),
        "skill path failed: {:?}",
        root_out
    );
    assert!(root_out.stderr.is_empty());
    assert!(!env.sentinel.exists());
    assert!(!env.home.join("vibestd.pid").exists());

    let root_path = PathBuf::from(String::from_utf8_lossy(&root_out.stdout).trim_end());
    assert!(
        root_path.is_dir(),
        "expected dir at {}",
        root_path.display()
    );

    for name in ["core", "delegate", "mcp", "pipeline"] {
        let skill_out = env
            .cmd()
            .args(["skill", "path", name])
            .output()
            .expect("run vibest skill path <name>");
        assert!(
            skill_out.status.success(),
            "skill path {name} failed: {:?}",
            skill_out
        );
        assert!(skill_out.stderr.is_empty());
        let skill_dir = PathBuf::from(String::from_utf8_lossy(&skill_out.stdout).trim_end());
        assert_eq!(skill_dir, root_path.join(name));

        let get_out = env
            .cmd()
            .args(["skill", "get", name])
            .output()
            .expect("run vibest skill get <name>");
        assert!(get_out.status.success());
        let disk = fs::read_to_string(skill_dir.join("SKILL.md")).expect("read SKILL.md");
        assert_eq!(
            disk.trim_end(),
            String::from_utf8_lossy(&get_out.stdout).trim_end()
        );
    }

    for bad in ["nonexistent", "../core", ""] {
        let out = env
            .cmd()
            .args(["skill", "path", bad])
            .output()
            .expect("run vibest skill path bad");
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
    assert!(!env.sentinel.exists());

    let cached_env = TestEnv::setup("skill-path-cached");
    let asset_dir = cached_env
        .home
        .join("cache")
        .join("assets")
        .join(format!("{}-0123456789abcdef", vibest::VERSION));
    let asset_skills = asset_dir.join("skills");
    for name in ["core", "delegate", "mcp", "pipeline"] {
        let src = root_path.join(name).join("SKILL.md");
        let dst = asset_skills.join(name).join("SKILL.md");
        fs::create_dir_all(dst.parent().expect("parent")).expect("mkdir skill");
        fs::copy(src, dst).expect("copy SKILL.md");
    }
    fs::write(
        asset_dir.join(".ready"),
        format!("{}-0123456789abcdef\n", vibest::VERSION),
    )
    .expect("write .ready");

    let cached_root = cached_env
        .cmd()
        .args(["skill", "path"])
        .output()
        .expect("run cached skill path");
    assert!(cached_root.status.success(), "{:?}", cached_root);
    assert!(cached_root.stderr.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&cached_root.stdout).trim_end(),
        asset_skills.to_string_lossy()
    );
    assert!(!cached_env.home.join("cache").join("skills").exists());
    assert!(!cached_env.sentinel.exists());
}

#[test]
fn completion_renders_supported_shells_and_rejects_invalid_natively() {
    let env = TestEnv::setup("completion-native");

    for shell in ["bash", "zsh", "fish"] {
        let sub_out = env
            .cmd()
            .args(["completion", shell])
            .output()
            .expect("run vibest completion");
        let flag_out = env
            .cmd()
            .args(["--completions", shell])
            .output()
            .expect("run vibest --completions");
        assert!(
            sub_out.status.success(),
            "completion {shell}: {:?}",
            sub_out
        );
        assert!(flag_out.status.success());
        assert!(sub_out.stderr.is_empty());
        assert_eq!(sub_out.stdout, flag_out.stdout);
    }

    for invalid in [
        &["completion"][..],
        &["completion", "tcsh"],
        &["completion", "powershell"],
    ] {
        let out = env
            .cmd()
            .args(invalid)
            .output()
            .expect("run invalid completion");
        assert_eq!(out.status.code(), Some(2), "{invalid:?}: {:?}", out);
        assert!(String::from_utf8_lossy(&out.stderr).contains("ERROR"));
    }
    assert!(!env.sentinel.exists());
}

#[test]
fn status_reports_not_running_natively_without_starting_daemon() {
    let env = TestEnv::setup("status-stopped");

    let out = env
        .cmd()
        .arg("status")
        .env_remove("VIBEST_NO_UPDATE_CHECK")
        .output()
        .expect("run vibest status");
    assert!(out.status.success(), "status failed: {:?}", out);
    assert!(out.stderr.is_empty());
    assert!(!env.sentinel.exists());

    let parsed: Value = serde_json::from_slice(&out.stdout).expect("parse status json");
    assert_eq!(parsed["client"]["version"], vibest::VERSION);
    assert_eq!(parsed["daemon"]["status"], "not running");
    assert_eq!(
        parsed["daemon"]["socket"],
        env.sock().to_string_lossy().as_ref()
    );
    assert!(parsed["runtimes"].is_null());
}

#[test]
fn status_reports_running_daemon_load_recorded_pid_and_update_notice() {
    let env = TestEnv::setup("status-running");
    let sock = env.sock();
    fs::write(
        env.home.join("vibestd.pid"),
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

    let out = env
        .cmd()
        .arg("status")
        .env_remove("VIBEST_NO_UPDATE_CHECK")
        .output()
        .expect("run vibest status");
    let requests = server.join().expect("join server");

    assert!(out.status.success(), "status failed: {:?}", out);
    assert!(!env.sentinel.exists());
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
    let env = TestEnv::setup("status-no-load");
    let server = spawn_one_shot_server(
        &env.sock(),
        "200 OK",
        r#"{"protocol":20,"version":"0.0.0","update":{"checked":1,"latest":"99.0.0","checking":false},"capabilities":{"load":false}}"#,
    );

    let out = env
        .cmd()
        .arg("status")
        .env("VIBEST_SESSION_ID", "ses_test")
        .env_remove("VIBEST_NO_UPDATE_CHECK")
        .output()
        .expect("run vibest status");
    let captured = server.join().expect("join server");

    assert!(out.status.success(), "status failed: {:?}", out);
    assert_eq!(captured.route, "/api/daemon/ping");
    assert!(out.stderr.is_empty());
    assert!(!env.sentinel.exists());

    let parsed: Value = serde_json::from_slice(&out.stdout).expect("parse status json");
    assert_eq!(parsed["daemon"]["status"], "running");
    assert_eq!(parsed["daemon"]["sameVersion"], false);
    assert!(parsed["daemon"]["recordedPid"].is_null());
    assert!(parsed["daemon"].get("load").is_none());
}

#[test]
fn status_empty_suppression_env_vars_do_not_suppress_update_notice() {
    let env = TestEnv::setup("status-empty-env");
    let server = spawn_one_shot_server(
        &env.sock(),
        "200 OK",
        r#"{"protocol":20,"version":"0.0.0","update":{"checked":1,"latest":"99.0.0","checking":false},"capabilities":{"load":false}}"#,
    );

    let out = env
        .cmd()
        .arg("status")
        .env("VIBEST_SESSION_ID", "")
        .env("VIBEST_NO_UPDATE_CHECK", "")
        .output()
        .expect("run vibest status with empty env vars");
    let captured = server.join().expect("join server");

    assert!(out.status.success(), "status failed: {:?}", out);
    assert_eq!(captured.route, "/api/daemon/ping");
    assert!(!env.sentinel.exists());
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        format!(
            "vibest 99.0.0 is available (current: {}); update with: vibest update\n",
            vibest::VERSION
        )
    );
}

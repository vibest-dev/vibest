#[path = "common/onboard_fixture.rs"]
mod fixture;

use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, UnixListener};
use tokio::process::Command;
use tokio::task::JoinHandle;
use vibest::commands::harness_setup::{setup_harnesses, update_harnesses};
use vibest::commands::onboard::{
    ChooseRuntimeOptions, attach_command, choose_runtime, connect_daemon_at, run_onboard_with,
    save_setting_in, saved_setting_in, strip_jsonc,
};
use vibest_api::{CallerHeaders, Client};
use vibest_api_types::{HarnessListResponse, PROTOCOL, endpoints};

use self::fixture::{BIN, MockDaemon, MockUi, TempDir, env_in};

async fn start_installer_server(script: String) -> (String, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind tcp installer");
    let addr = listener.local_addr().expect("local addr");
    let task = tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            let script = script.clone();
            tokio::spawn(async move {
                let mut buf = [0u8; 2048];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let first = req.lines().next().unwrap_or("");
                let (status, body) = if first.starts_with("GET /core/install.sh ") {
                    ("200 OK", script.as_str())
                } else {
                    ("404 Not Found", "not found")
                };
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.shutdown().await;
            });
        }
    });
    (format!("http://127.0.0.1:{}", addr.port()), task)
}

#[test]
fn jsonc_reads_comments_and_trailing_commas_and_save_refuses_non_plain_json() {
    let dir = TempDir::new("jsonc");
    let home = dir.0.join(".vibest");
    fs::create_dir_all(&home).expect("mkdir");
    let config = home.join("vibest.json");
    let jsonc = "// mine\n{ \"url\": \"https://a//b/*c*/\", \"defaultRuntime\": \"rex\", /* agent */ \"defaultHarness\": \"pi\", }\n";
    fs::write(&config, jsonc).expect("write jsonc");

    let stripped = strip_jsonc(jsonc).expect("strip jsonc");
    let parsed: Value = serde_json::from_str(&stripped).expect("parse stripped");
    assert_eq!(parsed["url"], "https://a//b/*c*/");
    assert_eq!(
        saved_setting_in(&home, "defaultRuntime").as_deref(),
        Some("rex")
    );
    assert_eq!(
        saved_setting_in(&home, "defaultHarness").as_deref(),
        Some("pi")
    );

    let mut ui = MockUi::new(true, "");
    save_setting_in(&home, "defaultRuntime", "hc", &mut ui).expect("save refuses cleanly");
    assert_eq!(fs::read_to_string(&config).expect("read unchanged"), jsonc);
    assert!(
        ui.stderr
            .iter()
            .any(|line| line.contains("is not plain JSON, so it was left as it is"))
    );

    let plain_home = dir.0.join("plain");
    fs::create_dir_all(&plain_home).expect("mkdir plain");
    fs::write(
        plain_home.join("vibest.json"),
        r#"{"plugins":["-vibest.idle-stop"],"cloneDirectory":"~/src"}"#,
    )
    .expect("write plain");
    save_setting_in(&plain_home, "defaultRuntime", "rex", &mut ui).expect("save plain");
    let saved: Value =
        serde_json::from_str(&fs::read_to_string(plain_home.join("vibest.json")).expect("read"))
            .expect("parse saved");
    assert_eq!(
        saved,
        json!({
            "plugins": ["-vibest.idle-stop"],
            "cloneDirectory": "~/src",
            "defaultRuntime": "rex"
        })
    );
}

#[test]
fn attach_command_resolves_hc_after_env_assignments() {
    let hc = PathBuf::from("/custom/bin/hc");
    assert_eq!(
        attach_command(
            &[
                "env".to_string(),
                "HC_SOCKET=/s.sock".to_string(),
                "hc".to_string(),
                "attach".to_string(),
                "t1".to_string()
            ],
            Some(&hc)
        ),
        vec!["env", "HC_SOCKET=/s.sock", "/custom/bin/hc", "attach", "t1"]
    );
    assert_eq!(
        attach_command(
            &["rex".to_string(), "attach".to_string(), "t1".to_string()],
            Some(&hc)
        ),
        vec!["rex", "attach", "t1"]
    );
}

#[tokio::test]
async fn choose_runtime_installs_hc_from_releases_url_starts_it_and_saves_default() {
    let dir = TempDir::new("install-hc");
    let env_cfg = env_in(&dir.0, "");
    let started_flag = env_cfg.bin_dir.join("started");

    let script = r#"#!/bin/sh
set -eu
[ "$HC_VERSION" = 0.1.22 ] || { echo "wrong HC_VERSION $HC_VERSION" >&2; exit 3; }
mkdir -p "$HC_INSTALL_DIR"
cat > "$HC_INSTALL_DIR/herdr-core" <<'EOF'
#!/bin/sh
[ "$1 $2" = "server start" ] && : > "$(dirname "$0")/started"
EOF
chmod 755 "$HC_INSTALL_DIR/herdr-core"
ln -s herdr-core "$HC_INSTALL_DIR/hc"
"#
    .to_string();

    let (releases_url, installer_task) = start_installer_server(script).await;
    let env_cfg = env_in(&dir.0, &releases_url);

    let started_for_daemon = started_flag.clone();
    let daemon = MockDaemon::start(
        &dir.0,
        Arc::new(move |_, path, _| {
            if path == "/api/runtime/doctor" {
                let status = if started_for_daemon.exists() {
                    "online"
                } else {
                    "offline"
                };
                return (
                    200,
                    json!([{ "kind": "hc", "status": status, "name": "hc", "checks": [] }])
                        .to_string(),
                );
            }
            (404, "{}".to_string())
        }),
    )
    .await;

    let mut ui = MockUi::new(true, "y\n");
    let chosen = choose_runtime(
        &daemon.client(),
        &mut ui,
        &env_cfg,
        ChooseRuntimeOptions {
            reuse: true,
            save_without_asking: false,
        },
    )
    .await
    .expect("choose_runtime succeeds");

    installer_task.abort();
    assert_eq!(chosen.as_deref(), Some("hc"));
    assert!(started_flag.exists());
    assert!(env_cfg.bin_dir.join("hc").exists());
    assert_eq!(
        saved_setting_in(&env_cfg.home, "defaultRuntime").as_deref(),
        Some("hc")
    );
    assert!(
        ui.stdout
            .iter()
            .any(|line| line.contains("to your PATH to run hc directly"))
    );
}

#[tokio::test]
async fn choose_runtime_decline_multi_pick_reuse_and_non_interactive() {
    let dir = TempDir::new("choose-rt");
    let offline_daemon = MockDaemon::start(
        &dir.0,
        Arc::new(|_, path, _| {
            if path == "/api/runtime/doctor" {
                return (
                    200,
                    json!([{ "kind": "hc", "status": "offline", "name": "hc", "checks": [] }])
                        .to_string(),
                );
            }
            (404, "{}".to_string())
        }),
    )
    .await;

    let env_cfg = env_in(&dir.0, "http://127.0.0.1:1");
    let mut decline_ui = MockUi::new(true, "\n");
    let err = choose_runtime(
        &offline_daemon.client(),
        &mut decline_ui,
        &env_cfg,
        ChooseRuntimeOptions {
            reuse: true,
            save_without_asking: false,
        },
    )
    .await
    .expect_err("declining install fails");
    assert!(err.contains("releases.herdr.dev/core/install.sh"));
    assert!(!env_cfg.home.join("vibest.json").exists());

    let multi_dir = TempDir::new("multi-rt");
    let multi_daemon = MockDaemon::start(
        &multi_dir.0,
        Arc::new(|_, path, _| {
            if path == "/api/runtime/doctor" {
                return (
                    200,
                    json!([
                        { "kind": "herdr", "status": "online", "name": "herdr", "checks": [] },
                        { "kind": "rex", "status": "online", "name": "rex", "checks": [] },
                        { "kind": "hc", "status": "online", "name": "hc", "checks": [] }
                    ])
                    .to_string(),
                );
            }
            (404, "{}".to_string())
        }),
    )
    .await;

    let multi_env = env_in(&multi_dir.0, "http://127.0.0.1:1");
    let mut non_tty = MockUi::new(false, "");
    assert_eq!(
        choose_runtime(
            &multi_daemon.client(),
            &mut non_tty,
            &multi_env,
            ChooseRuntimeOptions {
                reuse: true,
                save_without_asking: false,
            },
        )
        .await
        .expect("non-interactive returns None"),
        None
    );

    let mut pick_ui = MockUi::new(true, "2\n\n");
    let picked = choose_runtime(
        &multi_daemon.client(),
        &mut pick_ui,
        &multi_env,
        ChooseRuntimeOptions {
            reuse: true,
            save_without_asking: false,
        },
    )
    .await
    .expect("pick rex");
    assert_eq!(picked.as_deref(), Some("rex"));
    assert_eq!(
        saved_setting_in(&multi_env.home, "defaultRuntime").as_deref(),
        Some("rex")
    );

    let mut reuse_ui = MockUi::new(true, "");
    let reused = choose_runtime(
        &multi_daemon.client(),
        &mut reuse_ui,
        &multi_env,
        ChooseRuntimeOptions {
            reuse: true,
            save_without_asking: false,
        },
    )
    .await
    .expect("reuse saved runtime without prompting");
    assert_eq!(reused.as_deref(), Some("rex"));
}

#[tokio::test]
async fn onboard_and_harness_setup_apply_diff_only_on_y_and_refuse_non_interactive() {
    let dir = TempDir::new("setup");
    let installed: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let installed_clone = Arc::clone(&installed);

    let daemon = MockDaemon::start(
        &dir.0,
        Arc::new(move |method, path, body| match (method, path) {
            ("POST", "/api/runtime/doctor") => (
                200,
                json!([{ "kind": "hc", "status": "online", "name": "hc", "checks": [] }])
                    .to_string(),
            ),
            ("GET", p) if p.starts_with("/api/harness/setup") => (
                200,
                json!([{
                    "harness": "agy",
                    "description": "Register the plugin",
                    "file": "/h/.gemini/config/plugins.json",
                    "before": "{\"entries\":[]}",
                    "after": "{\"entries\":[{\"path\":\"/p\"}]}"
                }])
                .to_string(),
            ),
            ("POST", "/api/harness/setup") => {
                let parsed: Value = serde_json::from_slice(body).expect("json body");
                installed_clone.lock().expect("lock").push(parsed);
                (204, String::new())
            }
            ("GET", "/api/harness") => (
                200,
                json!([
                    { "harness": "claude", "binary": "claude", "problem": null, "models": [] },
                    { "harness": "pi", "binary": "pi", "problem": null, "models": [] }
                ])
                .to_string(),
            ),
            _ => (404, "{}".to_string()),
        }),
    )
    .await;

    for (answer, expected_calls) in [("n\n", 0usize), ("\n", 0), ("y\n", 1)] {
        installed.lock().expect("lock").clear();
        let mut ui = MockUi::new(true, answer);
        setup_harnesses(&daemon.client(), &mut ui, None)
            .await
            .expect("setup_harnesses");
        let calls = installed.lock().expect("lock");
        assert_eq!(calls.len(), expected_calls, "answer={answer:?}");
        assert!(
            ui.stdout
                .iter()
                .any(|line| line.contains("--- /h/.gemini/config/plugins.json")
                    && line.contains("+++ /h/.gemini/config/plugins.json")
                    && line.contains("+{\"entries\":[{\"path\":\"/p\"}]}"))
        );
        if expected_calls == 1 {
            assert_eq!(
                calls[0],
                json!({ "harness": "agy", "reviewed": "{\"entries\":[]}" })
            );
        }
    }

    let mut non_tty = MockUi::new(false, "y\n");
    let err = setup_harnesses(&daemon.client(), &mut non_tty, None)
        .await
        .expect_err("non-tty refused");
    assert!(err.contains("run vibest harness setup on an interactive terminal"));

    let env_cfg = env_in(&dir.0, "http://127.0.0.1:1");
    let mut onboard_non_tty = MockUi::new(false, "");
    let onboard_err = run_onboard_with(&daemon.client(), &mut onboard_non_tty, &env_cfg)
        .await
        .expect_err("non-tty onboard refused");
    assert!(onboard_err.contains("vibest onboard asks questions"));

    installed.lock().expect("lock").clear();
    let mut onboard_ui = MockUi::new(true, "y\n2\n");
    run_onboard_with(&daemon.client(), &mut onboard_ui, &env_cfg)
        .await
        .expect("full onboard");
    assert_eq!(
        saved_setting_in(&env_cfg.home, "defaultRuntime").as_deref(),
        Some("hc")
    );
    assert_eq!(
        saved_setting_in(&env_cfg.home, "defaultHarness").as_deref(),
        Some("pi")
    );
    assert!(onboard_ui.stdout.iter().any(|line| {
        line.contains("Runtime: Current terminal (herdr-core)")
            && line.contains("Coding agent: pi")
            && line.contains("Ready. Run vibest in any git repository to start.")
    }));
}

#[tokio::test]
async fn harness_update_offers_outdated_checks_version_and_handles_failures() {
    let dir = TempDir::new("h-update");
    let marker = dir.0.join("updated");
    let after_version = Arc::new(Mutex::new("1.6.0".to_string()));
    let exit_code = Arc::new(Mutex::new(0i32));

    let marker_clone = marker.clone();
    let after_clone = Arc::clone(&after_version);
    let exit_clone = Arc::clone(&exit_code);
    let daemon = MockDaemon::start(
        &dir.0,
        Arc::new(move |method, path, _| {
            if method == "GET" && path == "/api/harness" {
                let current_old = if marker_clone.exists() {
                    after_clone.lock().expect("lock").clone()
                } else {
                    "1.4.0".to_string()
                };
                let code = *exit_clone.lock().expect("lock");
                let update_cmd = vec![
                    "/bin/sh".to_string(),
                    "-c".to_string(),
                    format!("touch \"$0\"; exit {code}"),
                    marker_clone.display().to_string(),
                ];
                return (
                    200,
                    json!([
                        {
                            "harness": "old",
                            "binary": "old",
                            "problem": null,
                            "models": [],
                            "version": current_old,
                            "minVersion": "1.5.0",
                            "update": update_cmd
                        },
                        {
                            "harness": "current",
                            "binary": "current",
                            "problem": null,
                            "models": [],
                            "version": "1.5.0",
                            "minVersion": "1.5.0",
                            "update": update_cmd
                        }
                    ])
                    .to_string(),
                );
            }
            (404, "{}".to_string())
        }),
    )
    .await;

    let mut non_tty = MockUi::new(false, "y\n");
    assert!(
        update_harnesses(&daemon.client(), &mut non_tty, Some("old"))
            .await
            .is_err()
    );
    assert!(!marker.exists());

    let mut decline = MockUi::new(true, "n\n");
    let targets = update_harnesses(&daemon.client(), &mut decline, None)
        .await
        .expect("decline ok");
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].harness, "old");
    assert!(!marker.exists());

    let mut named_current = MockUi::new(true, "n\n");
    let named = update_harnesses(&daemon.client(), &mut named_current, Some("current"))
        .await
        .expect("named current offered");
    assert_eq!(named.len(), 1);
    assert_eq!(named[0].harness, "current");

    let mut unknown_ui = MockUi::new(true, "n\n");
    let unknown_err = update_harnesses(&daemon.client(), &mut unknown_ui, Some("nope"))
        .await
        .expect_err("unknown refused");
    assert!(unknown_err.contains("no harness named nope"));

    let mut accept = MockUi::new(true, "y\n");
    update_harnesses(&daemon.client(), &mut accept, None)
        .await
        .expect("update succeeds");
    assert!(marker.exists());
    assert!(accept.stdout.iter().any(|l| l == "old is now 1.6.0."));

    let _ = fs::remove_file(&marker);
    *after_version.lock().expect("lock") = "1.4.5".to_string();
    let mut still_old_ui = MockUi::new(true, "y\n");
    let err = update_harnesses(&daemon.client(), &mut still_old_ui, None)
        .await
        .expect_err("still older fails");
    assert!(err.contains("still older than 1.5.0"));

    let _ = fs::remove_file(&marker);
    *exit_code.lock().expect("lock") = 3;
    let mut fail_ui = MockUi::new(true, "y\n");
    let err = update_harnesses(&daemon.client(), &mut fail_ui, None)
        .await
        .expect_err("non-zero exit fails");
    assert!(err.contains("failed (exit 3)"));
}

#[tokio::test]
async fn binary_user_only_refusals_and_no_setup_work_without_cli_fallback() {
    let dir = TempDir::new("bin-onb");
    let missing_cli = dir.0.join("must-not-exec");

    for argv in [
        &["onboard"][..],
        &["harness", "setup"],
        &["harness", "update"],
    ] {
        let out = Command::new(BIN)
            .args(argv)
            .env("VIBEST_HOME", &dir.0)
            .env("VIBEST_SESSION_ID", "ses_blocked")
            .env("VIBEST_DAEMON_EXEC", &missing_cli)
            .output()
            .await
            .expect("run vibest");
        assert_eq!(out.status.code(), Some(1), "{argv:?}");
        assert!(out.stdout.is_empty());
        assert!(String::from_utf8_lossy(&out.stderr).contains("Forbidden: an agent may not run"));
    }

    let daemon = MockDaemon::start(
        &dir.0,
        Arc::new(|method, path, _| match (method, path) {
            ("GET", "/api/daemon/ping") => (
                200,
                json!({ "protocol": PROTOCOL, "version": vibest::VERSION }).to_string(),
            ),
            ("GET", p) if p.starts_with("/api/harness/setup") => (200, "[]".to_string()),
            _ => (404, "{}".to_string()),
        }),
    )
    .await;

    let out = Command::new(BIN)
        .args(["harness", "setup"])
        .env("VIBEST_HOME", &dir.0)
        .env_remove("VIBEST_SESSION_ID")
        .env("VIBEST_DAEMON_EXEC", &missing_cli)
        .output()
        .await
        .expect("run vibest harness setup");
    drop(daemon);

    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "Every installed harness needs no setup.\n"
    );
    assert!(out.stderr.is_empty());
}

#[tokio::test]
async fn connect_daemon_pings_without_caller_headers_and_does_not_swallow_http_errors() {
    type RecordedHeaders = Vec<(String, Vec<(String, String)>)>;
    let dir = TempDir::new("ping-hdrs");
    let socket = dir.0.join("vibest.sock");
    let listener = UnixListener::bind(&socket).expect("bind unix socket");
    let seen_headers: Arc<Mutex<RecordedHeaders>> = Arc::new(Mutex::new(Vec::new()));
    let seen_clone = Arc::clone(&seen_headers);
    let server = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let seen_clone = Arc::clone(&seen_clone);
            tokio::spawn(async move {
                let mut reader = BufReader::new(stream);
                let mut req_line = String::new();
                if reader.read_line(&mut req_line).await.unwrap_or(0) == 0 {
                    return;
                }
                let path = req_line
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or("/")
                    .to_string();
                let mut headers = Vec::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).await.unwrap_or(0) == 0 {
                        return;
                    }
                    let trimmed = line.trim_end_matches(['\r', '\n']);
                    if trimmed.is_empty() {
                        break;
                    }
                    if let Some((k, v)) = trimmed.split_once(':') {
                        headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
                    }
                }
                seen_clone
                    .lock()
                    .expect("lock")
                    .push((path.clone(), headers));
                let body = match path.as_str() {
                    "/api/daemon/ping" => {
                        json!({ "protocol": PROTOCOL, "version": vibest::VERSION }).to_string()
                    }
                    "/api/harness" => "[]".to_string(),
                    _ => "{}".to_string(),
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let mut stream = reader.into_inner();
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.shutdown().await;
            });
        }
    });

    let (client, ping) = connect_daemon_at(&socket, CallerHeaders::cli("/tmp/my-repo"), false)
        .await
        .expect("connect_daemon_at");
    assert_eq!(ping.version, vibest::VERSION);
    let _: HarnessListResponse = client
        .get_json(endpoints::HARNESS_LIST.path)
        .await
        .expect("harness list");
    server.abort();

    let recorded = seen_headers.lock().expect("lock").clone();
    assert_eq!(recorded.len(), 2);
    assert_eq!(recorded[0].0, "/api/daemon/ping");
    assert!(recorded[0].1.iter().any(|(k, _)| k == "vibest-protocol"));
    assert!(!recorded[0].1.iter().any(|(k, _)| k == "vibest-caller"));
    assert!(!recorded[0].1.iter().any(|(k, _)| k == "vibest-repository"));
    assert_eq!(recorded[1].0, "/api/harness");
    assert!(
        recorded[1]
            .1
            .iter()
            .any(|(k, v)| k == "vibest-caller" && v == "cli")
    );
    assert!(
        recorded[1]
            .1
            .iter()
            .any(|(k, v)| k == "vibest-repository" && v == "/tmp/my-repo")
    );

    let err_dir = TempDir::new("ping-500");
    let err_daemon = MockDaemon::start(
        &err_dir.0,
        Arc::new(|_, _, _| (500, r#"{"message":"ping exploded"}"#.to_string())),
    )
    .await;
    let err = connect_daemon_at(&err_daemon.socket, CallerHeaders::cli("/tmp/repo"), true)
        .await
        .expect_err("500 ping must not be swallowed");
    assert!(err.contains("ping exploded"), "unexpected error: {err}");

    let missing_socket = err_dir.0.join("missing.sock");
    let missing_err = Client::unix(&missing_socket)
        .expect("client")
        .ping()
        .await
        .expect_err("missing socket fails");
    assert!(
        missing_err.is_connect_error(),
        "missing Unix socket must classify as connect error: {missing_err:?}"
    );
}

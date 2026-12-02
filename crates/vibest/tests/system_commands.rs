mod common;

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::os::unix::net::UnixListener;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

use common::{
    BIN, TempDir, base_command, forbid_cli_script, read_http_request, spawn_one_shot_server,
    write_executable, write_json_response,
};
use flate2::Compression;
use flate2::write::GzEncoder;
use tar::Builder;
use vibest::VERSION;
use vibest::commands::daemon::parse_yes_no_answer;
use vibest::commands::doctor::{
    agent_definition_findings, doctor_verdict, plain_harness_problem, render_report,
    runtime_sections,
};
use vibest::commands::update::{DaemonPlanAction, daemon_plan};
use vibest_api_types::{
    AgentListResponse, AgentListResponseInvalidItem, PROTOCOL, PingResult,
    RuntimeDoctorResponseItem, RuntimeDoctorResponseItemChecksItem,
};
use vibest_update::{Finding, FindingMark, detect_platform_target, sha256_file};

fn make_tar_gz(source_dir: &Path, archive_path: &Path) {
    let tar_gz = File::create(archive_path).expect("create tar.gz");
    let enc = GzEncoder::new(tar_gz, Compression::default());
    let mut tar = Builder::new(enc);
    tar.append_dir_all(".", source_dir)
        .expect("append staged dir");
    let enc = tar.into_inner().expect("finish tar");
    enc.finish().expect("finish gzip");
}

fn spawn_http_file_server(
    routes: BTreeMap<String, Vec<u8>>,
) -> (String, Arc<AtomicBool>, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind http test server");
    let addr = listener.local_addr().expect("local addr");
    listener
        .set_nonblocking(true)
        .expect("set nonblocking tcp listener");
    let stop = Arc::new(AtomicBool::new(false));
    let stop_flag = Arc::clone(&stop);

    let handle = thread::spawn(move || {
        while !stop_flag.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let mut buf = [0u8; 4096];
                    let read = stream.read(&mut buf).unwrap_or(0);
                    let text = String::from_utf8_lossy(&buf[..read]);
                    let path = text
                        .lines()
                        .next()
                        .and_then(|line| line.split_whitespace().nth(1))
                        .unwrap_or("/");
                    if let Some(body) = routes.get(path) {
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = stream.write_all(header.as_bytes());
                        let _ = stream.write_all(body);
                    } else {
                        let _ = stream.write_all(
                            b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nnot found",
                        );
                    }
                }
                Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(std::time::Duration::from_millis(10));
                }
                Err(_) => break,
            }
        }
    });

    (format!("http://{addr}"), stop, handle)
}

fn spawn_router_daemon(
    socket_path: &Path,
    handler: impl Fn(&str, &str) -> (&'static str, String) + Send + 'static,
) -> (Arc<AtomicBool>, thread::JoinHandle<()>) {
    let listener = UnixListener::bind(socket_path).expect("bind unix router");
    listener
        .set_nonblocking(true)
        .expect("set nonblocking unix listener");
    let stop = Arc::new(AtomicBool::new(false));
    let stop_flag = Arc::clone(&stop);

    let handle = thread::spawn(move || {
        while !stop_flag.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let req = read_http_request(&mut stream);
                    let (status, body) = handler(&req.method, &req.route);
                    write_json_response(&mut stream, status, &body);
                }
                Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(std::time::Duration::from_millis(10));
                }
                Err(_) => break,
            }
        }
    });

    (stop, handle)
}

#[test]
fn doctor_formatting_and_verdict_match_typescript_unit_tests() {
    let hc_online = RuntimeDoctorResponseItem {
        kind: "hc".to_string(),
        status: "online".to_string(),
        reason: None,
        name: "herdr-core 0.1.22".to_string(),
        checks: vec![],
    };
    let herdr_missing = RuntimeDoctorResponseItem {
        kind: "herdr".to_string(),
        status: "blocked".to_string(),
        reason: Some("herdr is not installed".to_string()),
        name: "herdr".to_string(),
        checks: vec![RuntimeDoctorResponseItemChecksItem {
            ok: false,
            subject: None,
            text: "herdr is not on PATH".to_string(),
            fix: Some("install herdr: https://herdr.dev".to_string()),
        }],
    };
    let hc_offline = RuntimeDoctorResponseItem {
        kind: "hc".to_string(),
        status: "offline".to_string(),
        reason: Some("no herdr-core answers".to_string()),
        name: "herdr-core".to_string(),
        checks: vec![RuntimeDoctorResponseItemChecksItem {
            ok: false,
            subject: None,
            text: "herdr-core is not running".to_string(),
            fix: Some("hc server start".to_string()),
        }],
    };

    let sections = runtime_sections(&[hc_online, herdr_missing.clone()], 0);
    let findings: Vec<Finding> = sections
        .iter()
        .flat_map(|s| s.findings.iter().cloned())
        .collect();
    assert_eq!(doctor_verdict(&findings), "Ready.");
    assert_eq!(
        sections[0].title,
        "Runtime: herdr-core 0.1.22 (where agents run)"
    );
    assert_eq!(
        sections[1]
            .findings
            .iter()
            .map(|f| f.mark)
            .collect::<Vec<_>>(),
        vec![FindingMark::Note, FindingMark::Note]
    );

    let all_offline: Vec<Finding> = runtime_sections(&[hc_offline.clone(), herdr_missing], 0)
        .into_iter()
        .flat_map(|s| s.findings)
        .collect();
    assert_eq!(
        doctor_verdict(&all_offline),
        "4 problems; run the fix lines above."
    );

    let herdr_hook_missing = RuntimeDoctorResponseItem {
        kind: "herdr".to_string(),
        status: "online".to_string(),
        reason: None,
        name: "herdr 0.9.5".to_string(),
        checks: vec![RuntimeDoctorResponseItemChecksItem {
            ok: false,
            subject: Some("pi".to_string()),
            text: "herdr cannot see its state".to_string(),
            fix: Some("herdr integration install pi".to_string()),
        }],
    };
    let mixed: Vec<Finding> = runtime_sections(&[hc_offline, herdr_hook_missing], 6)
        .into_iter()
        .flat_map(|s| s.findings)
        .collect();
    assert_eq!(
        mixed
            .iter()
            .filter(|f| f.mark == FindingMark::Problem)
            .count(),
        3
    );
    assert_eq!(mixed[2].text, "pi      herdr cannot see its state");

    assert_eq!(
        plain_harness_problem(
            "agy",
            "agy model discovery failed: agy gave no model list: Error: Please sign in to view available models. Launch the CLI without arguments to sign in."
        ),
        "Error: Please sign in to view available models. Launch the CLI without arguments to sign in."
    );
    assert_eq!(
        plain_harness_problem(
            "agy",
            "agy model discovery failed: agyx did not list its models: Error: timed out"
        ),
        "Error: timed out"
    );
    assert_eq!(
        plain_harness_problem("agy", "agy is not on PATH"),
        "agy is not on PATH"
    );

    assert_eq!(doctor_verdict(&[]), "Ready.");
    assert_eq!(
        doctor_verdict(&[Finding {
            mark: FindingMark::Problem,
            text: "agy is not on PATH".to_string(),
            fix: None,
        }]),
        "1 problem."
    );
    assert_eq!(
        doctor_verdict(&[Finding {
            mark: FindingMark::Problem,
            text: "running an older build".to_string(),
            fix: Some("vibest daemon restart".to_string()),
        }]),
        "1 problem; run the fix lines above."
    );

    let older_agents = agent_definition_findings(false, None);
    assert_eq!(older_agents.len(), 1);
    assert_eq!(older_agents[0].mark, FindingMark::Problem);
    assert_eq!(older_agents[0].fix.as_deref(), Some("vibest update"));

    let listing = AgentListResponse {
        agents: vec![],
        invalid: vec![AgentListResponseInvalidItem {
            id: None,
            source: "/a".to_string(),
            error: "e".to_string(),
            plugin: "p".to_string(),
        }],
    };
    let listed = agent_definition_findings(true, Some(&listing));
    assert_eq!(listed[1].text, "/a: e");
    assert_eq!(listed[1].fix.as_deref(), Some("fix or remove /a"));

    let rendered = render_report("1.2.3", &sections);
    assert!(rendered.starts_with("vibest 1.2.3\n\nRuntime: herdr-core 0.1.22"));
    assert!(rendered.ends_with("\n\nReady."));
}

#[test]
fn daemon_plan_and_yes_no_parser_match_typescript() {
    let target_cmd = vec!["/v/2/bin/vibest".to_string()];
    let mut ping = PingResult {
        protocol: Some(f64::from(PROTOCOL)),
        version: "1.0.0".to_string(),
        machine_kind: None,
        runtimes: None,
        update: None,
        pid: Some(1234.0),
        instance: Some("inst_1".to_string()),
        command: Some(vec!["/v/1/bin/vibest".to_string()]),
        started_at: None,
        capabilities: None,
    };

    assert_eq!(
        daemon_plan(None, "2.0.0", &target_cmd).action,
        DaemonPlanAction::None
    );
    assert_eq!(
        daemon_plan(Some(&ping), "2.0.0", &target_cmd).action,
        DaemonPlanAction::Restart
    );

    let mut caps = BTreeMap::new();
    caps.insert("handoff".to_string(), true);
    ping.capabilities = Some(caps);
    assert_eq!(
        daemon_plan(Some(&ping), "2.0.0", &target_cmd).action,
        DaemonPlanAction::Handoff
    );

    ping.version = "2.0.0".to_string();
    assert_eq!(
        daemon_plan(Some(&ping), "2.0.0", &target_cmd).action,
        DaemonPlanAction::Handoff
    );

    ping.command = Some(target_cmd.clone());
    assert_eq!(
        daemon_plan(Some(&ping), "2.0.0", &target_cmd).action,
        DaemonPlanAction::Keep
    );

    assert!(!parse_yes_no_answer(None, true));
    assert!(!parse_yes_no_answer(None, false));
    assert!(parse_yes_no_answer(Some(""), true));
    assert!(!parse_yes_no_answer(Some(""), false));
    assert!(parse_yes_no_answer(Some(" y "), false));
    assert!(parse_yes_no_answer(Some("YES"), false));
    assert!(!parse_yes_no_answer(Some("n"), true));
}

#[test]
fn daemon_start_and_restart_enforce_user_only_and_handle_running_and_stopped_states() {
    let dir = TempDir::new("daemon-cmd");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let agent_daemon = base_command(&home, &stub, &workdir)
        .arg("daemon")
        .env("VIBEST_SESSION_ID", "ses_agent")
        .output()
        .expect("run daemon as agent");
    assert_eq!(agent_daemon.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(
        String::from_utf8_lossy(&agent_daemon.stderr)
            .contains("Forbidden: an agent may not run vibest daemon")
    );

    let agent_restart = base_command(&home, &stub, &workdir)
        .args(["daemon", "restart"])
        .env("VIBEST_SESSION_ID", "ses_agent")
        .output()
        .expect("run daemon restart as agent");
    assert_eq!(agent_restart.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(
        String::from_utf8_lossy(&agent_restart.stderr)
            .contains("Forbidden: an agent may not run vibest daemon restart")
    );

    let restart_stopped = base_command(&home, &stub, &workdir)
        .args(["daemon", "restart"])
        .output()
        .expect("run daemon restart when stopped");
    assert_eq!(restart_stopped.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(
        String::from_utf8_lossy(&restart_stopped.stderr)
            .contains("ReplaceFailed: no vibestd answers on")
    );

    let sock = home.join("vibest.sock");
    let ping_json = format!(
        r#"{{"protocol":{},"version":"{}","pid":4242,"instance":"inst_ok"}}"#,
        PROTOCOL, VERSION
    );
    let server = spawn_one_shot_server(&sock, "200 OK", Box::leak(ping_json.into_boxed_str()));
    let started = base_command(&home, &stub, &workdir)
        .arg("daemon")
        .output()
        .expect("run daemon when already running");
    let req = server.join().expect("join server");
    assert!(started.status.success(), "daemon failed: {:?}", started);
    assert!(!sentinel.exists());
    assert_eq!(req.route, "/api/daemon/ping");
    assert_eq!(
        String::from_utf8_lossy(&started.stdout),
        format!("vibestd is running on {}\n", sock.display())
    );
}

#[test]
fn daemon_restart_checks_import_check_and_interactive_terminal_before_stopping() {
    let dir = TempDir::new("daemon-restart-checks");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(
        &stub,
        "#!/bin/sh\necho \"SchemaMismatch: vibest.db is not this vibest's schema\" >&2\nexit 1\n",
    );

    let sock = home.join("vibest.sock");
    let (stop, handle) = spawn_router_daemon(&sock, |_, route| {
        if route == "/api/daemon/ping" {
            (
                "200 OK",
                format!(
                    r#"{{"protocol":{},"version":"{}","pid":5555,"instance":"inst_1","command":["/old/bin/vibest"]}}"#,
                    PROTOCOL, VERSION
                ),
            )
        } else {
            (
                "500 Internal Server Error",
                r#"{"message":"unexpected"}"#.to_string(),
            )
        }
    });

    let failed_import = base_command(&home, &stub, &workdir)
        .args(["daemon", "restart"])
        .output()
        .expect("run daemon restart with failing import-check");
    assert_eq!(failed_import.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&failed_import.stderr);
    assert!(stderr.contains("SchemaMismatch"), "stderr: {stderr}");
    assert!(stderr.contains("kill -TERM 5555"), "stderr: {stderr}");
    assert!(
        stderr.contains("then run: vibest daemon"),
        "stderr: {stderr}"
    );

    write_executable(&stub, "#!/bin/sh\nexit 0\n");
    let non_tty = base_command(&home, &stub, &workdir)
        .args(["daemon", "restart"])
        .output()
        .expect("run daemon restart non-interactively");
    assert_eq!(non_tty.status.code(), Some(1));
    let non_tty_err = String::from_utf8_lossy(&non_tty.stderr);
    assert!(
        non_tty_err.contains("replacing vibestd needs a yes on a terminal; nothing was stopped"),
        "stderr: {non_tty_err}"
    );
    assert!(
        String::from_utf8_lossy(&non_tty.stdout).contains("running: /old/bin/vibest"),
        "stdout: {}",
        String::from_utf8_lossy(&non_tty.stdout)
    );

    stop.store(true, Ordering::Relaxed);
    let _ = handle.join();
}

#[test]
fn doctor_queries_daemon_formats_all_sections_and_emits_update_notice() {
    let dir = TempDir::new("doctor-full");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let sock = home.join("vibest.sock");
    let (stop, handle) = spawn_router_daemon(&sock, |method, route| {
        match (method, route) {
        ("GET", "/api/daemon/ping") => (
            "200 OK",
            format!(
                r#"{{"protocol":{},"version":"{}","pid":7777,"instance":"inst_doc","capabilities":{{"agents":true}},"update":{{"checked":1,"latest":"99.0.0","checking":false}}}}"#,
                PROTOCOL, VERSION
            ),
        ),
        ("GET", "/api/harness") => (
            "200 OK",
            r#"[{"harness":"claude","binary":"claude","problem":null,"models":[{"provider":null,"model":"sonnet","name":"Sonnet","default":true}]},{"harness":"pi","binary":"pi","problem":"pi model discovery failed: pi gave no model list: Error: offline","models":[],"version":"0.1.0","minVersion":"0.2.0"}]"#.to_string(),
        ),
        ("POST", "/api/runtime/doctor") => (
            "200 OK",
            r#"[{"kind":"hc","status":"online","name":"herdr-core 0.1.22","checks":[]}]"#.to_string(),
        ),
        ("GET", "/api/daemon/concurrency") => (
            "200 OK",
            r#"{"max":3,"problems":[],"unsupported":["rules with harness or agent are not supported yet"]}"#.to_string(),
        ),
        ("GET", "/api/agent") => (
            "200 OK",
            r#"{"agents":[{"id":"general","description":"work","plugin":"builtin","system":""}],"invalid":[{"id":"broken","source":"/tmp/broken.md","error":"unknown key color","plugin":"user"}]}"#.to_string(),
        ),
        ("GET", "/api/plugin") => (
            "200 OK",
            r#"[{"id":"vibest.claude","source":"builtin","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0}]"#.to_string(),
        ),
        _ => ("404 Not Found", "{}".to_string()),
    }
    });

    let out = base_command(&home, &stub, &workdir)
        .arg("doctor")
        .env("PATH", "/usr/bin:/bin")
        .env_remove("VIBEST_NO_UPDATE_CHECK")
        .output()
        .expect("run doctor");

    stop.store(true, Ordering::Relaxed);
    let _ = handle.join();

    assert!(out.status.success(), "doctor failed: {:?}", out);
    assert!(!sentinel.exists());
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);

    assert!(stdout.starts_with(&format!(
        "vibest {VERSION}\n\nBackground service (vibestd)\n"
    )));
    assert!(stdout.contains(&format!("  ✓ running {VERSION} (pid 7777)")));
    assert!(stdout.contains("  ✓ claude  1 models, default sonnet"));
    assert!(stdout.contains("  ✗ pi      Error: offline"));
    assert!(stdout.contains("      fix: vibest harness update pi"));
    assert!(stdout.contains("Runtime: herdr-core 0.1.22 (where agents run)\n  ✓ online"));
    assert!(stdout.contains("Concurrency (vibest.json)\n  ✓ at most 3 live harness processes on this machine\n  · rules with harness or agent are not supported yet"));
    assert!(stdout.contains("Agent definitions\n  ✓ general\n  ✗ broken: unknown key color\n      fix: fix or remove /tmp/broken.md"));
    assert!(stdout.contains("Plugins\n  ✓ active: vibest.claude"));
    assert!(stdout.ends_with("\n\n2 problems; run the fix lines above.\n"));
    assert_eq!(
        stderr,
        format!("vibest 99.0.0 is available (current: {VERSION}); update with: vibest update\n")
    );
}

#[test]
fn update_handles_dev_checkout_flag_conflict_and_pinned_http_install_flows() {
    let dir = TempDir::new("update-e2e");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let conflict = base_command(&home, &stub, &workdir)
        .args(["update", "--beta", "--stable"])
        .output()
        .expect("run update --beta --stable");
    assert_eq!(conflict.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&conflict.stderr)
            .contains("UpdateError: --beta and --stable choose opposite channels; pass one")
    );

    let dev_out = base_command(&home, &stub, &workdir)
        .arg("update")
        .env("PATH", "/usr/bin:/bin")
        .output()
        .expect("run update in dev checkout");
    assert!(dev_out.status.success(), "dev update failed: {:?}", dev_out);
    assert!(!sentinel.exists());
    assert!(
        String::from_utf8_lossy(&dev_out.stdout)
            .contains("was not installed by npm or install.sh; nothing to install.")
    );

    let share = dir.0.join("share");
    let bin_dir = dir.0.join("bin");
    let old_bin = share
        .join("versions")
        .join(VERSION)
        .join("bin")
        .join("vibest");
    fs::create_dir_all(old_bin.parent().expect("old bin parent")).expect("mkdir old version");
    fs::create_dir_all(&bin_dir).expect("mkdir bin dir");
    fs::copy(BIN, &old_bin).expect("copy vibest bin into curl layout");
    let mut perms = fs::metadata(&old_bin).expect("stat old bin").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&old_bin, perms).expect("chmod old bin");
    symlink(&old_bin, bin_dir.join("vibest")).expect("symlink bin/vibest");
    fs::write(share.join("bin"), format!("{}\n", bin_dir.display())).expect("write bin record");
    fs::write(share.join("current"), format!("{VERSION}\n")).expect("write current record");

    let target = detect_platform_target().expect("detect target");
    let archive_name = target.archive_name();
    let release_dir = dir.0.join("release-999");
    write_executable(
        &release_dir.join("bin").join("vibest"),
        "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'vibest v999.0.0'; exit 0; fi\nif [ \"$1\" = \"daemon\" ] && [ \"$2\" = \"import-check\" ]; then exit 0; fi\nexit 0\n",
    );
    let archive_path = dir.0.join(&archive_name);
    make_tar_gz(&release_dir, &archive_path);
    let archive_bytes = fs::read(&archive_path).expect("read archive");
    let digest = sha256_file(&archive_path).expect("sha256 archive");

    let mut up_to_date_routes = BTreeMap::new();
    up_to_date_routes.insert("/version".to_string(), format!("{VERSION}\n").into_bytes());
    let (url_same, stop_same, handle_same) = spawn_http_file_server(up_to_date_routes);

    let same_out = Command::new(&old_bin)
        .arg("update")
        .current_dir(&workdir)
        .env("VIBEST_HOME", &home)
        .env("VIBEST_DOWNLOAD_URL", &url_same)
        .env("PATH", "/usr/bin:/bin")
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run up-to-date curl update");
    stop_same.store(true, Ordering::Relaxed);
    let _ = handle_same.join();
    assert!(
        same_out.status.success(),
        "up-to-date failed: {:?}",
        same_out
    );
    assert_eq!(
        String::from_utf8_lossy(&same_out.stdout),
        format!("Checking for a newer vibest…\nvibest {VERSION} is up to date\n")
    );

    let mut bad_sha_routes = BTreeMap::new();
    bad_sha_routes.insert("/version".to_string(), b"999.0.0\n".to_vec());
    bad_sha_routes.insert(
        "/SHA256SUMS".to_string(),
        format!("{}  {archive_name}\n", "0".repeat(64)).into_bytes(),
    );
    bad_sha_routes.insert(format!("/{archive_name}"), archive_bytes.clone());
    let (url_bad, stop_bad, handle_bad) = spawn_http_file_server(bad_sha_routes);

    let bad_sha_out = Command::new(&old_bin)
        .arg("update")
        .current_dir(&workdir)
        .env("VIBEST_HOME", &home)
        .env("VIBEST_DOWNLOAD_URL", &url_bad)
        .env("PATH", "/usr/bin:/bin")
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run update with bad checksum");
    stop_bad.store(true, Ordering::Relaxed);
    let _ = handle_bad.join();
    assert_eq!(bad_sha_out.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&bad_sha_out.stderr).contains("checksum mismatch"),
        "stderr: {}",
        String::from_utf8_lossy(&bad_sha_out.stderr)
    );
    assert!(!share.join("versions").join("999.0.0").exists());

    let mut ok_routes = BTreeMap::new();
    ok_routes.insert("/version".to_string(), b"999.0.0\n".to_vec());
    ok_routes.insert(
        "/SHA256SUMS".to_string(),
        format!("{digest}  {archive_name}\n").into_bytes(),
    );
    ok_routes.insert(format!("/{archive_name}"), archive_bytes);
    let (url_ok, stop_ok, handle_ok) = spawn_http_file_server(ok_routes);

    let ok_out = Command::new(&old_bin)
        .arg("update")
        .current_dir(&workdir)
        .env("VIBEST_HOME", &home)
        .env("VIBEST_DOWNLOAD_URL", &url_ok)
        .env("PATH", "/usr/bin:/bin")
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run pinned update");
    stop_ok.store(true, Ordering::Relaxed);
    let _ = handle_ok.join();

    assert!(
        ok_out.status.success(),
        "pinned update failed: {:?}",
        ok_out
    );
    let ok_stdout = String::from_utf8_lossy(&ok_out.stdout);
    let stages = [
        "Checking for a newer vibest…",
        "Downloading vibest 999.0.0…",
        "Verifying vibest 999.0.0…",
        "Installing vibest 999.0.0…",
        &format!("vibest 999.0.0 installed (was {VERSION})"),
    ];
    let mut cursor = 0usize;
    for stage in stages {
        let pos = ok_stdout[cursor..]
            .find(stage)
            .unwrap_or_else(|| panic!("missing stage {stage:?} in:\n{ok_stdout}"));
        cursor += pos + stage.len();
    }
    assert_eq!(
        fs::read_to_string(share.join("current"))
            .expect("read current")
            .trim(),
        "999.0.0"
    );
    assert_eq!(
        fs::read_link(bin_dir.join("vibest")).expect("readlink bin/vibest"),
        fs::canonicalize(&share)
            .expect("canonical share")
            .join("versions")
            .join("999.0.0")
            .join("bin")
            .join("vibest")
    );
}

#[test]
fn update_falls_back_when_checksums_404_and_refuses_import_check_failure_without_installing() {
    let dir = TempDir::new("update-optional-sha");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");

    let share = dir.0.join("share");
    let bin_dir = dir.0.join("bin");
    let old_bin = share
        .join("versions")
        .join(VERSION)
        .join("bin")
        .join("vibest");
    fs::create_dir_all(old_bin.parent().expect("old bin parent")).expect("mkdir old version");
    fs::create_dir_all(&bin_dir).expect("mkdir bin dir");
    fs::copy(BIN, &old_bin).expect("copy vibest bin");
    let mut perms = fs::metadata(&old_bin).expect("stat old bin").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&old_bin, perms).expect("chmod old bin");
    symlink(&old_bin, bin_dir.join("vibest")).expect("symlink bin/vibest");
    fs::write(share.join("bin"), format!("{}\n", bin_dir.display())).expect("write bin record");
    fs::write(share.join("current"), format!("{VERSION}\n")).expect("write current record");

    let target = detect_platform_target().expect("detect target");
    let archive_name = target.archive_name();

    let bad_release = dir.0.join("release-bad");
    write_executable(
        &bad_release.join("bin").join("vibest"),
        "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'vibest v998.0.0'; exit 0; fi\nif [ \"$1\" = \"daemon\" ] && [ \"$2\" = \"import-check\" ]; then echo \"SchemaMismatch: vibest.db is not this vibest's schema\" >&2; exit 1; fi\nexit 0\n",
    );
    let bad_archive = dir.0.join(format!("bad-{archive_name}"));
    make_tar_gz(&bad_release, &bad_archive);
    let mut bad_routes = BTreeMap::new();
    bad_routes.insert("/version".to_string(), b"998.0.0\n".to_vec());
    bad_routes.insert(
        format!("/{archive_name}"),
        fs::read(&bad_archive).expect("read bad archive"),
    );
    let (url_bad, stop_bad, handle_bad) = spawn_http_file_server(bad_routes);

    let sock = home.join("vibest.sock");
    let (stop_daemon, daemon_handle) = spawn_router_daemon(&sock, |_, route| {
        if route == "/api/daemon/ping" {
            (
                "200 OK",
                format!(
                    r#"{{"protocol":{},"version":"{}","pid":8888,"instance":"inst_old","command":["/old/vibest"]}}"#,
                    PROTOCOL, VERSION
                ),
            )
        } else {
            ("404 Not Found", "{}".to_string())
        }
    });

    let refused = Command::new(&old_bin)
        .arg("update")
        .current_dir(&workdir)
        .env("VIBEST_HOME", &home)
        .env("VIBEST_DOWNLOAD_URL", &url_bad)
        .env("PATH", "/usr/bin:/bin")
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run update with schema mismatch");
    stop_bad.store(true, Ordering::Relaxed);
    let _ = handle_bad.join();
    stop_daemon.store(true, Ordering::Relaxed);
    let _ = daemon_handle.join();
    let _ = fs::remove_file(&sock);

    assert_eq!(refused.status.code(), Some(1));
    let refused_err = String::from_utf8_lossy(&refused.stderr);
    assert!(
        refused_err.contains("SchemaMismatch"),
        "stderr: {refused_err}"
    );
    assert!(
        refused_err.contains(&format!("Nothing was installed: vibest {VERSION} stays")),
        "stderr: {refused_err}"
    );
    assert!(
        refused_err.contains("kill -TERM 8888"),
        "stderr: {refused_err}"
    );
    assert!(
        refused_err.contains("then run: vibest update"),
        "stderr: {refused_err}"
    );
    assert!(!share.join("versions").join("998.0.0").exists());
    assert_eq!(
        fs::read_to_string(share.join("current"))
            .expect("read current")
            .trim(),
        VERSION
    );

    let ok_release = dir.0.join("release-no-sha");
    write_executable(
        &ok_release.join("bin").join("vibest"),
        "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'vibest v999.0.0'; exit 0; fi\nexit 0\n",
    );
    let ok_archive = dir.0.join(format!("ok-{archive_name}"));
    make_tar_gz(&ok_release, &ok_archive);
    let mut no_sha_routes = BTreeMap::new();
    no_sha_routes.insert("/version".to_string(), b"999.0.0\n".to_vec());
    no_sha_routes.insert(
        format!("/{archive_name}"),
        fs::read(&ok_archive).expect("read ok archive"),
    );
    let (url_no_sha, stop_no_sha, handle_no_sha) = spawn_http_file_server(no_sha_routes);

    let ok = Command::new(&old_bin)
        .arg("update")
        .current_dir(&workdir)
        .env("VIBEST_HOME", &home)
        .env("VIBEST_DOWNLOAD_URL", &url_no_sha)
        .env("PATH", "/usr/bin:/bin")
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run update without SHA256SUMS");
    stop_no_sha.store(true, Ordering::Relaxed);
    let _ = handle_no_sha.join();

    assert!(ok.status.success(), "no-sha update failed: {:?}", ok);
    assert_eq!(
        fs::read_to_string(share.join("current"))
            .expect("read current")
            .trim(),
        "999.0.0"
    );
}

#[test]
fn update_hands_off_running_daemon_and_checks_outdated_agents() {
    let dir = TempDir::new("update-handoff");
    let home = dir.0.join("home");
    let workdir = dir.0.join("workdir");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    fs::create_dir_all(&home).expect("mkdir home");
    fs::create_dir_all(&workdir).expect("mkdir workdir");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let sock = home.join("vibest.sock");
    let handed_off = Arc::new(AtomicBool::new(false));
    let handed_off_srv = Arc::clone(&handed_off);
    let restarted = Arc::new(AtomicBool::new(false));
    let restarted_srv = Arc::clone(&restarted);

    let (stop, handle) = spawn_router_daemon(&sock, move |method, route| {
        match (method, route) {
        ("GET", "/api/daemon/ping") => {
            if handed_off_srv.load(Ordering::Relaxed) {
                (
                    "200 OK",
                    format!(
                        r#"{{"protocol":{},"version":"{}","pid":2002,"instance":"inst_new","capabilities":{{"handoff":true}}}}"#,
                        PROTOCOL, VERSION
                    ),
                )
            } else {
                (
                    "200 OK",
                    r#"{"protocol":19,"version":"0.0.0","pid":1001,"instance":"inst_old","command":["/old/bin/vibest"],"capabilities":{"handoff":true}}"#
                        .to_string(),
                )
            }
        }
        ("POST", "/api/daemon/handoff") => {
            handed_off_srv.store(true, Ordering::Relaxed);
            ("200 OK", r#"{"instance":"inst_new"}"#.to_string())
        }
        ("GET", "/api/agent/outdated") => (
            "200 OK",
            r#"[{"id":"ses_old1","agent":"general","harness":"pi","integration":"0.0.0","working":false,"blocked":null}]"#.to_string(),
        ),
        ("POST", "/api/agent/restart") => {
            restarted_srv.store(true, Ordering::Relaxed);
            ("204 No Content", String::new())
        }
        _ => ("404 Not Found", "{}".to_string()),
    }
    });

    let out = base_command(&home, &stub, &workdir)
        .args(["update", "--yes"])
        .env("PATH", "/usr/bin:/bin")
        .output()
        .expect("run update --yes with handoff");
    stop.store(true, Ordering::Relaxed);
    let _ = handle.join();

    assert!(out.status.success(), "handoff update failed: {:?}", out);
    assert!(!sentinel.exists());
    assert!(handed_off.load(Ordering::Relaxed));
    assert!(restarted.load(Ordering::Relaxed));
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(
        stdout.contains("vibestd handed over; agents kept running"),
        "stdout: {stdout}"
    );
    assert!(
        stdout.contains("Restarting ses_old1 in place once this command exits"),
        "stdout: {stdout}"
    );
}

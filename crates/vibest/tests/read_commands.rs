use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

const BIN: &str = env!("CARGO_BIN_EXE_vibest");

struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vb-read-{}-{label}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct CapturedRequest {
    method: String,
    route: String,
    headers: BTreeMap<String, String>,
}

fn write_executable(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent dirs");
    }
    fs::write(path, content).expect("write script");
    let mut perms = fs::metadata(path).expect("stat script").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).expect("chmod script");
}

fn stub_cli_script() -> &'static str {
    "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n"
}

fn forbid_cli_script(sentinel: &Path) -> String {
    format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display())
}

fn spawn_one_shot_server(
    socket_path: &Path,
    status_line: &'static str,
    body: &'static str,
) -> thread::JoinHandle<CapturedRequest> {
    let listener = UnixListener::bind(socket_path).expect("bind mock daemon socket");
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept connection");
        let mut reader = BufReader::new(&mut stream);
        let mut request_line = String::new();
        reader.read_line(&mut request_line).expect("request line");
        let mut parts = request_line.split_whitespace();
        let method = parts.next().unwrap_or("").to_string();
        let route = parts.next().unwrap_or("").to_string();

        let mut headers = BTreeMap::new();
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).expect("header line");
            let trimmed = line.trim_end_matches(['\r', '\n']);
            if trimmed.is_empty() {
                break;
            }
            if let Some((key, value)) = trimmed.split_once(':') {
                headers.insert(key.trim().to_ascii_lowercase(), value.trim().to_string());
            }
        }

        let response = format!(
            "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream
            .write_all(response.as_bytes())
            .expect("write response");

        CapturedRequest {
            method,
            route,
            headers,
        }
    })
}

fn base_command(vibest_home: &Path, stub: &Path, workdir: &Path) -> Command {
    let mut cmd = Command::new(BIN);
    cmd.current_dir(workdir)
        .env("VIBEST_HOME", vibest_home)
        .env("VIBEST_CLI_EXEC", stub)
        .env_remove("VIBEST_SESSION_ID")
        .env_remove("VIBEST_PROJECT_ID")
        .env_remove("VIBEST_HARNESS")
        .env_remove("VIBEST_RUNTIME")
        .env_remove("VIBEST_PROCESS");
    cmd
}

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
fn unreachable_daemon_falls_back_seamlessly_to_bun_cli() {
    let dir = TempDir::new("unreachable");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, stub_cli_script());

    for argv in [
        &["ls"][..],
        &["ls", "-a"][..],
        &["result", "ses_1"][..],
        &["peek", "ses_1", "-n", "10"][..],
        &["project", "ls"][..],
        &["project", "get"][..],
    ] {
        let out = base_command(&dir.0, &stub, &dir.0)
            .args(argv)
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
fn help_and_unknown_flags_fall_back_without_touching_socket() {
    let dir = TempDir::new("flags");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, stub_cli_script());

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

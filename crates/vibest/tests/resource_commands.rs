use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

const BIN: &str = env!("CARGO_BIN_EXE_vibest");

struct Harness {
    dir: PathBuf,
    stub: PathBuf,
    sentinel: PathBuf,
}

impl Harness {
    fn new(label: &str, passthrough: bool) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vb-res-{}-{label}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        let stub = dir.join("stub-cli");
        let sentinel = dir.join("cli-invoked");
        let script = if passthrough {
            "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n".to_string()
        } else {
            format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display())
        };
        write_executable(&stub, &script);
        Self {
            dir,
            stub,
            sentinel,
        }
    }

    fn cmd(&self) -> Command {
        let mut cmd = Command::new(BIN);
        cmd.current_dir(&self.dir)
            .env("VIBEST_HOME", &self.dir)
            .env("VIBEST_CLI_EXEC", &self.stub)
            .env_remove("VIBEST_SESSION_ID")
            .env_remove("VIBEST_PROJECT_ID")
            .env_remove("VIBEST_HARNESS")
            .env_remove("VIBEST_RUNTIME")
            .env_remove("VIBEST_PROCESS");
        cmd
    }

    fn mock(&self, args: &[&str], status: &'static str, body: &'static str) -> (Output, Captured) {
        let sock = self.dir.join("vibest.sock");
        let _ = fs::remove_file(&sock);
        let listener = UnixListener::bind(&sock).expect("bind mock daemon socket");
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept connection");
            let req = read_http_request(&mut stream);
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(resp.as_bytes()).expect("write response");
            req
        });
        let out = self.cmd().args(args).output().expect("run vibest");
        (out, server.join().expect("join server"))
    }

    fn ok(&self, cmd: &str, method: &str, route: &str, body: &str, resp: &'static str) -> String {
        let args: Vec<&str> = cmd.split(' ').collect();
        let (out, req) = self.mock(&args, "200 OK", resp);
        assert!(out.status.success(), "{args:?} failed: {out:?}");
        assert_eq!((req.method.as_str(), req.route.as_str()), (method, route));
        assert_eq!(req.body, body, "cmd={cmd}");
        if !body.is_empty() {
            assert_eq!(
                req.headers.get("content-type").map(String::as_str),
                Some("application/json")
            );
        }
        assert!(!self.sentinel.exists(), "fallback ran for {cmd}");
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    fn err(&self, args: &[&str], status: &'static str, body: &'static str, expected: &str) {
        let (out, _) = self.mock(args, status, body);
        assert_eq!(out.status.code(), Some(1), "args={args:?} out={out:?}");
        assert!(!self.sentinel.exists(), "must not fall back for {args:?}");
        assert!(out.stdout.is_empty());
        assert_eq!(String::from_utf8_lossy(&out.stderr), expected);
    }
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

struct Captured {
    method: String,
    route: String,
    headers: BTreeMap<String, String>,
    body: String,
}

fn write_executable(path: &Path, content: &str) {
    fs::write(path, content).expect("write script");
    let mut perms = fs::metadata(path).expect("stat script").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).expect("chmod script");
}

fn read_http_request(stream: &mut UnixStream) -> Captured {
    let mut reader = BufReader::new(stream);
    let mut req_line = String::new();
    reader.read_line(&mut req_line).expect("request line");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let route = parts.next().unwrap_or("").to_string();
    let mut headers = BTreeMap::new();
    let mut content_length = 0usize;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).expect("header line");
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((key, value)) = trimmed.split_once(':') {
            let lower = key.trim().to_ascii_lowercase();
            let val = value.trim().to_string();
            if lower == "content-length" {
                content_length = val.parse().unwrap_or(0);
            }
            headers.insert(lower, val);
        }
    }
    let mut raw_body = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut raw_body).expect("read request body");
    }
    Captured {
        method,
        route,
        headers,
        body: String::from_utf8(raw_body).expect("utf8 body"),
    }
}

#[test]
fn task_ls_get_create_update_match_http_contract_and_stdout() {
    let h = Harness::new("task", false);
    let list = r#"[{"id":"tsk_1","projectId":"prj_1","number":1,"title":"Alpha","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":1}]"#;
    let item = r#"{"id":"tsk_1","projectId":"prj_1","number":1,"title":"Alpha","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":1}"#;

    assert_eq!(
        h.ok("task ls", "GET", "/api/task", "", list),
        format!("{list}\n")
    );
    assert_eq!(
        h.ok(
            "task ls --status in_progress",
            "GET",
            "/api/task?status=in_progress",
            "",
            "[]"
        ),
        "[]\n"
    );
    assert_eq!(
        h.ok("task get T-1", "GET", "/api/task/T-1", "", item),
        format!("{item}\n")
    );
    assert_eq!(
        h.ok(
            "task create Ship --status in_progress --session ses_1 --artifact artifacts/plan.md",
            "POST",
            "/api/task",
            r#"{"title":"Ship","status":"in_progress","sessions":["ses_1"],"artifacts":["artifacts/plan.md"]}"#,
            item,
        ),
        format!("{item}\n")
    );
    assert_eq!(
        h.ok(
            "task update 35 --title Updated --status=in_review --add-session ses_2 --remove-session ses_1 --add-artifact https://example.com --remove-artifact artifacts/old.md",
            "PATCH",
            "/api/task/35",
            r#"{"title":"Updated","status":"in_review","addSessions":["ses_2"],"removeSessions":["ses_1"],"addArtifacts":["https://example.com"],"removeArtifacts":["artifacts/old.md"]}"#,
            item,
        ),
        format!("{item}\n")
    );
}

#[test]
fn attention_ls_get_open_reply_resolve_and_empty_reply_guard() {
    let h = Harness::new("attention", false);
    let item = r#"{"id":"att_1","projectId":"prj_1","sessionId":"ses_1","taskId":"tsk_1","summary":"Review","createdAt":1,"updatedAt":1,"resolvedAt":null}"#;
    let list = r#"[{"id":"att_1","projectId":"prj_1","sessionId":"ses_1","taskId":"tsk_1","summary":"Review","createdAt":1,"updatedAt":1,"resolvedAt":null}]"#;

    assert_eq!(
        h.ok("attention ls", "GET", "/api/attention?all=false", "", list),
        format!("{list}\n")
    );
    assert_eq!(
        h.ok(
            "attention ls --all",
            "GET",
            "/api/attention?all=true",
            "",
            list
        ),
        format!("{list}\n")
    );
    assert_eq!(
        h.ok(
            "attention get att_1",
            "GET",
            "/api/attention/att_1",
            "",
            item
        ),
        format!("{item}\n")
    );
    assert_eq!(
        h.ok(
            "attention open Review --task 35",
            "POST",
            "/api/attention",
            r#"{"summary":"Review","task":"35"}"#,
            item
        ),
        format!("{item}\n")
    );
    assert_eq!(
        h.ok(
            "attention reply att_1 Approved",
            "POST",
            "/api/attention/att_1/reply",
            r#"{"message":"Approved"}"#,
            item
        ),
        format!("{item}\n")
    );
    assert_eq!(
        h.ok(
            "attention resolve att_1",
            "POST",
            "/api/attention/resolve",
            r#"{"id":"att_1"}"#,
            list
        ),
        format!("{list}\n")
    );
    assert_eq!(
        h.ok(
            "attention resolve --all",
            "POST",
            "/api/attention/resolve",
            r#"{"all":true}"#,
            list
        ),
        format!("{list}\n")
    );

    let blank = h
        .cmd()
        .args(["attention", "reply", "att_1", "   "])
        .output()
        .expect("blank reply");
    assert_eq!(blank.status.code(), Some(1));
    assert!(blank.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&blank.stderr),
        "EmptyInput: the message is empty\n"
    );
    assert!(!h.sentinel.exists());
}

#[test]
fn resource_lists_harness_agent_plugin_worktree_match_queries_and_transforms() {
    let h = Harness::new("resources", false);
    let harness_raw = r#"[{"harness":"claude","binary":"claude","problem":null,"models":[{"provider":null,"model":"opus","name":"Opus","default":true}],"version":"2.0.1","minVersion":"2.0.0"},{"harness":"pi","binary":"pi","problem":"missing","models":[]}]"#;
    assert_eq!(
        h.ok(
            "harness ls --machine mini",
            "GET",
            "/api/harness?machine=mini",
            "",
            harness_raw
        ),
        concat!(
            r#"[{"harness":"claude","binary":"claude","available":true,"defaultModel":"opus","error":null,"version":"2.0.1","minVersion":"2.0.0"},"#,
            r#"{"harness":"pi","binary":"pi","available":false,"defaultModel":null,"error":"missing","version":null,"minVersion":null}]"#,
            "\n"
        )
    );

    let agent_raw = r#"{"agents":[{"id":"general","description":"Worker","plugin":null,"system":"HIDDEN"}],"invalid":[]}"#;
    assert_eq!(
        h.ok(
            "agent ls --machine=studio",
            "GET",
            "/api/agent?machine=studio",
            "",
            agent_raw
        ),
        "{\"agents\":[{\"id\":\"general\",\"description\":\"Worker\",\"plugin\":null}],\"invalid\":[]}\n"
    );

    let plugin_raw = r#"[{"id":"vibest.claude","source":"builtin","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0,"lastError":null}]"#;
    let plugin_expected = r#"[{"id":"vibest.claude","source":"builtin","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0}]"#;
    assert_eq!(
        h.ok("plugin ls", "GET", "/api/plugin", "", plugin_raw),
        format!("{plugin_expected}\n")
    );

    let canonical = fs::canonicalize(&h.dir).expect("canonical dir");
    let enc = vibest_sock::encode_uri_component(canonical.to_str().expect("utf8"));
    let wt_rel = format!("/api/worktree?project={enc}");
    assert_eq!(
        h.ok(
            "worktree ls --project .",
            "GET",
            &wt_rel,
            "",
            r#"{"projects":[]}"#
        ),
        "{\"projects\":[]}\n"
    );
    assert_eq!(
        h.ok(
            "worktree ls --project prj_12345678",
            "GET",
            "/api/worktree?project=prj_12345678",
            "",
            r#"{"projects":[]}"#
        ),
        "{\"projects\":[]}\n"
    );
    assert_eq!(
        h.ok(
            "worktree ls --project rel/dir --machine mini",
            "GET",
            "/api/worktree?project=rel%2Fdir&machine=mini",
            "",
            r#"{"projects":[]}"#
        ),
        "{\"projects\":[]}\n"
    );
}

#[test]
fn mutating_commands_never_fall_back_on_4xx_5xx_or_disconnect_and_only_fallback_on_426_409() {
    let h = Harness::new("mutating-err", false);
    h.err(
        &["task", "create", ""],
        "422 Unprocessable Entity",
        r#"{"_tag":"InvalidTask","message":"title must not be empty"}"#,
        "InvalidTask: title must not be empty\n",
    );
    h.err(
        &["task", "update", "T-99", "--status", "done"],
        "404 Not Found",
        r#"{"_tag":"NoSuchTask","ref":"T-99"}"#,
        "NoSuchTask: no task T-99 in this project\n",
    );
    h.err(
        &["task", "update", "tsk_a", "--status", "done"],
        "409 Conflict",
        r#"{"_tag":"AmbiguousTask","prefix":"tsk_a","matches":["tsk_a1","tsk_a2"]}"#,
        "AmbiguousTask: tsk_a matches tsk_a1, tsk_a2; retry with more characters of the task id\n",
    );
    h.err(
        &["attention", "open", "Help"],
        "422 Unprocessable Entity",
        r#"{"_tag":"NotInRepository","path":"/tmp/plain"}"#,
        "NotInRepository: /tmp/plain is not inside a git repository\n",
    );
    h.err(
        &["attention", "reply", "att_1", "yes"],
        "403 Forbidden",
        r#"{"_tag":"Forbidden","method":"attention.reply","message":"user only"}"#,
        "Forbidden: user only\n",
    );
    h.err(&["attention", "reply", "att_1", "yes"], "503 Service Unavailable", r#"{"_tag":"DaemonStopping","method":"attention.reply"}"#, "DaemonStopping: vibestd is stopping to be replaced; attention.reply was not run and nothing was recorded. Run it again once vibestd is back (vibest status)\n");
    h.err(
        &["attention", "resolve", "att_9"],
        "404 Not Found",
        r#"{"_tag":"NoSuchAttention","ref":"att_9"}"#,
        "NoSuchAttention: no attention item att_9 in this project\n",
    );
    h.err(
        &["task", "create", "bad"],
        "400 Bad Request",
        "plain bad request",
        "HTTP 400: plain bad request\n",
    );

    let sock = h.dir.join("vibest.sock");
    let _ = fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).expect("bind drop socket");
    let drop_server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let _ = read_http_request(&mut stream);
    });
    let dropped = h
        .cmd()
        .args(["task", "create", "no-retry-on-reset"])
        .output()
        .expect("reset test");
    drop_server.join().expect("join drop server");
    assert_eq!(dropped.status.code(), Some(1));
    assert!(!h.sentinel.exists(), "must not retry on mid-request reset");
    assert!(!dropped.stderr.is_empty());

    let fb = Harness::new("mutating-fallback", true);
    for (status, body) in [
        ("426 Upgrade Required", r#"{"message":"upgrade"}"#),
        (
            "409 Conflict",
            r#"{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"task.create","callerProtocol":"20"}"#,
        ),
    ] {
        let (out, _) = fb.mock(&["task", "create", "hello"], status, body);
        assert!(out.status.success(), "{status} failed: {out:?}");
        assert_eq!(
            String::from_utf8_lossy(&out.stdout),
            "ARGC:3\nARG:task\nARG:create\nARG:hello\n"
        );
    }
}

#[test]
fn unreachable_daemon_and_passthrough_flags_fall_back_to_bun() {
    let h = Harness::new("fallback", true);
    let commands = [
        "task ls",
        "task get 1",
        "task create Build",
        "task update 1 --status done",
        "attention ls",
        "attention get att_1",
        "attention open Decision",
        "attention reply att_1 Approved",
        "attention resolve --all",
        "harness ls",
        "agent ls",
        "plugin ls",
        "worktree ls",
        "task ls --help",
        "task ls --status bogus",
        "task create -h",
        "task create --bogus title",
        "task update 1 --log-level debug",
        "attention ls -a",
        "attention ls --help",
        "attention reply att_1 -",
        "attention resolve -a",
        "harness ls -m mini",
        "harness ls --help",
        "agent ls -m mini",
        "plugin ls --all",
        "worktree ls -p .",
        "worktree ls --unknown",
    ];
    for cmd in commands {
        let argv: Vec<&str> = cmd.split(' ').collect();
        let out = h.cmd().args(&argv).output().expect("run passthrough");
        assert!(out.status.success(), "{argv:?} failed: {out:?}");
        let stdout = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = stdout.lines().collect();
        assert_eq!(lines[0], format!("ARGC:{}", argv.len()));
        for (idx, expected) in argv.iter().enumerate() {
            assert_eq!(lines[1 + idx], format!("ARG:{expected}"));
        }
    }
}

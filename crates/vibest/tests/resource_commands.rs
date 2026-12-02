mod common;

use std::fs;
use std::os::unix::net::UnixListener;
use std::path::PathBuf;
use std::process::Output;
use std::thread;

use common::{
    CapturedRequest, TempDir, base_command, forbid_cli_script, read_http_request, run_with_stdin,
    spawn_one_shot_server, stub_cli_script, write_executable,
};

struct ResourceHarness {
    dir: TempDir,
    stub: PathBuf,
    sentinel: PathBuf,
}

impl ResourceHarness {
    fn new(label: &str, passthrough: bool) -> Self {
        let dir = TempDir::new(label);
        let stub = dir.0.join("stub-cli");
        let sentinel = dir.0.join("cli-invoked");
        if passthrough {
            write_executable(&stub, stub_cli_script());
        } else {
            write_executable(&stub, &forbid_cli_script(&sentinel));
        }
        Self {
            dir,
            stub,
            sentinel,
        }
    }

    fn mock(
        &self,
        args: &[&str],
        status: &'static str,
        body: &'static str,
    ) -> (Output, CapturedRequest) {
        let sock = self.dir.0.join("vibest.sock");
        let _ = fs::remove_file(&sock);
        let server = spawn_one_shot_server(&sock, status, body);
        let out = base_command(&self.dir.0, &self.stub, &self.dir.0)
            .args(args)
            .output()
            .expect("run vibest");
        (out, server.join().expect("join server"))
    }
}

fn check_ok(
    h: &ResourceHarness,
    cmd: &str,
    method: &str,
    route: &str,
    body: &str,
    resp: &'static str,
) -> String {
    let args: Vec<&str> = cmd.split(' ').collect();
    let (out, req) = h.mock(&args, "200 OK", resp);
    assert!(out.status.success(), "{args:?} failed: {out:?}");
    assert_eq!((req.method.as_str(), req.route.as_str()), (method, route));
    assert_eq!(req.body, body, "cmd={cmd}");
    if !body.is_empty() {
        assert_eq!(
            req.headers.get("content-type").map(String::as_str),
            Some("application/json")
        );
    }
    assert!(!h.sentinel.exists(), "fallback ran for {cmd}");
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn check_err(
    h: &ResourceHarness,
    args: &[&str],
    status: &'static str,
    body: &'static str,
    expected: &str,
) {
    let (out, _) = h.mock(args, status, body);
    assert_eq!(out.status.code(), Some(1), "args={args:?} out={out:?}");
    assert!(!h.sentinel.exists(), "must not fall back for {args:?}");
    assert!(out.stdout.is_empty());
    assert_eq!(String::from_utf8_lossy(&out.stderr), expected);
}

#[test]
fn task_ls_get_create_update_match_http_contract_and_stdout() {
    let h = ResourceHarness::new("task", false);
    let list = r#"[{"id":"tsk_1","projectId":"prj_1","number":1,"title":"Alpha","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":1}]"#;
    let item = r#"{"id":"tsk_1","projectId":"prj_1","number":1,"title":"Alpha","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":1}"#;

    assert_eq!(
        check_ok(&h, "task ls", "GET", "/api/task", "", list),
        format!("{list}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "task ls --status in_progress",
            "GET",
            "/api/task?status=in_progress",
            "",
            "[]"
        ),
        "[]\n"
    );
    assert_eq!(
        check_ok(&h, "task get T-1", "GET", "/api/task/T-1", "", item),
        format!("{item}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "task create Ship --status in_progress --session ses_1 --artifact artifacts/plan.md",
            "POST",
            "/api/task",
            r#"{"title":"Ship","status":"in_progress","sessions":["ses_1"],"artifacts":["artifacts/plan.md"]}"#,
            item,
        ),
        format!("{item}\n")
    );
    assert_eq!(
        check_ok(
            &h,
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
    let h = ResourceHarness::new("attention", false);
    let item = r#"{"id":"att_1","projectId":"prj_1","sessionId":"ses_1","taskId":"tsk_1","summary":"Review","createdAt":1,"updatedAt":1,"resolvedAt":null}"#;
    let list = r#"[{"id":"att_1","projectId":"prj_1","sessionId":"ses_1","taskId":"tsk_1","summary":"Review","createdAt":1,"updatedAt":1,"resolvedAt":null}]"#;

    assert_eq!(
        check_ok(
            &h,
            "attention ls",
            "GET",
            "/api/attention?all=false",
            "",
            list
        ),
        format!("{list}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "attention ls --all",
            "GET",
            "/api/attention?all=true",
            "",
            list
        ),
        format!("{list}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "attention get att_1",
            "GET",
            "/api/attention/att_1",
            "",
            item
        ),
        format!("{item}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "attention open Review --task 35",
            "POST",
            "/api/attention",
            r#"{"summary":"Review","task":"35"}"#,
            item,
        ),
        format!("{item}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "attention reply att_1 Approved",
            "POST",
            "/api/attention/att_1/reply",
            r#"{"message":"Approved"}"#,
            item,
        ),
        format!("{item}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "attention resolve att_1",
            "POST",
            "/api/attention/resolve",
            r#"{"id":"att_1"}"#,
            list,
        ),
        format!("{list}\n")
    );
    assert_eq!(
        check_ok(
            &h,
            "attention resolve --all",
            "POST",
            "/api/attention/resolve",
            r#"{"all":true}"#,
            list,
        ),
        format!("{list}\n")
    );

    let blank = base_command(&h.dir.0, &h.stub, &h.dir.0)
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
fn attention_reply_reads_stdin_and_rejects_blank_stdin() {
    let h = ResourceHarness::new("attention-stdin", false);
    let item = r#"{"id":"att_1","projectId":"prj_1","summary":"Need decision","status":"answered","createdAt":1,"updatedAt":2}"#;

    let sock = h.dir.0.join("vibest.sock");
    let _ = fs::remove_file(&sock);
    let server = spawn_one_shot_server(&sock, "200 OK", item);
    let mut cmd = base_command(&h.dir.0, &h.stub, &h.dir.0);
    cmd.args(["attention", "reply", "att_1", "-"]);
    let out = run_with_stdin(&mut cmd, b"Approved from stdin");
    let req = server.join().expect("join server");

    assert!(out.status.success(), "stdin reply failed: {out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/attention/att_1/reply")
    );
    assert_eq!(req.body, r#"{"message":"Approved from stdin"}"#);
    assert_eq!(
        req.headers.get("content-type").map(String::as_str),
        Some("application/json")
    );
    assert_eq!(String::from_utf8_lossy(&out.stdout), format!("{item}\n"));
    assert!(!h.sentinel.exists());

    let mut blank_cmd = base_command(&h.dir.0, &h.stub, &h.dir.0);
    blank_cmd.args(["attention", "reply", "att_1", "-"]);
    let blank = run_with_stdin(&mut blank_cmd, b"   \n\t");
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
    let h = ResourceHarness::new("resources", false);
    let harness_raw = r#"[{"harness":"claude","binary":"claude","problem":null,"models":[{"provider":null,"model":"opus","name":"Opus","default":true}],"version":"2.0.1","minVersion":"2.0.0"},{"harness":"pi","binary":"pi","problem":"missing","models":[]}]"#;
    assert_eq!(
        check_ok(
            &h,
            "harness ls --machine mini",
            "GET",
            "/api/harness?machine=mini",
            "",
            harness_raw,
        ),
        concat!(
            r#"[{"harness":"claude","binary":"claude","available":true,"defaultModel":"opus","error":null,"version":"2.0.1","minVersion":"2.0.0"},"#,
            r#"{"harness":"pi","binary":"pi","available":false,"defaultModel":null,"error":"missing","version":null,"minVersion":null}]"#,
            "\n"
        )
    );

    let agent_raw = r#"{"agents":[{"id":"general","description":"Worker","plugin":"builtin","harness":null,"provider":null,"model":null,"mcpServers":null,"warnings":null,"system":"HIDDEN"}],"invalid":[{"id":null,"source":"/bad.md","error":"invalid frontmatter","plugin":"vibest.agent-files"}]}"#;
    assert_eq!(
        check_ok(
            &h,
            "agent ls --machine=studio",
            "GET",
            "/api/agent?machine=studio",
            "",
            agent_raw,
        ),
        "{\"agents\":[{\"id\":\"general\",\"description\":\"Worker\",\"plugin\":\"builtin\"}],\"invalid\":[{\"source\":\"/bad.md\",\"error\":\"invalid frontmatter\",\"plugin\":\"vibest.agent-files\"}]}\n"
    );

    let plugin_raw = r#"[{"id":"vibest.claude","source":"builtin","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0,"lastError":null}]"#;
    let plugin_expected = r#"[{"id":"vibest.claude","source":"builtin","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0}]"#;
    assert_eq!(
        check_ok(&h, "plugin ls", "GET", "/api/plugin", "", plugin_raw),
        format!("{plugin_expected}\n")
    );

    let canonical = fs::canonicalize(&h.dir.0).expect("canonical dir");
    let enc = vibest_sock::encode_uri_component(canonical.to_str().expect("utf8"));
    let wt_rel = format!("/api/worktree?project={enc}");
    assert_eq!(
        check_ok(
            &h,
            "worktree ls --project .",
            "GET",
            &wt_rel,
            "",
            r#"{"projects":[]}"#
        ),
        "{\"projects\":[]}\n"
    );
    assert_eq!(
        check_ok(
            &h,
            "worktree ls --project prj_12345678",
            "GET",
            "/api/worktree?project=prj_12345678",
            "",
            r#"{"projects":[]}"#,
        ),
        "{\"projects\":[]}\n"
    );
    assert_eq!(
        check_ok(
            &h,
            "worktree ls --project rel/dir --machine mini",
            "GET",
            "/api/worktree?project=rel%2Fdir&machine=mini",
            "",
            r#"{"projects":[]}"#,
        ),
        "{\"projects\":[]}\n"
    );
}

#[test]
fn mutating_commands_format_4xx_5xx_disconnect_and_protocol_mismatch_natively() {
    let h = ResourceHarness::new("mutating-err", false);
    check_err(
        &h,
        &["task", "create", ""],
        "422 Unprocessable Entity",
        r#"{"_tag":"InvalidTask","message":"title must not be empty"}"#,
        "InvalidTask: title must not be empty\n",
    );
    check_err(
        &h,
        &["task", "update", "T-99", "--status", "done"],
        "404 Not Found",
        r#"{"_tag":"NoSuchTask","ref":"T-99"}"#,
        "NoSuchTask: no task T-99 in this project\n",
    );
    check_err(
        &h,
        &["task", "update", "tsk_a", "--status", "done"],
        "409 Conflict",
        r#"{"_tag":"AmbiguousTask","prefix":"tsk_a","matches":["tsk_a1","tsk_a2"]}"#,
        "AmbiguousTask: tsk_a matches tsk_a1, tsk_a2; retry with more characters of the task id\n",
    );
    check_err(
        &h,
        &["attention", "open", "Help"],
        "422 Unprocessable Entity",
        r#"{"_tag":"NotInRepository","path":"/tmp/plain"}"#,
        "NotInRepository: /tmp/plain is not inside a git repository\n",
    );
    check_err(
        &h,
        &["attention", "reply", "att_1", "yes"],
        "403 Forbidden",
        r#"{"_tag":"Forbidden","method":"attention.reply","message":"user only"}"#,
        "Forbidden: user only\n",
    );
    check_err(
        &h,
        &["attention", "reply", "att_1", "yes"],
        "503 Service Unavailable",
        r#"{"_tag":"DaemonStopping","method":"attention.reply"}"#,
        "DaemonStopping: vibestd is stopping to be replaced; attention.reply was not run and nothing was recorded. Run it again once vibestd is back (vibest status)\n",
    );
    check_err(
        &h,
        &["attention", "resolve", "att_9"],
        "404 Not Found",
        r#"{"_tag":"NoSuchAttention","ref":"att_9"}"#,
        "NoSuchAttention: no attention item att_9 in this project\n",
    );
    check_err(
        &h,
        &["task", "create", "bad"],
        "400 Bad Request",
        "plain bad request",
        "HTTP 400: plain bad request\n",
    );

    let sock = h.dir.0.join("vibest.sock");
    let _ = fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).expect("bind drop socket");
    let drop_server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let _ = read_http_request(&mut stream);
    });
    let dropped = base_command(&h.dir.0, &h.stub, &h.dir.0)
        .args(["task", "create", "no-retry-on-reset"])
        .output()
        .expect("reset test");
    drop_server.join().expect("join drop server");
    assert_eq!(dropped.status.code(), Some(1));
    assert!(!h.sentinel.exists(), "must not retry on mid-request reset");
    assert!(!dropped.stderr.is_empty());

    for (status, body, expected_version) in [
        (
            "426 Upgrade Required",
            r#"{"message":"upgrade"}"#,
            "unknown",
        ),
        (
            "409 Conflict",
            r#"{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"task.create","callerProtocol":"20"}"#,
            "9.0.0",
        ),
    ] {
        let (out, _) = h.mock(&["task", "create", "hello"], status, body);
        assert_eq!(out.status.code(), Some(1), "{status}: {out:?}");
        assert!(out.stdout.is_empty());
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.starts_with("IncompatibleDaemon: "),
            "stderr={stderr}"
        );
        assert!(stderr.contains(expected_version), "stderr={stderr}");
        assert!(!h.sentinel.exists());
    }
}

#[test]
fn usage_errors_and_unreachable_agent_are_handled_natively() {
    let h = ResourceHarness::new("usage-and-agent", false);
    let usage_commands = [
        "task ls --status bogus",
        "task create --bogus title",
        "attention ls -a",
        "attention resolve -a",
        "harness ls -m mini",
        "agent ls -m mini",
        "plugin ls --all",
        "worktree ls -p .",
        "worktree ls --unknown",
    ];
    for cmd in usage_commands {
        let argv: Vec<&str> = cmd.split(' ').collect();
        let out = base_command(&h.dir.0, &h.stub, &h.dir.0)
            .args(&argv)
            .output()
            .expect("run native usage error");
        assert_eq!(out.status.code(), Some(2), "{argv:?}: {out:?}");
        assert!(String::from_utf8_lossy(&out.stdout).contains("USAGE\n  vibest"));
        assert!(String::from_utf8_lossy(&out.stderr).starts_with("\nERROR\n"));
        assert!(!h.sentinel.exists());
    }

    let agent_stopped = base_command(&h.dir.0, &h.stub, &h.dir.0)
        .args(["task", "ls"])
        .env("VIBEST_SESSION_ID", "ses_agent1")
        .output()
        .expect("run stopped agent task ls");
    assert_eq!(agent_stopped.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&agent_stopped.stderr)
            .starts_with("DaemonUnavailable: vibestd is unreachable on ")
    );
    assert!(!h.sentinel.exists());
}

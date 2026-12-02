mod common;

use std::fs;
use std::io::Write;
use std::os::unix::net::UnixListener;
use std::path::PathBuf;
use std::process::Output;
use std::thread;

use common::{
    CapturedRequest, TempDir, base_command, forbid_cli_script, read_http_request,
    spawn_scripted_server, write_executable,
};
use serde_json::{Value, json};

struct ApiHarness {
    dir: TempDir,
    stub: PathBuf,
    sentinel: PathBuf,
}

impl ApiHarness {
    fn new(label: &str) -> Self {
        let dir = TempDir::new(label);
        let stub = dir.0.join("stub-cli");
        let sentinel = dir.0.join("cli-invoked");
        write_executable(&stub, &forbid_cli_script(&sentinel));
        Self {
            dir,
            stub,
            sentinel,
        }
    }

    fn run_args(&self, args: &[&str], extra_env: &[(&str, &str)]) -> Output {
        let mut cmd = base_command(&self.dir.0, &self.stub, &self.dir.0);
        for (k, v) in extra_env {
            cmd.env(k, v);
        }
        cmd.args(args).output().expect("run vibest")
    }

    fn mock_call(
        &self,
        args: &[&str],
        status: &'static str,
        body: &str,
    ) -> (Output, CapturedRequest) {
        let (out, mut reqs) = self.mock_script(
            args,
            vec![
                Some(("200 OK", ping_ok(true))),
                Some((status, body.to_string())),
            ],
        );
        assert_eq!(reqs.len(), 2);
        assert_eq!(reqs[0].route, "/api/daemon/ping");
        (out, reqs.remove(1))
    }

    fn mock_script(
        &self,
        args: &[&str],
        steps: Vec<Option<(&'static str, String)>>,
    ) -> (Output, Vec<CapturedRequest>) {
        let sock = self.dir.0.join("vibest.sock");
        let _ = fs::remove_file(&sock);
        let server = spawn_scripted_server(&sock, steps);
        let out = self.run_args(args, &[]);
        (out, server.join().expect("join scripted server"))
    }
}

fn ping_ok(project_clone: bool) -> String {
    format!(
        r#"{{"protocol":{},"version":"0.0.1","capabilities":{{"projectClone":{project_clone}}}}}"#,
        vibest_api_types::PROTOCOL
    )
}

fn write_http(stream: &mut impl Write, status: &str, content_type: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(resp.as_bytes()).expect("write http");
}

#[test]
fn project_create_add_move_archive_unarchive_and_search_match_contract() {
    let h = ApiHarness::new("project-ops");
    let canonical_dir = fs::canonicalize(&h.dir.0).expect("canonical");

    for sub in ["create", "add", "move", "archive", "unarchive"] {
        let args: Vec<&str> = match sub {
            "create" => vec!["project", "create", "/tmp/c", "--from", "/a"],
            "add" => vec!["project", "add"],
            "move" => vec!["project", "move", "/old"],
            "archive" => vec!["project", "archive"],
            "unarchive" => vec!["project", "unarchive", "prj_12345678"],
            _ => unreachable!(),
        };
        let out = h.run_args(&args, &[("VIBEST_SESSION_ID", "ses_agent1")]);
        assert_eq!(out.status.code(), Some(1));
        assert!(String::from_utf8_lossy(&out.stderr).starts_with(&format!(
            "Forbidden: an agent may not run vibest project {sub};"
        )));
    }

    let create_resp = r#"{"directory":"/tmp/combo","folders":[{"name":"app","source":"/src/app","path":"/tmp/combo/app","branch":"main","origin":null,"uncommitted":[" M a.ts","?? b.ts"]}]}"#;
    let (out, req) = h.mock_call(
        &["project", "create", "/tmp/combo", "--from", "/src/app"],
        "200 OK",
        create_resp,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/project/create")
    );
    assert_eq!(
        req.body,
        r#"{"directory":"/tmp/combo","from":["/src/app"]}"#
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "warning: /src/app: uncommitted changes were not copied:\n   M a.ts\n  ?? b.ts\n"
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"directory\":\"/tmp/combo\",\"folders\":[{\"name\":\"app\",\"source\":\"/src/app\",\"path\":\"/tmp/combo/app\",\"branch\":\"main\",\"uncommitted\":[\" M a.ts\",\"?? b.ts\"]}]}\n"
    );

    let (out, req) = h.mock_call(
        &["project", "add", "sub/repo"],
        "200 OK",
        r#"{"projectId":"prj_12345678","directory":"/x"}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/project/open")
    );
    assert_eq!(req.body, "{}");
    assert_eq!(
        req.headers.get("vibest-repository").map(String::as_str),
        Some(format!("{}/sub/repo", canonical_dir.display()).as_str())
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"projectId\":\"prj_12345678\",\"directory\":\"/x\"}\n"
    );

    let (out, req) = h.mock_call(
        &["project", "move", "old-repo"],
        "200 OK",
        r#"{"projectId":"prj_12345678","directory":"/new","from":"/old","repaired":[],"manual":["git worktree repair /ext"]}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/project/move")
    );
    let move_body: Value = serde_json::from_str(&req.body).expect("move body");
    assert_eq!(
        move_body["from"],
        format!("{}/old-repo", canonical_dir.display())
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "a worktree of yours still names the old place; to repair it, run: git worktree repair /ext\n"
    );

    let (out, req) = h.mock_call(
        &["project", "archive", "prj_12345678", "--force"],
        "200 OK",
        r#"{"id":"prj_12345678","archivedSessions":[],"keptWorktrees":["/wt/dirty"],"pausedAutomations":[]}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/project/archive")
    );
    assert_eq!(req.body, r#"{"project":"prj_12345678","force":true}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "kept /wt/dirty: it has changes; remove it yourself once you no longer need them\n"
    );

    let (out, req) = h.mock_call(
        &["project", "unarchive", "prj_12345678"],
        "200 OK",
        r#"{"id":"prj_12345678","directory":"/repo"}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/project/unarchive")
    );
    assert_eq!(req.body, r#"{"project":"prj_12345678"}"#);

    let (out, req) = h.mock_call(
        &["project", "search", "hello world", "--kind", "memories"],
        "200 OK",
        r#"["memories/a.md:1: hello world"]"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(req.method, "GET");
    assert_eq!(
        req.route,
        "/api/project/search?query=hello+world&kind=memories"
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"hits\":[\"memories/a.md:1: hello world\"]}\n"
    );
    assert!(!h.sentinel.exists());
}

#[test]
fn project_clone_streams_sse_progress_and_handles_capability_and_failures() {
    let h = ApiHarness::new("project-clone");

    let (no_cap, reqs) = h.mock_script(
        &["project", "clone", "https://example.com/repo.git"],
        vec![Some(("200 OK", ping_ok(false)))],
    );
    assert_eq!(no_cap.status.code(), Some(1));
    assert_eq!(reqs.len(), 1);
    assert_eq!(
        String::from_utf8_lossy(&no_cap.stderr),
        "ProjectCloneFailed: this vibestd does not clone projects; run vibest update\n"
    );

    let sock = h.dir.0.join("vibest.sock");
    let _ = fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).expect("bind clone sse");
    let server = thread::spawn(move || {
        let (mut s1, _) = listener.accept().expect("accept ping");
        let _ = read_http_request(&mut s1);
        write_http(&mut s1, "200 OK", "application/json", &ping_ok(true));

        let (mut s2, _) = listener.accept().expect("accept clone");
        let clone_req = read_http_request(&mut s2);
        let sse = concat!(
            "data: {\"progress\":\"Cloning into 'repo'...\"}\n\n",
            "data: {\"progress\":\"Receiving objects: 100%\"}\n\n",
            "data: {\"projectId\":\"prj_clone1234\",\"directory\":\"/code/repo\"}\n\n",
        );
        write_http(&mut s2, "200 OK", "text/event-stream", sse);
        clone_req
    });

    let out = h.run_args(
        &[
            "project",
            "clone",
            "https://example.com/repo.git",
            "--machine",
            "mini",
            "--dir",
            "custom",
        ],
        &[],
    );
    let clone_req = server.join().expect("join clone sse");
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (clone_req.method.as_str(), clone_req.route.as_str()),
        ("POST", "/api/project/clone")
    );
    assert_eq!(
        clone_req.body,
        r#"{"url":"https://example.com/repo.git","directory":"custom","machine":"mini"}"#
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "Cloning into 'repo'...\nReceiving objects: 100%\n"
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"projectId\":\"prj_clone1234\",\"directory\":\"/code/repo\",\"machine\":\"mini\"}\n"
    );

    let _ = fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).expect("bind clone fail sse");
    let server = thread::spawn(move || {
        let (mut s1, _) = listener.accept().expect("accept ping");
        let _ = read_http_request(&mut s1);
        write_http(&mut s1, "200 OK", "application/json", &ping_ok(true));

        let (mut s2, _) = listener.accept().expect("accept clone fail");
        let _ = read_http_request(&mut s2);
        let sse = concat!(
            "data: {\"progress\":\"Cloning...\"}\n\n",
            "event: effect/http-api/stream/failure\n",
            "data: {\"_tag\":\"ProjectCloneFailed\",\"message\":\"target not empty\"}\n\n",
        );
        write_http(&mut s2, "200 OK", "text/event-stream", sse);
    });

    let fail_out = h.run_args(&["project", "clone", "https://example.com/repo.git"], &[]);
    server.join().expect("join fail sse");
    assert_eq!(fail_out.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&fail_out.stderr),
        "Cloning...\nProjectCloneFailed: target not empty\n"
    );
    assert!(!h.sentinel.exists());
}

#[test]
fn mcp_ops_and_auth_commands_match_contract() {
    let h = ApiHarness::new("mcp-ops");

    let (out, req) = h.mock_call(
        &["mcp", "add", "fs", "--cwd", "/work", "--", "npx", "-y", "srv"],
        "200 OK",
        r#"{"name":"fs","type":"local","exposure":"skill","status":{"status":"pending"},"title":null,"toolCount":0,"command":["npx","-y","srv"]}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("PUT", "/api/mcp/fs")
    );
    let add_body: Value = serde_json::from_str(&req.body).expect("add body");
    assert_eq!(add_body["type"], "local");
    assert_eq!(add_body["command"], json!(["npx", "-y", "srv"]));
    assert_eq!(add_body["cwd"], "/work");
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"name\":\"fs\",\"type\":\"local\",\"exposure\":\"skill\",\"status\":{\"status\":\"pending\"},\"toolCount\":0,\"command\":[\"npx\",\"-y\",\"srv\"]}\n"
    );

    let (out, req) = h.mock_call(&["mcp", "search", "read"], "200 OK", "[]");
    assert!(out.status.success(), "{out:?}");
    assert!(req.route.starts_with("/api/mcp/search?q=read&directory="));
    assert_eq!(String::from_utf8_lossy(&out.stdout), "[]\n");

    let (out, req) = h.mock_call(
        &["mcp", "read", "fs", "skill://fs/doc"],
        "200 OK",
        r#"{"uri":"skill://fs/doc","contents":[{"uri":"skill://fs/doc","mimeType":"text/markdown","text":"hi","blob":null}],"truncated":null}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/mcp/fs/resources/read")
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"uri\":\"skill://fs/doc\",\"contents\":[{\"uri\":\"skill://fs/doc\",\"mimeType\":\"text/markdown\",\"text\":\"hi\"}]}\n"
    );

    let (out, req) = h.mock_call(
        &["mcp", "call", "fs.read_file", r#"{"path":"a"}"#],
        "200 OK",
        r#"{"isError":false,"content":[{"type":"text","text":"ok"}],"truncated":null}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/mcp/fs/tools/read_file/call")
    );
    let call_body: Value = serde_json::from_str(&req.body).expect("call body");
    assert_eq!(call_body["arguments"]["path"], "a");

    let script_path = h.dir.0.join("script.js");
    fs::write(&script_path, "return input.n + 1;").expect("write script");
    let (out, req) = h.mock_call(
        &[
            "mcp",
            "exec",
            "--file",
            script_path.to_str().expect("utf8"),
            "--input",
            r#"{"n":41}"#,
            "--server",
            "fs",
            "--timeout",
            "5000",
        ],
        "200 OK",
        r#"{"ok":true,"value":42,"logs":[],"calls":[],"storeWrites":{"set":{},"delete":[]}}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/codemode/execute")
    );
    let exec_body: Value = serde_json::from_str(&req.body).expect("exec body");
    assert_eq!(exec_body["code"], "return input.n + 1;");
    assert_eq!(exec_body["bindings"]["input"]["n"], 41);
    assert_eq!(exec_body["servers"], json!(["fs"]));
    assert_eq!(exec_body["limits"]["timeoutMs"], 5000);

    let (out, req) = h.mock_call(
        &["mcp", "auth", "start", "gh"],
        "200 OK",
        r#"{"server":"gh","authorizationUrl":"https://auth.example","state":"s1","expiresAt":1700000000000,"callbackUrl":null}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/mcp/gh/auth/start")
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"server\":\"gh\",\"authorizationUrl\":\"https://auth.example\",\"state\":\"s1\",\"expiresAt\":1700000000000}\n"
    );

    let (out, req) = h.mock_call(
        &["mcp", "auth", "complete", "gh", "code_1", "--state", "s1"],
        "200 OK",
        r#"{"server":"gh","authenticated":true,"scope":"read","expiresAt":null}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/mcp/gh/auth/complete")
    );
    assert_eq!(req.body, r#"{"redirectUrlOrCode":"code_1","state":"s1"}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"server\":\"gh\",\"authenticated\":true,\"scope\":\"read\"}\n"
    );

    let (out, req) = h.mock_call(
        &[
            "mcp",
            "auth",
            "set-token",
            "gh",
            "tok_1",
            "--refresh-token",
            "ref_1",
            "--scope",
            "repo",
        ],
        "200 OK",
        r#"{"server":"gh","authenticated":true,"scope":"repo"}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/mcp/gh/auth/token")
    );
    assert_eq!(
        req.body,
        r#"{"accessToken":"tok_1","refreshToken":"ref_1","scope":"repo"}"#
    );

    let (out, req) = h.mock_call(&["mcp", "auth", "logout", "gh"], "204 No Content", "");
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("DELETE", "/api/mcp/gh/auth")
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"loggedOut\":\"gh\"}\n"
    );
    assert!(!h.sentinel.exists());
}

#[test]
fn automation_create_get_run_now_and_machine_add_match_contract() {
    let h = ApiHarness::new("auto-machine");
    let item = r#"{"id":"aut_1","name":"job","projectId":"prj_1","directory":"/tmp","trigger":{"type":"every","every":"1h"},"tz":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"active","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}"#;

    let (out, req) = h.mock_call(
        &[
            "automation",
            "create",
            "job",
            "--every",
            "1h",
            "--prompt",
            "hi",
            "--agent",
            "general",
        ],
        "200 OK",
        item,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/automation")
    );
    let body: Value = serde_json::from_str(&req.body).expect("auto body");
    assert_eq!(body["name"], "job");
    assert_eq!(body["trigger"]["type"], "every");
    assert_eq!(body["action"]["type"], "prompt");
    assert_eq!(body["action"]["to"]["agent"], "general");
    assert_eq!(String::from_utf8_lossy(&out.stdout), format!("{item}\n"));

    let (out, req) = h.mock_call(&["automation", "get", "aut_1"], "200 OK", item);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("GET", "/api/automation/aut_1")
    );
    assert_eq!(String::from_utf8_lossy(&out.stdout), format!("{item}\n"));

    let (out, req) = h.mock_call(&["automation", "run-now", "aut_1"], "200 OK", item);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/automation/aut_1/run-now")
    );
    assert_eq!(String::from_utf8_lossy(&out.stdout), format!("{item}\n"));

    let forbidden = h.run_args(
        &["machine", "add", "mini", "user@host"],
        &[("VIBEST_SESSION_ID", "ses_agent1")],
    );
    assert_eq!(forbidden.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&forbidden.stderr)
            .starts_with("Forbidden: an agent may not run vibest machine add;")
    );

    let (out, req) = h.mock_call(
        &["machine", "add", "mini", "user@host"],
        "200 OK",
        r#"{"name":"mini","id":"abcdef1234567890","vibestd":"0.2.0","version":"0.2.0","notes":[{"plugin":null,"message":"ok","fix":null},{"plugin":"vibest.hc","message":"warn","fix":"run hc"}]}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/machine")
    );
    assert_eq!(req.body, r#"{"name":"mini","target":"user@host"}"#);
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "added mini: vibestd 0.2.0 (abcdef12), vibest 0.2.0; connected\nnote: ok\nnote (vibest.hc): warn; fix: run hc\n"
    );

    let (already, _) = h.mock_call(
        &["machine", "add", "mini2", "user@host"],
        "409 Conflict",
        r#"{"_tag":"AlreadyAdded","machine":"mini","id":"abcdef1234567890"}"#,
    );
    assert_eq!(already.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&already.stderr),
        "AlreadyAdded: this is the vibestd already added as mini (abcdef12); use that name\n"
    );
    assert!(!h.sentinel.exists());
}

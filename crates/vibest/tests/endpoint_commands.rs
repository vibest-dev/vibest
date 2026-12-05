mod common;

use common::{
    CapturedRequest, TempDir, base_command, forbid_cli_script, is_uuid_v4, ping_body,
    run_with_stdin, spawn_scripted_server, write_executable,
};
use serde_json::{Value, json};

struct Called {
    status: Option<i32>,
    stdout: String,
    stderr: String,
    requests: Vec<CapturedRequest>,
}

fn call(
    args: &[&str],
    answers: Vec<Option<(&'static str, String)>>,
    stdin: Option<&[u8]>,
) -> Called {
    let dir = TempDir::new("endpoint");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("server-started");
    let stub = dir.0.join("stub-server");
    write_executable(&stub, &forbid_cli_script(&sentinel));
    let server = spawn_scripted_server(&sock, answers);
    let mut command = base_command(&dir.0, &stub, &dir.0);
    command.args(args);
    let out = match stdin {
        Some(bytes) => run_with_stdin(&mut command, bytes),
        None => command.output().expect("run vibest"),
    };
    assert!(!sentinel.exists(), "{args:?} started a server");
    Called {
        status: out.status.code(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        requests: server.join().expect("join server"),
    }
}

fn answered(body: &str) -> Vec<Option<(&'static str, String)>> {
    vec![Some(("200 OK", body.to_string()))]
}

fn pinged(body: &str) -> Vec<Option<(&'static str, String)>> {
    vec![
        Some(("200 OK", ping_body(true))),
        Some(("200 OK", body.to_string())),
    ]
}

fn body_of(request: &CapturedRequest) -> Value {
    if request.body.is_empty() {
        return Value::Null;
    }
    serde_json::from_str(&request.body).expect("request body is JSON")
}

#[test]
fn generated_commands_send_the_request_their_flags_describe() {
    let cases: Vec<(&[&str], &str, &str, Value)> = vec![
        (&["ls"], "GET", "/api/session?stopped=false", Value::Null),
        (
            &["ls", "-a"],
            "GET",
            "/api/session?stopped=true",
            Value::Null,
        ),
        (
            &["ls", "--issue", "I-2"],
            "GET",
            "/api/session?stopped=false&issue=I-2",
            Value::Null,
        ),
        (
            &["result", "ses_a"],
            "GET",
            "/api/session/ses_a",
            Value::Null,
        ),
        (
            &["interrupt", "ses_1"],
            "POST",
            "/api/session/ses_1/interrupt",
            Value::Null,
        ),
        (
            &["archive", "--keep-worktree", "ses_3"],
            "POST",
            "/api/session/ses_3/archive",
            json!({"keepWorktree": true}),
        ),
        (
            &["handoff", "ses_4", "--harness", "pi"],
            "POST",
            "/api/session/ses_4/handoff",
            json!({"harness": "pi"}),
        ),
        (
            &[
                "issue",
                "create",
                "Ship login",
                "--status",
                "backlog",
                "--session",
                "ses_1",
            ],
            "POST",
            "/api/issue",
            json!({"title": "Ship login", "status": "backlog", "sessions": ["ses_1"], "artifacts": []}),
        ),
        (
            &[
                "issue",
                "update",
                "I-1",
                "--add-artifact",
                "artifacts/plan.md",
            ],
            "PATCH",
            "/api/issue/I-1",
            json!({
                "addSessions": [],
                "removeSessions": [],
                "addArtifacts": ["artifacts/plan.md"],
                "removeArtifacts": []
            }),
        ),
        (
            &["issue", "ls", "--status", "todo"],
            "GET",
            "/api/issue?status=todo",
            Value::Null,
        ),
        (
            &["attention", "resolve", "--all"],
            "POST",
            "/api/attention/resolve",
            json!({"all": true}),
        ),
        (
            &["automation", "ls", "--session", "ses_9"],
            "GET",
            "/api/automation?sessionId=ses_9",
            Value::Null,
        ),
        (
            &["automation", "run-now", "aut_1"],
            "POST",
            "/api/automation/aut_1/run-now",
            Value::Null,
        ),
    ];
    for (args, method, route, body) in cases {
        let preflight = args.first() == Some(&"automation") && args.get(1) == Some(&"run-now");
        let (reply, printed) = match args {
            ["ls", ..] => (r#"{"sessions":[]}"#, r#"{"sessions":[]}"#),
            ["result", ..] => (r#"{"name":"n"}"#, r#"{"title":"n"}"#),
            ["issue" | "automation" | "attention", "ls", ..] | ["attention", "resolve", ..] => {
                ("[]", "[]")
            }
            _ => (r#"{"ok":true}"#, r#"{"ok":true}"#),
        };
        let answers = if preflight {
            pinged(reply)
        } else {
            answered(reply)
        };
        let called = call(args, answers, None);
        assert_eq!(called.status, Some(0), "{args:?}: {}", called.stderr);
        let request = called.requests.last().expect("a request");
        assert_eq!(
            called.requests.len(),
            1 + usize::from(preflight),
            "{args:?}"
        );
        if preflight {
            assert_eq!(called.requests[0].route, "/api/daemon/ping");
        }
        assert_eq!(
            (request.method.as_str(), request.route.as_str()),
            (method, route),
            "{args:?}"
        );
        assert_eq!(body_of(request), body, "{args:?}");
        assert_eq!(called.stdout, format!("{printed}\n"), "{args:?}");
    }
}

#[test]
fn session_listings_show_the_session_name_as_title() {
    let listed = call(
        &["ls"],
        answered(r#"{"sessions":[{"id":"ses_1","name":"Build feature"}],"machines":[]}"#),
        None,
    );
    assert_eq!(
        listed.stdout,
        "{\"sessions\":[{\"title\":\"Build feature\",\"id\":\"ses_1\"}],\"machines\":[]}\n"
    );
    let one = call(
        &["result", "ses_1"],
        answered(r#"{"id":"ses_1","name":"Fix","reply":null}"#),
        None,
    );
    assert_eq!(
        one.stdout,
        "{\"title\":\"Fix\",\"id\":\"ses_1\",\"reply\":null}\n"
    );
}

#[test]
fn peek_prints_the_terminal_text_and_notes_where_it_is() {
    let called = call(
        &["peek", "ses_9", "-n", "40"],
        answered(r#"{"text":"line one","terminal":{"target":{"pane":"p1"}},"view":"hidden"}"#),
        None,
    );
    assert_eq!(called.requests[0].route, "/api/session/ses_9/peek?lines=40");
    assert_eq!(called.stdout, "line one\n");
    assert_eq!(called.stderr, "terminal here: p1\nnot shown here: hidden\n");
}

#[test]
fn send_reads_stdin_and_refuses_an_empty_message() {
    let sent = call(
        &["send", "ses_1", "-"],
        pinged(r#"{"id":"ses_1"}"#),
        Some(b"from stdin"),
    );
    assert_eq!(sent.status, Some(0), "{}", sent.stderr);
    let body = body_of(&sent.requests[1]);
    assert_eq!(body["message"], "from stdin");
    assert!(body["request"].as_str().is_some_and(is_uuid_v4));
    assert_eq!(sent.stdout, "{\"id\":\"ses_1\",\"queued\":true}\n");

    let dir = TempDir::new("empty-send");
    let stub = dir.0.join("stub-server");
    write_executable(&stub, &forbid_cli_script(&dir.0.join("started")));
    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["send", "ses_1", "   "])
        .output()
        .expect("run send");
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "EmptyInput: the message is empty\n"
    );
}

#[test]
fn server_errors_and_protocol_mismatches_reach_stderr() {
    let missing = call(
        &["result", "ses_x"],
        vec![Some((
            "404 Not Found",
            r#"{"_tag":"NoSuchSession","id":"ses_x"}"#.to_string(),
        ))],
        None,
    );
    assert_eq!(missing.status, Some(1));
    assert!(
        missing.stderr.starts_with("NoSuchSession"),
        "{}",
        missing.stderr
    );

    let newer = call(
        &["send", "ses_1", "hi"],
        vec![Some((
            "200 OK",
            r#"{"protocol":999,"version":"9.0.0"}"#.to_string(),
        ))],
        None,
    );
    assert_eq!(newer.status, Some(1));
    assert!(
        newer.stderr.starts_with("IncompatibleServer: "),
        "{}",
        newer.stderr
    );
    assert!(newer.stderr.contains("vibest update"), "{}", newer.stderr);
}

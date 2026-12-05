mod common;

use std::fs;
use std::io::ErrorKind;
use std::os::unix::net::UnixListener;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use common::{TempDir, read_http_request, write_json_response};

const FIXTURE: &str = "tests/argv_parity.jsonl";

const ROUTES: &[(&str, &str, &str)] = &[
    ("GET", "/api/daemon/ping", "PING"),
    (
        "GET",
        "/api/session",
        r#"{"sessions":[{"id":"ses_1","name":"Build","agent":"general","status":"idle","task":"do it","reply":"done","harness":"pi","machine":null}],"machines":[{"name":"mini","state":"connected","id":null}]}"#,
    ),
    (
        "GET",
        "/api/session/ses_pane/peek",
        r#"{"text":"one","terminal":{"machine":null,"target":{"pane":"%42"}},"view":null}"#,
    ),
    (
        "POST",
        "/api/session/ses_m/send",
        r#"{"id":"ses_1","machine":"mini"}"#,
    ),
    (
        "GET",
        "/api/session/*/peek",
        r#"{"text":"line one\nline two","terminal":{"machine":null,"target":{"pane":"p1","runtime":"herdr"}},"view":"tab 2"}"#,
    ),
    (
        "GET",
        "/api/session/*",
        r#"{"id":"ses_1","name":"Build","agent":"general","status":"idle","task":"do it","reply":"done","harness":"pi","machine":null}"#,
    ),
    (
        "POST",
        "/api/session/run",
        r#"{"id":"ses_2","harness":"pi","runtime":"herdr","machine":null,"notes":[{"message":"note"}]}"#,
    ),
    ("POST", "/api/session/*/send", r#"{"id":"ses_1"}"#),
    (
        "POST",
        "/api/session/*/interrupt",
        r#"{"id":"ses_1","message":"done"}"#,
    ),
    (
        "POST",
        "/api/session/*/stop",
        r#"{"id":"ses_1","message":"done"}"#,
    ),
    (
        "POST",
        "/api/session/*/handoff",
        r#"{"id":"ses_1","harness":"pi","runtime":"herdr"}"#,
    ),
    ("POST", "/api/session/*/archive", "null"),
    (
        "POST",
        "/api/session/link",
        r#"{"edges":[{"from":{"id":"ses_1","machine":null},"to":{"id":"ses_2","machine":"mini"}}]}"#,
    ),
    (
        "POST",
        "/api/session/unlink",
        r#"{"edges":[{"from":{"id":"ses_1","machine":null},"to":{"id":"ses_2","machine":"mini"}}]}"#,
    ),
    (
        "GET",
        "/api/issue",
        r#"[{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}]"#,
    ),
    (
        "GET",
        "/api/issue/*",
        r#"{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[{"id":"ses_1","name":"Build"}],"artifacts":[],"createdAt":1,"updatedAt":2}"#,
    ),
    (
        "POST",
        "/api/issue",
        r#"{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}"#,
    ),
    (
        "PATCH",
        "/api/issue/*",
        r#"{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}"#,
    ),
    (
        "GET",
        "/api/attention",
        r#"[{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}]"#,
    ),
    (
        "POST",
        "/api/attention/resolve",
        r#"[{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}]"#,
    ),
    (
        "POST",
        "/api/attention/*/reply",
        r#"{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}"#,
    ),
    (
        "POST",
        "/api/attention",
        r#"{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}"#,
    ),
    (
        "GET",
        "/api/automation",
        r#"[{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}]"#,
    ),
    (
        "GET",
        "/api/automation/*",
        r#"{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}"#,
    ),
    (
        "POST",
        "/api/automation/*/run-now",
        r#"{"executionId":"exe_1"}"#,
    ),
    (
        "POST",
        "/api/automation/*/*",
        r#"{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}"#,
    ),
    (
        "POST",
        "/api/automation",
        r#"{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}"#,
    ),
    (
        "PATCH",
        "/api/automation/*",
        r#"{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}"#,
    ),
    ("DELETE", "/api/automation/*", "null"),
    (
        "GET",
        "/api/project",
        r#"{"projects":[{"id":"prj_1","name":"shop","directory":"/tmp/shop","repositories":[]}]}"#,
    ),
    (
        "GET",
        "/api/harness",
        r#"{"harnesses":[{"name":"pi","binary":"/bin/pi","available":true,"model":null}]}"#,
    ),
    (
        "GET",
        "/api/harness/*/models",
        r#"{"models":[{"provider":"p","id":"m"}]}"#,
    ),
    (
        "GET",
        "/api/agent",
        r#"{"agents":[{"name":"general","description":"d"}]}"#,
    ),
    (
        "GET",
        "/api/machine",
        r#"{"machines":[{"name":"mini","target":"mini.local","state":"connected","id":"m1"}]}"#,
    ),
    (
        "GET",
        "/api/mcp",
        r#"[{"name":"fs","description":null,"status":{"state":"connected","error":null}}]"#,
    ),
    (
        "GET",
        "/api/mcp/tools",
        r#"[{"server":"fs","name":"read","description":"r","inputSchema":null}]"#,
    ),
    (
        "GET",
        "/api/mcp/fs/skills",
        r#"[{"name":"s","frontmatter":{"description":null},"resources":[{"uri":"u","mimeType":null}]}]"#,
    ),
    (
        "GET",
        "/api/mcp/fs/events",
        r#"[{"name":"e","description":null}]"#,
    ),
    (
        "GET",
        "/api/mcp/fs/tools/read",
        r#"{"server":"fs","name":"read","description":null}"#,
    ),
    (
        "GET",
        "/api/secret",
        r#"{"secrets":[{"name":"TOKEN","description":"d"}]}"#,
    ),
    ("GET", "*", "{}"),
    ("*", "*", r#"{"ok":true}"#),
];

fn matches(pattern: &str, path: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    let want: Vec<&str> = pattern.split('/').collect();
    let got: Vec<&str> = path.split('/').collect();
    want.len() == got.len() && want.iter().zip(&got).all(|(w, g)| *w == "*" || w == g)
}

fn answer(method: &str, route: &str, version: &str, reply: Option<&str>) -> String {
    let path = route.split('?').next().unwrap_or(route);
    let body = ROUTES
        .iter()
        .find(|(m, pattern, _)| (*m == "*" || *m == method) && matches(pattern, path))
        .map_or("{}", |(_, _, body)| body);
    if let Some(reply) = reply.filter(|_| body != "PING") {
        return reply.to_string();
    }
    if body == "PING" {
        return json!({"protocol": vibest_api::types::PROTOCOL, "version": version, "pid": 4242, "instance": "inst_1", "capabilities": {"http": true, "requests": true, "watch": true, "remoteWatch": true, "events": true, "projects": true, "projectClone": true, "load": true, "agents": true, "worktrees": true, "stop": true, "mcp": true, "codemode": true, "automation": true, "harnessSetup": true}, "command": ["/bin/vibestd"]}).to_string();
    }
    body.to_string()
}

fn serve(socket: &Path, version: String, case: &Value) -> Arc<Mutex<Vec<Value>>> {
    let reply = case["reply"].as_str().map(str::to_string);
    let ping = &case["ping"];
    let ping_status = ping["status"].as_str().unwrap_or("200 OK").to_string();
    let ping_body = ping["body"].as_str().unwrap_or_default().to_string();
    let mut ping_failures = ping["failures"].as_u64().unwrap_or(0);
    let listener = UnixListener::bind(socket).expect("bind");
    listener.set_nonblocking(true).expect("nonblocking");
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    let socket = socket.to_path_buf();
    thread::spawn(move || {
        while socket.exists() {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    stream.set_nonblocking(false).expect("blocking");
                    let request = read_http_request(&mut stream);
                    let failing_ping = request.route == "/api/daemon/ping" && ping_failures > 0;
                    log.lock().expect("log").push(json!([
                        request.method,
                        request.route,
                        request.body
                    ]));
                    if failing_ping {
                        ping_failures -= 1;
                        write_json_response(&mut stream, &ping_status, &ping_body);
                        continue;
                    }
                    let reply = answer(&request.method, &request.route, &version, reply.as_deref());
                    write_json_response(&mut stream, "200 OK", &reply);
                }
                Err(error) if error.kind() == ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(5))
                }
                Err(_) => break,
            }
        }
    });
    seen
}

fn normalize(text: &str, root: &Path, version: &str) -> String {
    let real = fs::canonicalize(root).expect("canonical root");
    let mut out = text.replace(version, "$VERSION");
    let bins = std::env::var("VIBEST_PARITY_BIN")
        .into_iter()
        .chain([common::BIN.to_string()]);
    for bin in bins {
        if let Ok(real) = fs::canonicalize(&bin) {
            out = out.replace(real.to_str().expect("utf8 bin"), "$BIN");
        }
        out = out.replace(&bin, "$BIN");
    }
    for dir in [real.as_path(), root] {
        let raw = dir.to_str().expect("utf8 root");
        out = out
            .replace(&vibest_api::encode_uri_component(raw), "$EROOT")
            .replace(raw, "$ROOT");
    }
    out
}

fn run_case(bin: &str, version: &str, argv: &[String], case: &Value) -> Value {
    let root = TempDir::new("parity");
    let home = root.0.join("home");
    let repo = root.0.join("repo");
    fs::create_dir_all(&home).expect("home");
    fs::create_dir_all(&repo).expect("repo");
    let socket = home.join("vibest.sock");
    let seen = serve(&socket, version.to_string(), case);
    let mut command = Command::new(bin);
    command
        .args(argv)
        .current_dir(&repo)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", &root.0)
        .env("VIBEST_HOME", &home)
        .env("VIBEST_SERVER_EXEC", "/usr/bin/false")
        .env("TERM", "dumb")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null());
    if case["agent"] == true {
        command.env("VIBEST_SESSION_ID", "ses_caller");
    }
    let output = command.output().expect("run vibest");
    let _ = fs::remove_file(&socket);
    let requests = seen.lock().expect("log").clone();
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    let value = json!({
        "code": output.status.code(),
        "stdout": stdout,
        "stderr": stderr,
        "requests": requests,
    });
    let mut value: Value = serde_json::from_str(&normalize(&value.to_string(), &root.0, version))
        .expect("normalized json");
    for request in value["requests"].as_array_mut().into_iter().flatten() {
        let Ok(Value::Object(mut body)) =
            serde_json::from_str::<Value>(request[2].as_str().unwrap_or_default())
        else {
            continue;
        };
        let uuid = body
            .get("request")
            .is_some_and(|id| id.as_str().is_some_and(|id| id.len() == 36));
        if uuid {
            body.insert("request".to_string(), json!("<uuid>"));
        }
        let host_env = match body.get_mut("callerEnv") {
            Some(Value::Object(env)) => env.remove("__CF_USER_TEXT_ENCODING").is_some(),
            _ => false,
        };
        if uuid || host_env {
            request[2] = json!(Value::Object(body).to_string());
        }
    }
    value
}

fn free_text(case: &Value, stream: &str) -> bool {
    let text = case[stream].as_str().unwrap_or_default();
    text.contains("USAGE")
        || text.contains("ERROR")
        || text.contains("completion")
        || text.contains("invalid command arguments")
}

fn usage_path(text: &str) -> Option<String> {
    Some(command_path(text.split_once("USAGE\n")?.1.lines().next()?))
}

fn command_path(line: &str) -> String {
    line.split_whitespace()
        .take_while(|word| !word.starts_with(['[', '<', '-']))
        .collect::<Vec<_>>()
        .join(" ")
}

fn shows_usage(actual: &Value, path: &str) -> bool {
    ["stdout", "stderr"]
        .iter()
        .flat_map(|stream| actual[*stream].as_str().unwrap_or_default().lines())
        .filter_map(|line| line.strip_prefix("Usage: "))
        .any(|line| command_path(line) == path)
}

#[test]
fn usage_check_needs_the_whole_command_path() {
    let leaf = json!({ "stdout": "", "stderr": "error: x\n\nUsage: vibest ls [OPTIONS]\n" });
    let root =
        json!({ "stdout": "Usage: vibest [OPTIONS]\n       vibest <COMMAND>\n", "stderr": "" });
    assert!(shows_usage(&leaf, "vibest ls"));
    assert!(!shows_usage(&leaf, "vibest"));
    assert!(!shows_usage(&leaf, "vibest l"));
    assert!(shows_usage(&root, "vibest"));
    assert!(!shows_usage(&root, "vibest ls"));
}

#[test]
fn removed_unit_test_argv_keep_their_behaviour() {
    let bin = std::env::var("VIBEST_PARITY_BIN").unwrap_or_else(|_| common::BIN.to_string());
    let version = String::from_utf8(
        Command::new(&bin)
            .arg("--version")
            .output()
            .expect("version")
            .stdout,
    )
    .expect("utf8 version")
    .trim()
    .trim_start_matches("vibest v")
    .to_string();
    let text = fs::read_to_string(FIXTURE).expect("fixture");
    let mut recorded = Vec::new();
    let mut failures = Vec::new();
    for line in text.lines().filter(|line| !line.trim().is_empty()) {
        let mut case: Value = serde_json::from_str(line).expect("fixture line");
        let argv: Vec<String> = serde_json::from_value(case["argv"].clone()).expect("argv");
        let actual = run_case(&bin, &version, &argv, &case);
        if std::env::var_os("VIBEST_PARITY_RECORD").is_some() {
            for key in ["code", "stdout", "stderr", "requests"] {
                case[key] = actual[key].clone();
            }
            for stream in ["stdout", "stderr"] {
                if free_text(&case, stream) {
                    let text = case[stream].as_str().unwrap_or_default();
                    case[stream] = match usage_path(text) {
                        Some(path) => json!({ "usage": path }),
                        None => json!(!text.is_empty()),
                    };
                }
            }
            recorded.push(case.to_string());
            continue;
        }
        let mut differences = Vec::new();
        for key in ["code", "requests"] {
            if case[key] != actual[key] {
                differences.push(format!("{key}: want {} got {}", case[key], actual[key]));
            }
        }
        for stream in ["stdout", "stderr"] {
            let got = actual[stream].as_str().unwrap_or_default();
            let same = match &case[stream] {
                Value::Bool(present) => *present == !got.is_empty(),
                Value::Object(usage) => {
                    shows_usage(&actual, usage["usage"].as_str().unwrap_or_default())
                }
                want => want.as_str() == Some(got),
            };
            if !same {
                differences.push(format!("{stream}: want {} got {got:?}", case[stream]));
            }
        }
        if !differences.is_empty() {
            failures.push(format!(
                "{} ({:?}):\n  {}",
                case["test"],
                argv,
                differences.join("\n  ")
            ));
        }
    }
    if !recorded.is_empty() {
        fs::write(FIXTURE, recorded.join("\n") + "\n").expect("write fixture");
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

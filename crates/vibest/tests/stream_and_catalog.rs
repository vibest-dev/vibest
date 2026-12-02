mod common;

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::UnixListener;
use std::process::Stdio;
use std::thread;
use std::time::Duration;

use common::{
    TempDir, base_command, forbid_cli_script, read_http_request, spawn_scripted_server,
    write_executable,
};

fn ping_with_caps(caps: &str) -> String {
    format!(
        r#"{{"protocol":{},"version":"0.0.2-dev","capabilities":{{{caps}}}}}"#,
        vibest_sock::PROTOCOL
    )
}

fn full_ping() -> String {
    ping_with_caps(r#""requests":true,"events":true,"agents":true"#)
}

fn write_chunk(stream: &mut impl Write, data: &[u8]) -> std::io::Result<()> {
    write!(stream, "{:x}\r\n", data.len())?;
    stream.write_all(data)?;
    stream.write_all(b"\r\n")?;
    stream.flush()
}

#[test]
fn event_ls_follow_streams_chunked_sse_and_handles_broken_pipe_and_sigint() {
    let dir = TempDir::new("event-follow");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let listener = UnixListener::bind(&sock).expect("bind follow sse");
    let server = thread::spawn(move || {
        let (mut s1, _) = listener.accept().expect("accept ping");
        let _ = read_http_request(&mut s1);
        common::write_json_response(&mut s1, "200 OK", &full_ping());

        let (mut s2, _) = listener.accept().expect("accept sse");
        let req = read_http_request(&mut s2);
        s2.write_all(
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
        )
        .expect("headers");
        s2.flush().expect("flush");
        let _ = write_chunk(&mut s2, b": heartbeat\n\n");
        let _ = write_chunk(
            &mut s2,
            b"data: {\"id\":\"evt_1\",\"type\":\"project.added\",\"created\":1,\"durable\":{\"aggregateId\":\"prj_1\",\"seq\":1,\"version\":1},\"data\":{}}\n\n",
        );
        thread::sleep(Duration::from_millis(30));
        let _ = write_chunk(
            &mut s2,
            b"data: {\"id\":\"evt_2\",\"type\":\"session.created\",\"created\":2,\"durable\":{\"aggregateId\":\"ses_1\",\"seq\":2,\"version\":1},\"data\":{}}\n\n",
        );
        let _ = s2.write_all(b"0\r\n\r\n");
        let _ = s2.flush();
        req
    });

    let out = base_command(&dir.0, &stub, &dir.0)
        .args(["event", "ls", "--follow", "--session", "ses_1"])
        .output()
        .expect("run event ls --follow");
    let req = server.join().expect("join sse server");
    assert!(out.status.success(), "{out:?}");
    assert!(!sentinel.exists());
    assert!(out.stderr.is_empty());
    assert_eq!(req.route, "/api/event?session=ses_1&follow=true");
    let lines: Vec<&str> = std::str::from_utf8(&out.stdout)
        .expect("utf8")
        .lines()
        .collect();
    assert_eq!(lines.len(), 2);
    assert!(lines[0].contains("\"evt_1\""));
    assert!(lines[1].contains("\"evt_2\""));

    let _ = fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).expect("bind pipe sse");
    let pipe_server = thread::spawn(move || {
        let (mut s1, _) = listener.accept().expect("accept ping");
        let _ = read_http_request(&mut s1);
        common::write_json_response(&mut s1, "200 OK", &full_ping());

        let (mut s2, _) = listener.accept().expect("accept sse");
        let _ = read_http_request(&mut s2);
        let _ = s2.write_all(
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
        );
        let _ = s2.flush();
        for idx in 1..=20 {
            let chunk = format!(
                "data: {{\"id\":\"evt_{idx}\",\"type\":\"t\",\"created\":{idx},\"durable\":{{\"aggregateId\":\"a\",\"seq\":{idx},\"version\":1}},\"data\":{{}}}}\n\n"
            );
            if write_chunk(&mut s2, chunk.as_bytes()).is_err() {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
    });

    let mut child = base_command(&dir.0, &stub, &dir.0)
        .args(["event", "ls", "--follow"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn broken pipe follow");
    let stdout = child.stdout.take().expect("stdout");
    let mut reader = BufReader::new(stdout);
    let mut first_line = String::new();
    reader.read_line(&mut first_line).expect("read first line");
    assert!(first_line.contains("\"evt_1\""));
    drop(reader);

    let mut stderr = Vec::new();
    child
        .stderr
        .take()
        .expect("stderr")
        .read_to_end(&mut stderr)
        .expect("read stderr");
    let status = child.wait().expect("wait child");
    pipe_server.join().expect("join pipe server");
    assert_eq!(status.code(), Some(0));
    assert!(
        stderr.is_empty(),
        "stderr={}",
        String::from_utf8_lossy(&stderr)
    );

    let _ = fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).expect("bind sigint sse");
    let sigint_server = thread::spawn(move || {
        let (mut s1, _) = listener.accept().expect("accept ping");
        let _ = read_http_request(&mut s1);
        common::write_json_response(&mut s1, "200 OK", &full_ping());

        let (mut s2, _) = listener.accept().expect("accept sse");
        let _ = read_http_request(&mut s2);
        let _ = s2.write_all(
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
        );
        let _ = s2.flush();
        let _ = write_chunk(
            &mut s2,
            b"data: {\"id\":\"evt_sig\",\"type\":\"t\",\"created\":1,\"durable\":{\"aggregateId\":\"a\",\"seq\":1,\"version\":1},\"data\":{}}\n\n",
        );
        thread::sleep(Duration::from_secs(2));
    });

    let mut child = base_command(&dir.0, &stub, &dir.0)
        .args(["event", "ls", "--follow"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn sigint follow");
    let mut reader = BufReader::new(child.stdout.take().expect("stdout"));
    let mut line = String::new();
    reader.read_line(&mut line).expect("read sigint line");
    assert!(line.contains("\"evt_sig\""));
    unsafe {
        let _ = libc::kill(child.id() as i32, libc::SIGINT);
    }
    let status = child.wait().expect("wait sigint");
    let mut stderr = Vec::new();
    child
        .stderr
        .take()
        .expect("stderr")
        .read_to_end(&mut stderr)
        .expect("read stderr");
    sigint_server.join().expect("join sigint server");
    assert_eq!(status.code(), Some(130));
    assert!(
        stderr.is_empty(),
        "stderr={}",
        String::from_utf8_lossy(&stderr)
    );
}

#[test]
fn agent_get_and_harness_models_and_usage_match_http_contracts() {
    let dir = TempDir::new("catalog");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

    let agent_payload = r#"{"agents":[{"id":"general","description":"Worker","plugin":"builtin","harness":"claude","provider":null,"model":null,"mcpServers":null,"warnings":null,"system":"FULL SYSTEM"}],"invalid":[{"id":"broken","source":"/a.md","error":"first","plugin":"vibest.agent-files"},{"id":"broken","source":"/b.md","error":"second","plugin":"vibest.agent-files"}]}"#;

    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", agent_payload.to_string())),
        ],
    );
    let ok_agent = base_command(&dir.0, &stub, &dir.0)
        .args(["agent", "get", "general", "--machine", "mini"])
        .output()
        .expect("agent get ok");
    let reqs = server.join().expect("join");
    assert!(ok_agent.status.success(), "{ok_agent:?}");
    assert_eq!(reqs[1].route, "/api/agent?machine=mini");
    assert_eq!(
        String::from_utf8_lossy(&ok_agent.stdout),
        "{\"id\":\"general\",\"description\":\"Worker\",\"plugin\":\"builtin\",\"harness\":\"claude\",\"system\":\"FULL SYSTEM\"}\n"
    );

    let _ = fs::remove_file(&sock);
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", agent_payload.to_string())),
        ],
    );
    let invalid_agent = base_command(&dir.0, &stub, &dir.0)
        .args(["agent", "get", "broken"])
        .output()
        .expect("agent get invalid");
    let _ = server.join().expect("join");
    assert_eq!(invalid_agent.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&invalid_agent.stderr),
        "UnknownAgent: agent definition broken is invalid: /b.md: second\n"
    );

    let _ = fs::remove_file(&sock);
    let server = spawn_scripted_server(
        &sock,
        vec![Some(("200 OK", ping_with_caps(r#""agents":false"#)))],
    );
    let no_cap_agent = base_command(&dir.0, &stub, &dir.0)
        .args(["agent", "get", "general"])
        .output()
        .expect("agent get no cap");
    let _ = server.join().expect("join");
    assert_eq!(no_cap_agent.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&no_cap_agent.stderr),
        "LaunchFailed: this vibestd does not list agent definitions; run vibest update\n"
    );

    let _ = fs::remove_file(&sock);
    let harnesses_payload = r#"[{"harness":"claude","binary":"claude","problem":null,"models":[{"provider":null,"model":"opus","name":"Opus","default":true}]},{"harness":"pi","binary":"pi","problem":null,"models":[]}]"#;
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", harnesses_payload.to_string())),
        ],
    );
    let models_out = base_command(&dir.0, &stub, &dir.0)
        .args(["harness", "models", "--provider", "anthropic"])
        .output()
        .expect("harness models");
    let reqs = server.join().expect("join");
    assert!(models_out.status.success(), "{models_out:?}");
    assert_eq!(reqs[1].route, "/api/harness?provider=anthropic");
    assert_eq!(
        String::from_utf8_lossy(&models_out.stdout),
        "{\"models\":[{\"harness\":\"claude\",\"provider\":null,\"model\":\"opus\",\"name\":\"Opus\",\"default\":true}],\"errors\":[\"pi: pi lists no models for provider \\\"anthropic\\\"\"]}\n"
    );

    let _ = fs::remove_file(&sock);
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", harnesses_payload.to_string())),
        ],
    );
    let unknown_harness = base_command(&dir.0, &stub, &dir.0)
        .args(["harness", "models", "bogus"])
        .output()
        .expect("harness models unknown");
    let _ = server.join().expect("join");
    assert_eq!(unknown_harness.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&unknown_harness.stderr).starts_with(
            "HarnessUnavailable: no plugin provides harness bogus; loaded: claude, pi; "
        )
    );

    let _ = fs::remove_file(&sock);
    let usage_payload = r#"[{"harness":"claude","provider":"anthropic","machine":"local","account":{"kind":"subscription","plan":"max","provider":null},"limits":[{"window":"5h","percent":15,"status":"available","resetTime":null}],"updatedAt":1700000000000,"error":null}]"#;
    let server = spawn_scripted_server(
        &sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", usage_payload.to_string())),
        ],
    );
    let usage_out = base_command(&dir.0, &stub, &dir.0)
        .args(["harness", "usage"])
        .output()
        .expect("harness usage");
    let reqs = server.join().expect("join");
    assert!(usage_out.status.success(), "{usage_out:?}");
    assert_eq!(reqs[1].route, "/api/subscription");
    assert_eq!(
        String::from_utf8_lossy(&usage_out.stdout),
        "[{\"harness\":\"claude\",\"provider\":\"anthropic\",\"machine\":\"local\",\"account\":{\"kind\":\"subscription\",\"plan\":\"max\"},\"limits\":[{\"window\":\"5h\",\"percent\":15,\"status\":\"available\",\"resetTime\":null}],\"updatedAt\":1700000000000}]\n"
    );
    assert!(!sentinel.exists());
}

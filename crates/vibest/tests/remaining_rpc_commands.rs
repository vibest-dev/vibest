mod common;

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::net::UnixListener;
use std::thread;

use common::{Harness, ping, read_http_request, write_http};
use serde_json::Value;

#[test]
fn session_link_unlink_payloads_null_stripping_validation_and_mutating_policy() {
    let h = Harness::new("session-links", false);
    let edges_resp = r#"{"edges":[{"from":{"id":"ses_1","machine":null},"to":{"id":"ses_2","machine":"mini"}}]}"#;

    let (out, req) = h.mock_one(&["session", "link", "ses_1", "ses_2"], "200 OK", edges_resp);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/session/link")
    );
    assert_eq!(
        req.body,
        r#"{"spec":{"_tag":"Mutual","ids":[{"id":"ses_1"},{"id":"ses_2"}]}}"#
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"edges\":[{\"from\":{\"id\":\"ses_1\"},\"to\":{\"id\":\"ses_2\",\"machine\":\"mini\"}}]}\n"
    );
    assert!(!h.sentinel.exists());

    let (out, req) = h.mock_one(
        &["session", "unlink", "--to", "ses_2", "ses_1"],
        "200 OK",
        r#"{"edges":[]}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/session/unlink")
    );
    assert_eq!(
        req.body,
        r#"{"spec":{"_tag":"Directed","from":[{"id":"ses_1"}],"to":[{"id":"ses_2"}]}}"#
    );

    let (out, req) = h.mock_one(
        &["session", "link", "--chain", "ses_1", "ses_2", "ses_3"],
        "200 OK",
        r#"{"edges":[]}"#,
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        req.body,
        r#"{"spec":{"_tag":"Chain","ids":[{"id":"ses_1"},{"id":"ses_2"},{"id":"ses_3"}]}}"#
    );

    let both = h.run_args(
        &["session", "link", "--chain", "--to", "ses_2", "ses_1"],
        &[],
    );
    assert_eq!(both.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&both.stderr),
        "EmptyInput: give --chain or --to, not both\n"
    );
    assert!(!h.sentinel.exists());

    let (eof_out, _) = h.mock_script(&["session", "link", "ses_1", "ses_2"], vec![None]);
    assert_eq!(eof_out.status.code(), Some(1));
    assert!(!h.sentinel.exists());
    assert!(String::from_utf8_lossy(&eof_out.stderr).contains("ECONNRESET"));
}

#[test]
fn automation_ls_pause_resume_and_remove_match_contract_and_mutating_policy() {
    let h = Harness::new("automation", false);
    let item = r#"{"id":"aut_1","name":"job","projectId":"prj_1","directory":"/tmp","trigger":{"type":"every","every":"5m"},"tz":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"paused","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}"#;

    let (out, req) = h.mock_one(
        &[
            "automation",
            "ls",
            "--status",
            "active",
            "--session",
            "ses_1",
            "--project",
            "prj_1",
        ],
        "200 OK",
        "[]",
    );
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        (
            "GET",
            "/api/automation?status=active&sessionId=ses_1&projectId=prj_1"
        )
    );
    assert_eq!(String::from_utf8_lossy(&out.stdout), "[]\n");

    let (out, req) = h.mock_one(&["automation", "pause", "aut_1"], "200 OK", item);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/automation/aut_1/pause")
    );
    assert_eq!(String::from_utf8_lossy(&out.stdout), format!("{item}\n"));

    let (out, req) = h.mock_one(&["automation", "resume", "aut_1"], "200 OK", item);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("POST", "/api/automation/aut_1/resume")
    );

    let (out, req) = h.mock_one(&["automation", "rm", "aut_1"], "204 No Content", "");
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        (req.method.as_str(), req.route.as_str()),
        ("DELETE", "/api/automation/aut_1")
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "{\"removed\":\"aut_1\"}\n"
    );

    let (err_out, _) = h.mock_one(&["automation", "rm", "aut_missing"],
        "404 Not Found",
        r#"{"_tag":"AutomationNotFoundError","automationId":"aut_missing","message":"no automation aut_missing"}"#,
    );
    assert_eq!(err_out.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&err_out.stderr),
        "AutomationNotFoundError: no automation aut_missing\n"
    );

    let (mut_fail, _) = h.mock_one(
        &["automation", "pause", "aut_1"],
        "500 Internal Server Error",
        r#"{"message":"boom"}"#,
    );
    assert_eq!(mut_fail.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&mut_fail.stderr),
        "HTTP 500: boom\n"
    );
    assert!(!h.sentinel.exists());
}

#[test]
fn mcp_ls_modes_config_errors_and_remove_match_contract() {
    let h = Harness::new("mcp", false);

    for (args, expected) in [
        (
            &["mcp", "ls", "--events", "--skills"][..],
            "McpConfigError: Specify at most one of --events, --skills, or --types\n",
        ),
        (
            &["mcp", "ls", "fs", "read", "--types"],
            "McpConfigError: --types cannot be combined with a <tool> argument\n",
        ),
        (
            &["mcp", "ls", "--events"],
            "McpConfigError: --events and --skills require a <server> argument\n",
        ),
    ] {
        let out = h.run_args(args, &[]);
        assert_eq!(out.status.code(), Some(1), "args={args:?}");
        assert_eq!(String::from_utf8_lossy(&out.stderr), expected);
        assert!(!h.sentinel.exists());
    }

    let (types_out, req) = h.mock_one(
        &["mcp", "ls", "--types"],
        "200 OK",
        r#"{"declarations":"declare const x: number;","servers":[],"toolCount":0}"#,
    );
    assert!(types_out.status.success(), "{types_out:?}");
    assert!(
        req.route
            .starts_with("/api/codemode/declarations?directory=")
    );
    assert_eq!(
        String::from_utf8_lossy(&types_out.stdout),
        "declare const x: number;\n"
    );

    let (inspect_out, reqs) = h.mock_script(
        &["mcp", "ls", "fs"],
        vec![
            Some((
                "200 OK",
                r#"[{"server":"fs","name":"read","title":null,"description":"Read file","signature":"read()","inputSchema":{},"outputSchema":null,"annotations":null}]"#.to_string(),
            )),
            Some((
                "502 Bad Gateway",
                r#"{"_tag":"McpToolCallError","server":"fs","tool":"skills","message":"unsupported"}"#.to_string(),
            )),
            Some((
                "200 OK",
                r#"[{"name":"changed","description":null,"delivery":["sse"],"inputSchema":null,"payloadSchema":null}]"#.to_string(),
            )),
        ],
    );
    assert!(inspect_out.status.success(), "{inspect_out:?}");
    assert_eq!(reqs.len(), 3);
    assert!(
        reqs[0]
            .route
            .starts_with("/api/mcp/tools?server=fs&directory=")
    );
    assert!(reqs[1].route.starts_with("/api/mcp/fs/skills?directory="));
    assert!(reqs[2].route.starts_with("/api/mcp/fs/events?directory="));
    assert_eq!(
        String::from_utf8_lossy(&inspect_out.stdout),
        "{\"server\":\"fs\",\"tools\":[{\"server\":\"fs\",\"name\":\"read\",\"description\":\"Read file\",\"signature\":\"read()\",\"inputSchema\":{}}],\"skills\":[],\"events\":[{\"name\":\"changed\",\"delivery\":[\"sse\"]}]}\n"
    );

    let (rm_out, rm_req) = h.mock_one(&["mcp", "rm", "fs"], "204 No Content", "");
    assert!(rm_out.status.success(), "{rm_out:?}");
    assert_eq!(
        (rm_req.method.as_str(), rm_req.route.as_str()),
        ("DELETE", "/api/mcp/fs")
    );
    assert_eq!(
        String::from_utf8_lossy(&rm_out.stdout),
        "{\"removed\":\"fs\"}\n"
    );
    assert!(!h.sentinel.exists());
}

#[test]
fn machine_ls_enriches_load_concurrently_and_handles_no_load_and_remove() {
    let h = Harness::new("machine", false);

    let forbidden_ls = h.run_args(&["machine", "ls"], &[("VIBEST_SESSION_ID", "ses_agent1")]);
    assert_eq!(forbidden_ls.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&forbidden_ls.stderr)
            .starts_with("Forbidden: an agent may not run vibest machine ls;")
    );

    let forbidden_rm = h.run_args(
        &["machine", "rm", "mini"],
        &[("VIBEST_SESSION_ID", "ses_agent1")],
    );
    assert_eq!(forbidden_rm.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&forbidden_rm.stderr)
            .starts_with("Forbidden: an agent may not run vibest machine remove;")
    );
    assert!(!h.sentinel.exists());

    let machines_json = r#"[{"name":"mini","target":"u@mini","id":"m1","state":"connected","since":1,"reason":null,"connectedAt":2,"vibestd":null,"version":null,"kind":null,"runtimes":null,"runtimesAt":null,"notes":null},{"name":"studio","target":"u@studio","id":"m2","state":"unreachable","since":3,"reason":"offline","connectedAt":0}]"#;

    let (no_load_out, reqs) = h.mock_script(
        &["machine", "ls"],
        vec![
            Some(("200 OK", ping("0.0.1", r#""events":true,"load":false"#))),
            Some(("200 OK", machines_json.to_string())),
        ],
    );
    assert!(no_load_out.status.success(), "{no_load_out:?}");
    assert_eq!(reqs.len(), 2);
    let parsed: Vec<Value> = serde_json::from_slice(&no_load_out.stdout).expect("parse no_load");
    assert_eq!(parsed.len(), 2);
    assert_eq!(
        parsed[0]["loadError"],
        "this vibestd cannot read machine load; run vibest server restart"
    );
    assert!(parsed[0].get("reason").is_none());
    assert_eq!(
        parsed[1]["loadError"],
        "this vibestd cannot read machine load; run vibest server restart"
    );

    let sock = h.dir.0.join("vibest.sock");
    let _ = fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).expect("bind machine socket");
    let server = thread::spawn(move || {
        let mut seen = BTreeMap::new();
        for _ in 0..4 {
            let (mut stream, _) = listener.accept().expect("accept");
            let req = read_http_request(&mut stream);
            let (status, body) = match req.route.as_str() {
                "/api/daemon/ping" => ("200 OK", ping("0.0.1", r#""events":true,"load":true"#)),
                "/api/machine" => ("200 OK", machines_json.to_string()),
                "/api/machine/load?machine=mini" => (
                    "200 OK",
                    r#"{"sampledAt":9,"cpu":{"count":8,"utilization":0.25},"memory":{"total":16,"available":8},"executions":{"working":1}}"#.to_string(),
                ),
                "/api/machine/load?machine=studio" => (
                    "503 Service Unavailable",
                    r#"{"_tag":"MachineUnavailable","machine":"studio","message":"studio is offline"}"#.to_string(),
                ),
                other => panic!("unexpected route: {other}"),
            };
            write_http(&mut stream, status, "application/json", &body);
            *seen.entry(req.route).or_insert(0usize) += 1;
        }
        seen
    });

    let load_out = h.run_args(&["machine", "ls"], &[]);
    let seen = server.join().expect("join machine server");
    assert!(load_out.status.success(), "{load_out:?}");
    assert_eq!(seen.get("/api/machine/load?machine=mini"), Some(&1));
    assert_eq!(seen.get("/api/machine/load?machine=studio"), Some(&1));
    let enriched: Vec<Value> = serde_json::from_slice(&load_out.stdout).expect("parse enriched");
    assert_eq!(enriched[0]["name"], "mini");
    assert_eq!(enriched[0]["load"]["cpu"]["count"], 8);
    assert_eq!(enriched[1]["name"], "studio");
    assert_eq!(enriched[1]["loadError"], "studio is offline");

    let (rm_out, rm_req) = h.mock_one(
        &["machine", "rm", "mini"],
        "200 OK",
        r#"{"notes":[{"plugin":null,"message":"disconnected","fix":null}]}"#,
    );
    assert!(rm_out.status.success(), "{rm_out:?}");
    assert_eq!(
        (rm_req.method.as_str(), rm_req.route.as_str()),
        ("DELETE", "/api/machine/mini")
    );
    assert_eq!(
        String::from_utf8_lossy(&rm_out.stdout),
        "{\"removed\":\"mini\",\"notes\":[{\"message\":\"disconnected\"}]}\n"
    );
    assert!(!h.sentinel.exists());
}

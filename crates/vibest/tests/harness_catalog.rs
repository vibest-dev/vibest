mod common;

use std::fs;

use common::{TempDir, base_command, forbid_cli_script, spawn_scripted_server, write_executable};

fn full_ping() -> String {
    format!(
        r#"{{"protocol":{},"version":"0.0.2-dev","capabilities":{{"requests":true,"events":true,"agents":true}}}}"#,
        vibest_sock::PROTOCOL
    )
}

#[test]
fn harness_models_and_usage_match_http_contracts() {
    let dir = TempDir::new("catalog");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(&stub, &forbid_cli_script(&sentinel));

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

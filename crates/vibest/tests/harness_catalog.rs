mod common;

use std::fs;

use common::{Harness, full_ping, spawn_scripted_server};

#[test]
fn harness_models_match_http_contract() {
    let h = Harness::new("catalog", false);

    let harnesses_payload = r#"[{"harness":"claude","binary":"claude","problem":null,"models":[{"provider":null,"model":"opus","name":"Opus","default":true}]},{"harness":"pi","binary":"pi","problem":null,"models":[]}]"#;
    let server = spawn_scripted_server(
        &h.sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", harnesses_payload.to_string())),
        ],
    );
    let models_out = h
        .cmd()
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

    let _ = fs::remove_file(&h.sock);
    let server = spawn_scripted_server(
        &h.sock,
        vec![
            Some(("200 OK", full_ping())),
            Some(("200 OK", harnesses_payload.to_string())),
        ],
    );
    let unknown_harness = h
        .cmd()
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

    assert!(!h.sentinel.exists());
}

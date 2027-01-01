//! The generated types decode the recorded samples (tests/samples.json, from the web client's fixtures), and the client
//! talks HTTP and SSE to an in-process fake vibestd on a temporary Unix socket: no vibestd, no ~/.vibest.

use std::{
    convert::Infallible,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};

use bytes::Bytes;
use http_body_util::Full;
use hyper::{Request, Response, body::Incoming, service::service_fn};
use hyper_util::rt::TokioIo;
use serde_json::Value;
use tokio::{net::UnixListener, runtime::Handle};
use vibest_api::{Client, Error, Location, PROTOCOL, ProtocolOlder, Socket, Target, types::*};

fn samples() -> Value {
    serde_json::from_str(include_str!("samples.json")).unwrap()
}

fn decode<T: serde::de::DeserializeOwned>(value: &Value) -> T {
    serde_json::from_value(value.clone()).unwrap_or_else(|e| panic!("{e}: {value}"))
}

#[test]
fn decodes_recorded_answers() {
    let samples = samples();
    let answer = |key: &str| &samples["answers"][key];
    let _: EnvironmentPage = decode(answer("GET /api/environment"));
    let _: HarnessPage = decode(answer("GET /api/harness"));
    let _: ServerInfo = decode(answer("GET /api/server/ping"));
    let _: SessionStatuses = decode(answer("GET /api/session/status"));
    let _: IssuePage = decode(answer("GET /api/issue"));
    let _: AttentionResolvePage = decode(answer("POST /api/attention/resolve"));
    let _: SessionAck = decode(answer("POST /api/session/{sessionId}/send"));
    let projects: ProjectPage = decode(answer("GET /api/project"));
    assert_eq!(projects.data[0].directory, "/work/vibest");
    let sessions: SessionPage = decode(answer("GET /api/session"));
    assert_eq!(sessions.data.len(), 4);
    let attention: AttentionPage = decode(answer("GET /api/attention"));
    assert_eq!(attention.data[0].summary.as_str(), "Approve the web UI spec?");
    let automations: AutomationPage = decode(answer("GET /api/automation"));
    assert_eq!(automations.data[0].name.as_str(), "PR gate");
    let _: AutomationInfo = decode(answer("POST /api/automation/aut_000000000001TestTestTestTe/pause"));
    let page: SessionMessagePage = decode(answer("GET /api/experimental/session/{sessionId}/message"));
    assert_eq!(page.data[1].parts.len(), 6);
    assert!(matches!(&page.data[0].parts[0], SessionMessagePart::DataVibestIdle(_)));
}

#[test]
fn decodes_denied_tool_part_with_and_without_reason() {
    let with_reason: SessionMessagePart = decode(&serde_json::json!({
        "type": "dynamic-tool",
        "toolName": "Bash",
        "toolCallId": "toolu_1",
        "input": null,
        "state": "output-denied",
        "approval": { "id": "toolu_1", "approved": false, "reason": "Skip build folder for now." },
        "callProviderMetadata": {
            "vibest": { "ref": "k:1", "size": 0, "title": "Make the build folder", "kind": "command" }
        }
    }));
    let SessionMessagePart::DynamicTool5(part) = with_reason else {
        panic!("expected DynamicTool5, got {with_reason:?}");
    };
    assert_eq!(part.approval.id, "toolu_1");
    assert_eq!(part.approval.reason.as_deref(), Some("Skip build folder for now."));

    let bare: SessionMessagePart = decode(&serde_json::json!({
        "type": "dynamic-tool",
        "toolName": "Bash",
        "toolCallId": "toolu_2",
        "input": null,
        "state": "output-denied",
        "approval": { "id": "toolu_2", "approved": false },
        "callProviderMetadata": {
            "vibest": { "ref": "k:2", "size": 0, "title": "Make the build folder", "kind": "command" }
        }
    }));
    let SessionMessagePart::DynamicTool5(part) = bare else {
        panic!("expected DynamicTool5, got {bare:?}");
    };
    assert_eq!(part.approval.reason, None);
}

#[test]
fn decodes_recorded_events() {
    let events: Vec<Event> = decode(&samples()["events"]);
    assert!(matches!(&events[0], Event::ServerConnected(e) if e.data.stream == "s1"));
    assert!(matches!(&events[1], Event::SessionMessageUpdated(_)));
    assert!(matches!(&events[2], Event::IssueUpdated(e) if e.data.issue.title.as_str() == "Live state"));
    assert!(matches!(&events[3], Event::SessionUpdated(_)));
    assert!(matches!(&events[4], Event::SessionExecutionCompleted(_)));
}

#[test]
fn decodes_recorded_error_tags() {
    let samples = samples();
    let error = |key: &str| &samples["errors"][key];
    let rejected: ProtocolRejectedEncoded = decode(error("ProtocolRejectedEncoded"));
    assert_eq!(rejected.action, "vibest upgrade");
    let _: SessionNotFoundEncoded = decode(error("SessionNotFoundEncoded"));
    let _: ServerStoppingEncoded = decode(error("ServerStoppingEncoded"));
}

#[derive(Debug)]
struct Seen {
    method: String,
    uri: String,
    headers: hyper::HeaderMap,
}

type Route = fn(&str, &str) -> (u16, &'static str, String);

/// A fake vibestd: answers each request from `route(method, path with its query)` and records what it was sent.
async fn fake(route: Route) -> (Client, Arc<Mutex<Vec<Seen>>>) {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let socket: PathBuf = std::env::temp_dir().join(format!(
        "vibest-api-{}-{}.sock",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let seen = Arc::new(Mutex::new(vec![]));
    let log = seen.clone();
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let log = log.clone();
            tokio::spawn(async move {
                let service = service_fn(move |request: Request<Incoming>| {
                    let log = log.clone();
                    async move {
                        let uri = request.uri().to_string();
                        let (status, content_type, body) = route(request.method().as_str(), &uri);
                        log.lock().unwrap().push(Seen {
                            method: request.method().to_string(),
                            uri,
                            headers: request.headers().clone(),
                        });
                        let response = Response::builder()
                            .status(status)
                            .header("content-type", content_type)
                            .body(Full::new(Bytes::from(body)))
                            .unwrap();
                        Ok::<_, Infallible>(response)
                    }
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        }
    });
    (Client::new(Socket::new(socket, Handle::current())), seen)
}

fn answer(key: &str) -> String {
    samples()["answers"][key].to_string()
}

#[tokio::test]
async fn sends_protocol_and_target_headers_and_reads_every_page_of_a_listing() {
    let (client, seen) = fake(|method, path| match (method, path) {
        ("GET", "/api/server/ping") => (200, "application/json", answer("GET /api/server/ping")),
        ("GET", "/api/issue?limit=500") => {
            let mut first = samples()["answers"]["GET /api/issue"].clone();
            first["cursor"]["next"] = "next page".into();
            (200, "application/json", first.to_string())
        }
        ("GET", "/api/issue?limit=500&cursor=next%20page") => (200, "application/json", answer("GET /api/issue")),
        _ => (404, "application/json", "{}".into()),
    })
    .await;
    client.server_ping().await.unwrap();
    let target = Target::project("981fde06-f4b0-4c6f-be1b-ee0aa9d668cc", "prj_000000000001TestTestTestTe");
    let issues = client.issue_list(&target).await.unwrap();
    assert_eq!(issues.len(), 4);

    let seen = seen.lock().unwrap();
    assert_eq!(seen[0].headers["vibest-protocol"], PROTOCOL);
    assert!(seen[0].headers.get("vibest-environment-id").is_none());
    assert_eq!(seen.len(), 3);
    assert_eq!(
        seen[2].headers["vibest-environment-id"],
        "981fde06-f4b0-4c6f-be1b-ee0aa9d668cc"
    );
    assert_eq!(seen[2].headers["vibest-project-id"], "prj_000000000001TestTestTestTe");
    assert!(seen[2].headers.get("vibest-session-id").is_none());
}

#[tokio::test]
async fn posts_json_and_reads_pages_of_the_conversation() {
    let (client, seen) = fake(|method, path| match (method, path) {
        ("POST", "/api/session/ses_000000000001TestTestTestTe/send") => {
            (200, "application/json", answer("POST /api/session/{sessionId}/send"))
        }
        ("GET", "/api/experimental/session/ses_000000000001TestTestTestTe/message?cursor=newer%3Aa1") => {
            let mut page = samples()["answers"]["GET /api/experimental/session/{sessionId}/message"].clone();
            let parts = page["data"][1]["parts"].as_array_mut().unwrap();
            parts.push(serde_json::json!({ "type": "invented", "x": 1 }));
            parts.push(serde_json::json!({ "type": "text", "text": "newer", "invented": 1 }));
            (200, "application/json", page.to_string())
        }
        ("DELETE", "/api/automation/aut_1") => (200, "text/plain", String::new()),
        _ => (404, "application/json", "{}".into()),
    })
    .await;
    let session = "ses_000000000001TestTestTestTe";
    let input: SessionSendInput =
        serde_json::from_value(serde_json::json!({ "text": "你好", "delivery": "steer" })).unwrap();
    let ack = client.session_send(&Target::default(), session, &input).await.unwrap();
    assert_eq!(ack.session_id.as_str(), session);
    let page = client
        .session_message_list(&Target::default(), session, Some("newer:a1"))
        .await
        .unwrap();
    let parts = &page.data[1].parts;
    assert_eq!(parts.len(), 7);
    assert!(matches!(&parts[6], SessionMessagePart::Text(part) if part.text == "newer"));
    client.automation_remove(&Target::default(), "aut_1").await.unwrap();

    let seen = seen.lock().unwrap();
    assert_eq!(seen[0].method, "POST");
    assert_eq!(seen[0].headers["content-type"], "application/json");
    assert_eq!(
        seen[1].uri,
        format!("/api/experimental/session/{session}/message?cursor=newer%3Aa1")
    );
    assert_eq!(seen[2].method, "DELETE");
}

#[tokio::test]
async fn answers_what_the_agent_asks_and_changes_what_waits() {
    let (client, seen) = fake(|method, path| match (method, path) {
        ("GET", "/api/experimental/session/ses_1/permission") => {
            let asked = serde_json::json!({
                "id": "req_1", "action": "command", "title": "Run make", "detail": "make", "facts": [], "always": null,
            });
            let page = serde_json::json!({ "data": [asked], "cursor": {} });
            (200, "application/json", page.to_string())
        }
        ("DELETE", "/api/experimental/session/ses_1/inbox/3") => {
            let file = serde_json::json!({ "name": "a.txt", "mediaType": "text/plain", "size": 2, "content": "SGk=" });
            let item = serde_json::json!({
                "id": 3, "type": "user", "payload": { "text": "Go on", "files": [file] }, "delivery": "queue",
                "sender": { "type": "user" }, "time": { "created": 1 },
            });
            (200, "application/json", serde_json::json!({ "data": item }).to_string())
        }
        ("GET", "/api/experimental/session/ses_1/context/usage") => {
            (200, "application/json", r#"{"data":null}"#.into())
        }
        ("POST" | "DELETE", _) => (204, "text/plain", String::new()),
        _ => (404, "application/json", "{}".into()),
    })
    .await;
    let target = Target::default();
    let asked = client.session_permission_list(&target, "ses_1").await.unwrap();
    assert_eq!(asked[0].id, "req_1");
    let reply = decode(&serde_json::json!({ "decision": "reject", "message": "Use ninja" }));
    client
        .session_permission_reply(&target, "ses_1", "req_1", &reply)
        .await
        .unwrap();
    client
        .session_form_cancel(&target, "ses_1", "req_2", Some("Not now"))
        .await
        .unwrap();
    let taken = client.session_inbox_cancel(&target, "ses_1", 3).await.unwrap();
    assert_eq!(taken.payload.text, "Go on");
    assert_eq!(taken.payload.files[0].content, "SGk=");
    assert!(client.session_context_usage(&target, "ses_1").await.unwrap().is_none());

    let seen = seen.lock().unwrap();
    assert_eq!(seen[1].uri, "/api/experimental/session/ses_1/permission/req_1/reply");
    assert_eq!(
        seen[2].uri,
        "/api/experimental/session/ses_1/form/req_2?message=Not%20now"
    );
}

#[tokio::test]
async fn reads_and_finds_files_by_their_place() {
    let (client, seen) = fake(|_, path| match path {
        "/api/fs/read?location%5Bfolder%5D=prj_1&path=artifacts%2Fa%20plan.md" => {
            (200, "application/octet-stream", "# Plan\n".into())
        }
        "/api/fs/find?limit=500&location%5Bsession%5D=ses_1&query=plan" => {
            let entry = serde_json::json!({ "path": "docs/plan.md", "type": "file", "size": 7, "modifiedAt": 1 });
            let page = serde_json::json!({
                "data": [entry],
                "cursor": {},
                "location": { "directory": "/work", "project": { "id": "prj_1", "directory": "/work" } },
            });
            (200, "application/json", page.to_string())
        }
        _ => (404, "application/json", "{}".into()),
    })
    .await;
    let target = Target::environment("981fde06-f4b0-4c6f-be1b-ee0aa9d668cc");
    let folder = Location::Folder("prj_1".into());
    let text = client.fs_read(&target, &folder, "artifacts/a plan.md").await.unwrap();
    assert_eq!(text, "# Plan\n");
    let worktree = Location::Session("ses_1".into());
    let found = client.fs_find(&target, &worktree, "plan").await.unwrap();
    assert_eq!(found[0].path, "docs/plan.md");
    assert_eq!(
        seen.lock().unwrap()[1].headers["vibest-environment-id"],
        "981fde06-f4b0-4c6f-be1b-ee0aa9d668cc"
    );
}

#[tokio::test]
async fn reads_a_single_harness_by_id() {
    let (client, seen) = fake(|method, path| match (method, path) {
        ("GET", "/api/harness/pi") => (
            200,
            "application/json",
            serde_json::json!({
                "harnessId": "pi",
                "binary": "pi",
                "status": { "type": "available" },
                "listing": { "type": "pending" },
            })
            .to_string(),
        ),
        _ => (404, "application/json", "{}".into()),
    })
    .await;
    let info = client.harness_get(&Target::default(), "pi").await.unwrap();
    assert_eq!(info.harness_id, "pi");
    assert_eq!(seen.lock().unwrap()[0].uri, "/api/harness/pi");
}

#[tokio::test]
async fn answers_the_error_tag() {
    let (client, _) = fake(|_, _| {
        (
            409,
            "application/json",
            samples()["errors"]["ProtocolRejectedEncoded"].to_string(),
        )
    })
    .await;
    match client.session_list(&Target::default()).await {
        Err(Error::Api {
            status,
            tag,
            action,
            protocol_older,
            ..
        }) => {
            assert_eq!(
                (status, tag.as_str(), action.as_deref(), protocol_older),
                (
                    409,
                    "ProtocolRejected",
                    Some("vibest upgrade"),
                    Some(ProtocolOlder::Client)
                )
            );
        }
        other => panic!("expected ProtocolRejected, got {other:?}"),
    }
}

/// The window awaits its calls on GPUI's executor, which knows nothing of tokio.
#[tokio::test]
async fn a_call_can_be_awaited_outside_the_runtime_of_its_connection() {
    let (client, _) = fake(|_, _| (200, "application/json", answer("GET /api/server/ping"))).await;
    let ping = tokio::task::spawn_blocking(move || {
        let bare = tokio::runtime::Builder::new_current_thread().build().unwrap();
        bare.block_on(client.server_ping())
    });
    assert_eq!(ping.await.unwrap().unwrap().version, "test");
}

#[tokio::test]
async fn a_missing_socket_is_a_connect_error() {
    let socket = std::env::temp_dir().join("vibest-api-no-such.sock");
    let client = Client::new(Socket::new(socket, Handle::current()));
    let error = client.server_ping().await.expect_err("nothing answers there");
    assert!(matches!(error, Error::Connect(_)));
    assert_eq!(error.message(), "vibest is not running");
}

#[tokio::test]
async fn streams_events_until_the_stream_ends_and_subscribes_again() {
    let (client, seen) = fake(|_, path| {
        assert_eq!(path, "/api/event");
        let mut events = samples()["events"].as_array().unwrap().clone();
        events[0]["data"]["invented"] = 1.into();
        let body = format!(
            "data: {}\n\n: keepalive\n\ndata: {{\"type\":\"project.invented\"}}\n\ndata: {}\n\nevent: effect/http-api/stream/failure\ndata: {{\"_tag\":\"Fail\"}}\n\n",
            events[0], events[2]
        );
        (200, "text/event-stream", body)
    })
    .await;
    for _ in 0..2 {
        let mut events = client.event_subscribe().await.unwrap();
        assert!(matches!(events.next().await, Some(Ok(Event::ServerConnected(_)))));
        assert!(matches!(events.next().await, Some(Ok(Event::IssueUpdated(_)))));
        assert!(matches!(events.next().await, Some(Err(Error::Stream(cause))) if cause.contains("Fail")));
        assert!(events.next().await.is_none());
    }
    assert_eq!(seen.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn lists_folders_suggestions_and_clones_a_repository() {
    let (client, seen) = fake(|method, path| match (method, path) {
        ("GET", "/api/fs/directory") => (
            200,
            "application/json",
            serde_json::json!({
                "data": [{ "name": "code", "repository": false }, { "name": ".dotfiles", "repository": true }],
                "cursor": {},
                "directory": "/Users/mira",
                "userHome": "/Users/mira",
            })
            .to_string(),
        ),
        ("GET", "/api/fs/directory?directory=%2FUsers%2Fmira%2Fcode") => (
            200,
            "application/json",
            serde_json::json!({
                "data": [{ "name": "kiln", "repository": true }],
                "cursor": {},
                "directory": "/Users/mira/code",
                "userHome": "/Users/mira",
            })
            .to_string(),
        ),
        ("GET", "/api/fs/directory?directory=%2FUsers%2Fmira%2FDocuments") => (
            403,
            "application/json",
            serde_json::json!({
                "_tag": "DirectoryUnreadable",
                "message": "permission denied",
            })
            .to_string(),
        ),
        ("GET", "/api/project/suggestion") => (
            200,
            "application/json",
            serde_json::json!({
                "data": [{ "directory": "/Users/mira/code/kiln" }],
                "cursor": {},
            })
            .to_string(),
        ),
        ("POST", "/api/project/clone") => (
            200,
            "text/event-stream",
            "data: {\"progress\":\"Receiving objects: 42%\"}\n\ndata: {\"projectId\":\"prj_000000000001TestTestTestTe\",\"directory\":\"/Users/mira/code/tern\"}\n\n".into(),
        ),
        _ => (404, "application/json", "{}".into()),
    })
    .await;
    let target = Target::environment("981fde06-f4b0-4c6f-be1b-ee0aa9d668cc");
    let home = client.fs_directory(&target, None).await.unwrap();
    assert_eq!(home.user_home, "/Users/mira");
    assert_eq!(home.data.len(), 2);
    let code = client.fs_directory(&target, Some("/Users/mira/code")).await.unwrap();
    assert!(code.data[0].repository);
    let denied = client
        .fs_directory(&target, Some("/Users/mira/Documents"))
        .await
        .unwrap_err();
    assert!(matches!(denied, Error::Api { status: 403, ref tag, .. } if tag == "DirectoryUnreadable"));
    let suggestions = client.project_suggestion(&target).await.unwrap();
    assert_eq!(suggestions[0].directory, "/Users/mira/code/kiln");
    let input = ProjectCloneInput {
        url: "git@git.example.com:mira/tern.git".into(),
        directory: Some("/Users/mira/code/tern".into()),
    };
    let mut clones = client.project_clone(&target, &input).await.unwrap();
    assert_eq!(
        clones.next().await.unwrap().unwrap(),
        vibest_api::CloneStep::Progress {
            progress: "Receiving objects: 42%".into()
        }
    );
    assert_eq!(
        clones.next().await.unwrap().unwrap(),
        vibest_api::CloneStep::Cloned {
            project_id: "prj_000000000001TestTestTestTe".into(),
            directory: "/Users/mira/code/tern".into(),
        }
    );
    assert!(clones.next().await.is_none());
    assert_eq!(
        seen.lock().unwrap()[4].headers["vibest-environment-id"],
        "981fde06-f4b0-4c6f-be1b-ee0aa9d668cc"
    );
}

#[tokio::test]
async fn decodes_project_clone_stream_failure() {
    let (client, _) = fake(|_, _| {
        (
            200,
            "text/event-stream",
            "data: {\"progress\":\"Cloning into '/tmp/tern'...\"}\n\nevent: effect/http-api/stream/failure\ndata: [{\"_tag\":\"Fail\",\"error\":{\"_tag\":\"ProjectCloneFailed\",\"message\":\"git clone git@example.com:mira/tern.git: fatal: repository not found\"}}]\n\n".into(),
        )
    })
    .await;
    let input = ProjectCloneInput {
        url: "git@example.com:mira/tern.git".into(),
        directory: None,
    };
    let mut clones = client.project_clone(&Target::default(), &input).await.unwrap();
    assert!(matches!(
        clones.next().await,
        Some(Ok(vibest_api::CloneStep::Progress { .. }))
    ));
    assert!(matches!(
        clones.next().await,
        Some(Err(Error::Stream(message))) if message == "git clone git@example.com:mira/tern.git: fatal: repository not found"
    ));
}

#[tokio::test]
async fn invites_lists_and_removes_devices_on_this_environment() {
    let device_id = "00000000-0000-4000-8000-000000000011";
    let (client, seen) = fake(|method, path| match (method, path) {
        ("POST", "/api/environment/invite") => (
            200,
            "application/json",
            serde_json::json!({
                "code": "vbi1_code",
                "name": "macbook",
                "expiresAt": 1_800_000_600_000_i64,
                "url": "vibest://connect?link=example",
            })
            .to_string(),
        ),
        ("GET", "/api/device") => (
            200,
            "application/json",
            serde_json::json!({
                "data": [
                    {
                        "deviceId": "00000000-0000-4000-8000-000000000010",
                        "name": "m1",
                        "connected": true,
                        "createdAt": 1_799_000_000_000_i64,
                    },
                    {
                        "deviceId": "00000000-0000-4000-8000-000000000011",
                        "name": "iPhone",
                        "connected": true,
                        "createdAt": 1_799_500_000_000_i64,
                        "usedAt": 1_800_000_000_000_i64,
                    }
                ],
                "cursor": {},
            })
            .to_string(),
        ),
        ("DELETE", "/api/device/00000000-0000-4000-8000-000000000011") => (
            200,
            "application/json",
            serde_json::json!({
                "deviceId": "00000000-0000-4000-8000-000000000011",
                "name": "iPhone",
            })
            .to_string(),
        ),
        _ => (404, "application/json", "{}".into()),
    })
    .await;

    let invited = client.environment_invite().await.unwrap();
    assert_eq!(invited.url.as_deref(), Some("vibest://connect?link=example"));
    let devices = client.device_list().await.unwrap();
    assert_eq!(devices.data.len(), 2);
    assert!(devices.data[0].used_at.is_none());
    assert!(devices.data[1].used_at.is_some());
    let removed = client.device_remove(device_id).await.unwrap();
    assert_eq!(removed.name, "iPhone");

    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 3);
    assert!(
        seen.iter()
            .all(|req| req.headers.get("vibest-environment-id").is_none())
    );
}

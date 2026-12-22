//! The connection loop against the fake Api and, through the real client, a fake vibestd on a temporary Unix socket:
//! no vibestd, no ~/.vibest.

use std::convert::Infallible;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http_body_util::Full;
use hyper::{
    Request, Response,
    body::{Body, Frame, Incoming},
    service::service_fn,
};
use hyper_util::rt::TokioIo;
use serde_json::Value;
use tokio::net::UnixListener;
use tokio::sync::{Notify, watch};
use tokio::task::LocalSet;
use vibest_api::Client;
use vibest_desktop::fake::{FakeApi, Stream};
use vibest_desktop::live::{Live, Problem, Snapshot};
use vibest_state::watch::RECONNECTING;

const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
const MINI: &str = "00000000-0000-4000-8000-000000000002";

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

async fn until(receiver: &mut watch::Receiver<Arc<Snapshot>>, done: impl Fn(&Snapshot) -> bool) -> Arc<Snapshot> {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let snapshot = receiver.borrow_and_update().clone();
            if done(&snapshot) {
                return snapshot;
            }
            receiver.changed().await.unwrap();
        }
    })
    .await
    .unwrap_or_else(|_| panic!("the snapshot never got there: {:?}", receiver.borrow()))
}

#[tokio::test]
async fn reads_each_machine_once_and_again_after_a_reconnect() {
    let api = FakeApi::from_state_fixture(&fixture("attention")).unwrap();
    let events = match api.0.borrow_mut().streams.pop_front() {
        Some(Stream::Events { events, .. }) => events,
        other => panic!("{other:?}"),
    };
    api.0.borrow_mut().streams.extend([
        Stream::Events {
            events: events.clone(),
            open: false,
        },
        Stream::Events { events, open: true },
    ]);
    let wake = Arc::new(Notify::new());
    let (live, mut snapshots) = Live::new(api.clone(), Duration::from_millis(10), wake);
    LocalSet::new()
        .run_until(async move {
            tokio::task::spawn_local(live.run());
            until(&mut snapshots, |s| s.state.note == RECONNECTING).await;
            api.0.borrow_mut().calls.clear();
            let snapshot = until(&mut snapshots, |s| s.state.note.is_empty() && s.attention.len() == 2).await;
            assert_eq!(snapshot.state.projects.len(), 4);
            assert_eq!(snapshot.problem, None);
            let calls = api.0.borrow().calls.clone();
            let count = |call: &str| calls.iter().filter(|c| c.split(' ').next() == Some(call)).count();
            assert_eq!(count("subscribe"), 1);
            for read in ["lists", "attention", "automations"] {
                assert_eq!(count(read), 2, "one {read} call per machine");
            }
            assert_eq!(count("issues"), 4);
        })
        .await;
}

#[tokio::test]
async fn a_machine_that_fails_is_read_again_alone_while_the_others_stay_live() {
    let api = FakeApi::from_state_fixture(&fixture("attention")).unwrap();
    api.0.borrow_mut().failing.insert(MINI.into());
    let (live, mut snapshots) = Live::new(api.clone(), Duration::from_millis(10), Arc::new(Notify::new()));
    LocalSet::new()
        .run_until(async move {
            tokio::task::spawn_local(live.run());
            let local = until(&mut snapshots, |s| s.state.note.is_empty()).await;
            assert_eq!(local.attention.keys().collect::<Vec<_>>(), [LOCAL]);
            api.0.borrow_mut().failing.clear();
            until(&mut snapshots, |s| s.attention.contains_key(MINI)).await;
            let calls = api.0.borrow().calls.clone();
            assert_eq!(calls.iter().filter(|c| *c == "subscribe").count(), 1);
            assert_eq!(calls.iter().filter(|c| **c == format!("lists {LOCAL}")).count(), 1);
        })
        .await;
}

#[tokio::test]
async fn applies_attention_rows_without_reading_attention_again() {
    let fixture = fixture("attention");
    let api = FakeApi::from_state_fixture(&fixture).unwrap();
    let (environment_id, list) = fixture["attention"].as_object().unwrap().iter().next().unwrap();
    let asked = list[0].clone();
    let row = |attention: Value| {
        serde_json::from_value(serde_json::json!({
            "type": "attention.updated",
            "eventId": "evt_000000000099FixtureFixture",
            "createdAt": 99,
            "environmentId": environment_id,
            "data": { "attention": attention },
        }))
        .unwrap()
    };
    let mut opened = asked.clone();
    opened["attentionId"] = "att_000000000099FixtureFixture".into();
    let mut resolved = asked.clone();
    resolved["resolvedAt"] = 99.into();
    if let Some(Stream::Events { events, .. }) = api.0.borrow_mut().streams.front_mut() {
        events.extend([row(opened), row(resolved)]);
    }
    let wake = Arc::new(Notify::new());
    let (live, mut snapshots) = Live::new(api.clone(), Duration::from_millis(10), wake);
    let key = environment_id.clone();
    LocalSet::new()
        .run_until(async move {
            tokio::task::spawn_local(live.run());
            let snapshot = until(&mut snapshots, |s| {
                s.attention.get(&key).is_some_and(|l| {
                    l.first()
                        .is_some_and(|a| a.attention_id.as_str() == "att_000000000099FixtureFixture")
                })
            })
            .await;
            let ids: Vec<&str> = snapshot.attention[&key]
                .iter()
                .map(|a| a.attention_id.as_str())
                .collect();
            assert!(!ids.contains(&asked["attentionId"].as_str().unwrap()));
            let calls = api.0.borrow().calls.clone();
            assert_eq!(calls.iter().filter(|c| c.starts_with("attention ")).count(), 2);
        })
        .await;
}

#[tokio::test]
async fn shows_not_running_and_a_refusal_and_retries_at_once_when_woken() {
    let api = FakeApi::default();
    api.0.borrow_mut().streams.push_back(Stream::Refused {
        tag: "ProtocolRejected".into(),
        message: "vibest is newer than this app".into(),
        action: Some("vibest upgrade".into()),
    });
    let wake = Arc::new(Notify::new());
    let (live, mut snapshots) = Live::new(api.clone(), Duration::from_secs(3600), wake.clone());
    LocalSet::new()
        .run_until(async move {
            tokio::task::spawn_local(live.run());
            let refused = until(&mut snapshots, |s| s.problem.is_some()).await;
            assert_eq!(
                refused.problem,
                Some(Problem::Refused {
                    message: "vibest is newer than this app".into(),
                    action: Some("vibest upgrade".into())
                })
            );
            wake.notify_one();
            until(&mut snapshots, |s| s.problem == Some(Problem::NotRunning)).await;
        })
        .await;
}

/// A response body that never ends when `open`.
struct Reply {
    text: Full<Bytes>,
    open: bool,
}

impl Body for Reply {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        match Pin::new(&mut self.text).poll_frame(cx) {
            Poll::Ready(None) if self.open => Poll::Pending,
            polled => polled,
        }
    }
}

/// A fake vibestd answering `answer(path, connection)`, where `connection` counts event subscriptions. The first event
/// stream ends at once and the later ones stay open.
async fn fake_vibestd(answer: fn(&str, usize) -> (&'static str, String)) -> Client {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let socket: PathBuf = std::env::temp_dir().join(format!(
        "vibest-desktop-{}-{}.sock",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let subscriptions = Arc::new(AtomicUsize::new(0));
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let subscriptions = subscriptions.clone();
            tokio::spawn(async move {
                let service = service_fn(move |request: Request<Incoming>| {
                    let path = request.uri().path().to_string();
                    let count = match path.as_str() {
                        "/api/event" => subscriptions.fetch_add(1, Ordering::Relaxed) + 1,
                        _ => subscriptions.load(Ordering::Relaxed),
                    };
                    let open = path == "/api/event" && count > 1;
                    async move {
                        let (content_type, body) = answer(&path, count);
                        let response = Response::builder()
                            .header("content-type", content_type)
                            .body(Reply {
                                text: Full::new(Bytes::from(body)),
                                open,
                            })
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
    Client::new(socket)
}

fn project(n: u32) -> Value {
    serde_json::json!({
        "projectId": format!("prj_{n:012x}FixtureFixture"),
        "directory": format!("/work/p{n}"),
        "archivedAt": null,
        "repositories": [{ "path": format!("/work/p{n}"), "identity": null }],
    })
}

#[tokio::test]
async fn reconnects_to_a_vibestd_whose_stream_ended_and_reads_its_lists_again() {
    let client = fake_vibestd(|path, connection| {
        let page = |data: Value| serde_json::json!({ "cursor": {}, "data": data }).to_string();
        match path {
            "/api/event" => {
                let connected = serde_json::json!({
                    "type": "server.connected", "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
                    "environmentId": LOCAL, "data": { "stream": format!("s{connection}") },
                });
                ("text/event-stream", format!("data: {connected}\n\n"))
            }
            "/api/environment" => (
                "application/json",
                serde_json::json!({ "cursor": {}, "environmentId": LOCAL, "data": [], "guests": [] }).to_string(),
            ),
            "/api/project" => (
                "application/json",
                page(Value::Array((1..=connection as u32).map(project).collect())),
            ),
            "/api/session/status" => ("application/json", "{}".into()),
            "/api/server/ping" => (
                "application/json",
                serde_json::from_str::<Value>(include_str!("../../api/tests/samples.json")).unwrap()["answers"]
                    ["GET /api/server/ping"]
                    .to_string(),
            ),
            "/api/session" => (
                "application/json",
                serde_json::json!({ "cursor": {}, "data": [], "environments": [] }).to_string(),
            ),
            _ => ("application/json", page(Value::Array(vec![]))),
        }
    })
    .await;
    use vibest_desktop::api::Api;
    client.lists(LOCAL, true).await.unwrap();
    let (live, mut snapshots) = Live::new(client, Duration::from_millis(10), Arc::new(Notify::new()));
    LocalSet::new()
        .run_until(async move {
            tokio::task::spawn_local(live.run());
            let again = until(&mut snapshots, |s| s.state.projects.len() == 2).await;
            assert_eq!(again.state.local_environment_id.as_deref(), Some(LOCAL));
        })
        .await;
}

#[tokio::test]
async fn reads_the_issues_of_a_project_added_after_the_lists() {
    let samples: Value = serde_json::from_str(include_str!("../../api/tests/samples.json")).unwrap();
    let added = project(7);
    let project_id = added["projectId"].as_str().unwrap().to_string();
    let mut issue = samples["answers"]["GET /api/issue"]["data"][0].clone();
    issue["projectId"] = project_id.clone().into();
    let event = |kind: &str, data: Value| {
        serde_json::from_value(serde_json::json!({
            "type": kind, "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
            "environmentId": LOCAL, "data": data,
        }))
        .unwrap()
    };
    let api = FakeApi::default();
    {
        let mut data = api.0.borrow_mut();
        data.inventory = Some(vibest_desktop::api::Inventory {
            local: LOCAL.into(),
            environments: vec![],
        });
        data.issues.insert(
            (LOCAL.into(), project_id.clone()),
            vec![serde_json::from_value(issue).unwrap()],
        );
        data.streams.push_back(Stream::Events {
            events: vec![
                event("server.connected", serde_json::json!({ "stream": "s1" })),
                event("project.updated", serde_json::json!({ "project": added })),
            ],
            open: true,
        });
    }
    let (live, mut snapshots) = Live::new(api.clone(), Duration::from_secs(3600), Arc::new(Notify::new()));
    LocalSet::new()
        .run_until(async move {
            tokio::task::spawn_local(live.run());
            let snapshot = until(&mut snapshots, |s| {
                s.issues
                    .get(&(LOCAL.to_string(), project_id.clone()))
                    .is_some_and(|i| i.len() == 1)
            })
            .await;
            assert_eq!(snapshot.state.projects.len(), 1);
        })
        .await;
}

#[tokio::test]
async fn applies_automation_rows_without_reading_automations_again() {
    let fixture = fixture("attention");
    let api = FakeApi::from_state_fixture(&fixture).unwrap();
    let environment_id = fixture["attention"].as_object().unwrap().keys().next().unwrap().clone();
    let automation = |id: &str, status: &str| {
        serde_json::json!({
            "automationId": id, "name": "PR gate", "projectId": "prj_000000000001TestTestTestTe",
            "actor": {"type": "user"}, "trigger": {"type": "every", "every": "5m"}, "timeZone": "UTC",
            "action": {"type": "prompt", "prompt": "Check the PR"}, "status": status, "nextDueAt": 4000000000000u64,
            "runCount": 0, "failures": 0, "createdAt": 1, "updatedAt": 1,
        })
    };
    let row = |kind: &str, data: Value| {
        serde_json::from_value(serde_json::json!({
            "type": kind,
            "eventId": "evt_000000000099FixtureFixture",
            "createdAt": 99,
            "environmentId": environment_id,
            "data": data,
        }))
        .unwrap()
    };
    let (kept, gone) = ("aut_000000000001TestTestTestTe", "aut_000000000002TestTestTestTe");
    if let Some(Stream::Events { events, .. }) = api.0.borrow_mut().streams.front_mut() {
        events.extend([
            row(
                "automation.updated",
                serde_json::json!({ "automation": automation(kept, "active") }),
            ),
            row(
                "automation.updated",
                serde_json::json!({ "automation": automation(gone, "active") }),
            ),
            row(
                "automation.removed",
                serde_json::json!({ "automationId": gone, "projectId": "prj_000000000001TestTestTestTe" }),
            ),
            row(
                "automation.updated",
                serde_json::json!({ "automation": automation(kept, "paused") }),
            ),
        ]);
    }
    let (live, mut snapshots) = Live::new(api.clone(), Duration::from_secs(3600), Arc::new(Notify::new()));
    LocalSet::new()
        .run_until(async move {
            tokio::task::spawn_local(live.run());
            let snapshot = until(&mut snapshots, |s| {
                s.automations
                    .get(&environment_id)
                    .is_some_and(|l| l.len() == 1 && serde_json::to_value(&l[0]).unwrap()["status"] == "paused")
            })
            .await;
            assert_eq!(snapshot.automations[&environment_id][0].automation_id.as_str(), kept);
            let calls = api.0.borrow().calls.clone();
            assert_eq!(calls.iter().filter(|c| c.starts_with("automations ")).count(), 2);
        })
        .await;
}

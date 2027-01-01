//! From apps/vibest-desktop/crates/app/tests/live.rs.
//!
//! The connection loop against a fake vibestd played from memory: no vibestd, no ~/.vibest.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use tokio::sync::{Notify, mpsc, watch};
use vibest_api::{Client, Request, Sending, Target, Transport};
use vibest_client::cores::Cores;
use vibest_client::fake::{FakeVibestd, Stream, page};
use vibest_client::live::{Live, Problem, RETRY, Snapshot};
use vibest_state::harness::harness_view;
use vibest_state::model::{AgentStatus, environment_place};
use vibest_state::watch::{List, RECONNECTING, unread_lines, why_unread};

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

/// Runs the connection loop: its snapshots, and what wakes it.
fn follow(vibestd: &FakeVibestd, retry: Duration) -> (watch::Receiver<Arc<Snapshot>>, Arc<Notify>) {
    let wake = Arc::new(Notify::new());
    let (live, snapshots) = Live::new(vibestd.client(), retry, wake.clone());
    tokio::spawn(live.run());
    (snapshots, wake)
}

const SOON: Duration = Duration::from_millis(10);
const NEVER: Duration = Duration::from_secs(3600);

fn event(kind: &str, environment_id: &str, data: Value) -> Value {
    json!({
        "type": kind,
        "eventId": "evt_000000000099FixtureFixture",
        "createdAt": 99,
        "environmentId": environment_id,
        "data": data,
    })
}

fn connected(stream: &str) -> Value {
    event("server.connected", LOCAL, json!({ "stream": stream }))
}

#[tokio::test]
async fn reads_each_machine_once_and_again_after_a_reconnect() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
    let events = match vibestd.data().streams.pop_front() {
        Some(Stream::Events { events, .. }) => events,
        other => panic!("{other:?}"),
    };
    vibestd.data().streams.extend([
        Stream::Events {
            events: events.clone(),
            open: false,
        },
        Stream::Events { events, open: true },
    ]);
    let (mut snapshots, wake) = follow(&vibestd, NEVER);
    until(&mut snapshots, |s| s.state.note == RECONNECTING).await;
    vibestd.data().requests.clear();
    wake.notify_one();
    // Eight lists of each of the two machines.
    let snapshot = until(&mut snapshots, |s| s.state.note.is_empty() && s.state.lists.len() == 16).await;
    assert_eq!(snapshot.state.projects.len(), 4);
    assert_eq!(snapshot.attention.len(), 2);
    assert_eq!(snapshot.problem, None);
    assert_eq!(vibestd.asked("GET /api/event").len(), 1);
    for listing in ["project", "session/status", "attention", "automation", "issue"] {
        let asked = vibestd.asked(&format!("GET /api/{listing}")).len();
        assert_eq!(asked, 2, "one {listing} listing per machine");
    }
    let sessions = vibestd.asked("GET /api/session");
    for at in [LOCAL, MINI] {
        let here = sessions
            .iter()
            .filter(|r| r.target.environment_id.as_deref() == Some(at));
        let filters: Vec<_> = here
            .map(|r| (r.path.contains("stopped=true"), r.path.contains("archived=false")))
            .collect();
        assert_eq!(filters, [(false, false), (true, true)]);
    }
}

/// A vibestd that holds the answers to one question back until it is released.
struct Slow {
    server: FakeVibestd,
    /// In the path of the question.
    question: &'static str,
    started: Arc<Notify>,
    release: Arc<Notify>,
}

impl Transport for Slow {
    fn send(&self, request: Request) -> Sending<'_> {
        let is_slow = request.path.contains(self.question);
        let answer = self.server.send(request);
        if !is_slow {
            return answer;
        }
        Box::pin(async move {
            self.started.notify_one();
            self.release.notified().await;
            answer.await
        })
    }
}

#[tokio::test]
async fn sessions_show_before_their_statuses_and_a_newer_status_wins_over_the_old_answer() {
    let fixture: Value = serde_json::from_str(include_str!("../../state/fixtures/chat.json")).unwrap();
    let server = FakeVibestd::from_state_fixture(&fixture);
    let release = Arc::new(Notify::new());
    let client = Client::new(Slow {
        server: server.clone(),
        question: "/session/status",
        started: Arc::default(),
        release: release.clone(),
    });
    let (live, mut snapshots) = Live::new(client, NEVER, Arc::default());
    tokio::spawn(live.run());
    let status_of = |snapshot: &Snapshot, at: usize| {
        let session = &snapshot.state.sessions[at];
        (session.status, session.branch.clone())
    };
    let listed = until(&mut snapshots, |s| s.state.note.is_empty()).await;
    assert_eq!(status_of(&listed, 0), (AgentStatus::Unknown, String::new()));
    assert_eq!(status_of(&listed, 1), (AgentStatus::Unknown, String::new()));

    let mut newer = fixture["steps"][2]["lists"]["statuses"][1].clone();
    newer["status"] = json!("blocked");
    server.say(&[event("session.status", LOCAL, json!({ "status": newer }))]);
    until(&mut snapshots, |s| s.state.sessions[1].status == AgentStatus::Blocked).await;
    release.notify_one();
    let all = until(&mut snapshots, |s| {
        s.state.lists.contains_key(&(LOCAL.into(), List::Statuses))
    })
    .await;
    assert_eq!(status_of(&all, 0), (AgentStatus::Working, "fix/retry".into()));
    assert_eq!(status_of(&all, 1), (AgentStatus::Blocked, String::new()));
}

#[tokio::test]
async fn running_agents_show_before_history_and_a_stop_wins_over_its_old_answer() {
    let fixture: Value = serde_json::from_str(include_str!("../../state/fixtures/chat.json")).unwrap();
    let server = FakeVibestd::from_state_fixture(&fixture);
    let mut stopped = fixture["steps"][2]["lists"]["sessions"][0].clone();
    stopped["state"] = json!("stopped");
    stopped["terminal"] = Value::Null;
    let id = stopped["sessionId"].as_str().unwrap();
    let stop = format!("POST /api/session/{id}/stop");
    let update = event("session.updated", LOCAL, json!({ "session": stopped }));
    server.data().after.insert(stop.clone(), vec![update]);
    server.data().answers.insert(stop, json!({ "sessionId": id }));
    let started = Arc::new(Notify::new());
    let release = Arc::new(Notify::new());
    let client = Client::new(Slow {
        server,
        question: "stopped=true",
        started: started.clone(),
        release: release.clone(),
    });
    let (live, mut snapshots) = Live::new(client.clone(), NEVER, Arc::default());
    tokio::spawn(live.run());
    tokio::time::timeout(Duration::from_secs(5), started.notified())
        .await
        .unwrap();
    let running = until(&mut snapshots, |s| {
        s.state.note.is_empty() && s.state.sessions.len() == 2
    })
    .await;
    assert!(running.state.earlier.is_empty());
    client.session_stop(&Target::environment(LOCAL), id).await.unwrap();
    until(&mut snapshots, |s| !s.state.earlier.is_empty()).await;
    release.notify_one();
    let both = until(&mut snapshots, |s| {
        s.state.lists.contains_key(&(LOCAL.into(), List::Earlier))
    })
    .await;
    assert_eq!(both.state.sessions.len(), 1);
    assert!(both.state.earlier.values().any(|s| s.is(LOCAL, id)));
}

#[tokio::test]
async fn a_session_is_known_by_the_address_of_its_terminal() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut snapshots, _) = follow(&vibestd, SOON);
    let snapshot = until(&mut snapshots, |s| !s.state.sessions.is_empty()).await;
    for session in &snapshot.state.sessions {
        let terminal = serde_json::to_value(&session.session.terminal).unwrap();
        assert_eq!(session.address.as_deref(), terminal["target"]["address"].as_str());
    }
}

#[tokio::test]
async fn a_machine_that_joins_herdr_core_after_it_connected_gets_its_place() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
    let shown = |here: Value| {
        let mut data = vibestd.data();
        let machines = data.answers.get_mut("GET /api/environment").unwrap();
        machines["data"][0]["here"] = json!([here]);
    };
    shown(json!({ "runtime": "hc", "visible": false, "note": "mac-mini's agents are not in herdr-core here" }));
    let (mut snapshots, _) = follow(&vibestd, Duration::from_millis(50));
    let machine = |s: &Snapshot| environment_place(&s.state, MINI).machine;
    let snapshot = until(&mut snapshots, |s| s.state.lists.len() == 16).await;
    assert_eq!(machine(&snapshot), None);
    shown(json!({ "runtime": "hc", "visible": true, "as": "mac-mini" }));
    until(&mut snapshots, |s| machine(s).as_deref() == Some("mac-mini")).await;
}

#[tokio::test]
async fn a_list_that_fails_says_why_and_is_read_again_alone() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
    let projects = format!("GET /api/project {MINI}");
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "mac-mini does not answer" });
    let answer = vibestd.data().answers.insert(projects.clone(), refusal).unwrap();
    let (mut snapshots, _) = follow(&vibestd, SOON);
    let of_mini = |s: &Snapshot| s.state.projects.iter().any(|p| p.environment_id == MINI);
    let why = |s: &Snapshot| why_unread(&s.state, MINI, List::Projects).map(String::from);
    let failed = until(&mut snapshots, |s| why(s).is_some() && s.attention.len() == 2).await;
    assert_eq!(why(&failed).as_deref(), Some("mac-mini does not answer"));
    assert!(!of_mini(&failed) && !failed.state.projects.is_empty());
    vibestd.data().answers.insert(projects, answer);
    let again = until(&mut snapshots, of_mini).await;
    assert_eq!(why(&again), None);
    assert_eq!(vibestd.asked("GET /api/event").len(), 1);
    assert_eq!(vibestd.asked("GET /api/attention").len(), 2);
    let asked = vibestd.asked("GET /api/project");
    let local = asked
        .iter()
        .filter(|r| r.target.environment_id.as_deref() == Some(LOCAL));
    assert_eq!(local.count(), 1);
}

#[tokio::test]
async fn a_machine_that_cannot_list_its_harnesses_shows_the_rest() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "no such operation" });
    vibestd
        .data()
        .answers
        .insert(format!("GET /api/harness {MINI}"), refusal);
    let (mut snapshots, _) = follow(&vibestd, NEVER);
    let snapshot = until(&mut snapshots, |s| s.state.lists.len() == 16).await;
    assert_eq!((snapshot.state.projects.len(), snapshot.attention.len()), (4, 2));
    let view = harness_view(&snapshot.state, MINI);
    assert!(view.failed && !view.loading);
    assert_eq!(view.why.as_deref(), Some("no such operation"));
    let said = unread_lines(&snapshot.state, &List::Harnesses);
    assert_eq!(said, ["Couldn't load harnesses from mac-mini: no such operation"]);
}

#[tokio::test]
async fn applies_attention_rows_without_reading_attention_again() {
    let fixture = fixture("attention");
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let (environment_id, list) = fixture["attention"].as_object().unwrap().iter().next().unwrap();
    let asked = list[0].clone();
    let row = |attention: Value| event("attention.updated", environment_id, json!({ "attention": attention }));
    let mut opened = asked.clone();
    opened["attentionId"] = "att_000000000099FixtureFixture".into();
    let mut resolved = asked.clone();
    resolved["resolvedAt"] = 99.into();
    if let Some(Stream::Events { events, .. }) = vibestd.data().streams.front_mut() {
        events.extend([row(opened), row(resolved)]);
    }
    let (mut snapshots, _) = follow(&vibestd, SOON);
    let snapshot = until(&mut snapshots, |s| {
        s.attention.get(environment_id).is_some_and(|l| {
            l.first()
                .is_some_and(|a| a.attention_id.as_str() == "att_000000000099FixtureFixture")
        })
    })
    .await;
    let ids: Vec<&str> = snapshot.attention[environment_id]
        .iter()
        .map(|a| a.attention_id.as_str())
        .collect();
    assert!(!ids.contains(&asked["attentionId"].as_str().unwrap()));
    assert_eq!(vibestd.asked("GET /api/attention").len(), 2);
}

#[tokio::test]
async fn shows_not_running_and_a_refusal_and_retries_at_once_when_woken() {
    let vibestd = FakeVibestd::default();
    vibestd.data().streams.push_back(Stream::Refused(json!({
        "_tag": "ProtocolRejected",
        "message": "vibest is newer than this app",
        "action": "vibest upgrade",
    })));
    let (mut snapshots, wake) = follow(&vibestd, NEVER);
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
}

#[tokio::test]
async fn tells_whether_the_app_or_vibest_is_too_old_from_protocol_numbers() {
    let vibestd = FakeVibestd::default();
    vibestd.data().streams.extend([
        Stream::Refused(json!({
            "_tag": "ProtocolRejected",
            "protocol": 76,
            "callerProtocol": "75",
            "message": "the caller runs an older vibest",
            "action": "run vibest server restart --agents",
        })),
        Stream::Refused(json!({
            "_tag": "ProtocolRejected",
            "protocol": 74,
            "callerProtocol": "75",
            "message": "vibestd is older",
            "action": "vibest upgrade",
        })),
        Stream::Refused(json!({ "_tag": "ServerStopping", "message": "vibestd is stopping" })),
        Stream::Refused(json!({
            "_tag": "ProtocolRejected",
            "protocol": 75,
            "callerProtocol": "74",
            "generation": 44,
            "message": "generation mismatch",
            "action": "vibest upgrade",
        })),
    ]);
    let (mut snapshots, wake) = follow(&vibestd, NEVER);
    until(&mut snapshots, |s| s.problem == Some(Problem::AppTooOld)).await;
    wake.notify_one();
    until(&mut snapshots, |s| s.problem == Some(Problem::VibestTooOld)).await;
    wake.notify_one();
    // It stops for its update, and is as old as before.
    let stopping = until(&mut snapshots, |s| matches!(s.problem, Some(Problem::Refused { .. }))).await;
    assert!(stopping.is_vibest_older);
    wake.notify_one();
    let refused = until(&mut snapshots, |s| !s.is_vibest_older).await;
    assert_eq!(
        refused.problem,
        Some(Problem::Refused {
            message: "generation mismatch".into(),
            action: Some("vibest upgrade".into()),
        })
    );
}

fn project(n: u32) -> Value {
    json!({
        "projectId": format!("prj_{n:012x}FixtureFixture"),
        "directory": format!("/work/p{n}"),
        "archivedAt": null,
        "repositories": [{ "path": format!("/work/p{n}"), "identity": null }],
    })
}

/// A vibestd with one machine, no rows but what `answers` adds, and one event stream.
fn one_machine(answers: Value, stream: Stream) -> FakeVibestd {
    let vibestd = FakeVibestd::from_state_fixture(&json!({
        "steps": [
            { "inventory": { "environmentId": LOCAL, "data": [] } },
            { "lists": { "environmentId": LOCAL, "projects": [], "sessions": [], "statuses": [], "harnesses": [] } },
        ],
        "answers": answers,
    }));
    vibestd.data().streams.push_back(stream);
    vibestd
}

#[tokio::test]
async fn reconnects_to_a_vibestd_whose_stream_ended_and_reads_its_lists_again() {
    let projects = format!("GET /api/project {LOCAL}");
    let vibestd = one_machine(
        json!({ projects.clone(): page(&json!([project(1)])) }),
        Stream::Events {
            events: vec![connected("s1")],
            open: false,
        },
    );
    let (mut snapshots, wake) = follow(&vibestd, NEVER);
    until(&mut snapshots, |s| s.state.note == RECONNECTING).await;
    let both = page(&json!([project(1), project(2)]));
    vibestd.data().answers.insert(projects, both);
    vibestd.data().streams.push_back(Stream::Events {
        events: vec![connected("s2")],
        open: true,
    });
    wake.notify_one();
    let again = until(&mut snapshots, |s| s.state.projects.len() == 2).await;
    assert_eq!(again.state.local_environment_id.as_deref(), Some(LOCAL));
}

#[tokio::test(start_paused = true)]
async fn a_lost_connection_is_tried_at_once_and_then_every_three_seconds() {
    let stream = |open| Stream::Events {
        events: vec![connected("s1")],
        open,
    };
    let vibestd = one_machine(json!({}), stream(true));
    let (mut snapshots, _) = follow(&vibestd, RETRY);
    let tries = || vibestd.asked("GET /api/event").len();
    let short = Duration::from_millis(100);
    until(&mut snapshots, |s| s.state.note.is_empty()).await;
    tokio::time::sleep(RETRY).await;

    vibestd.hang_up();
    tokio::time::sleep(short).await;
    assert_eq!(tries(), 2);
    // It may be back in a moment: that it is not running is said after the next try.
    let lost = snapshots.borrow().clone();
    assert_eq!((lost.state.note.as_str(), &lost.problem), (RECONNECTING, &None));
    tokio::time::sleep(RETRY - short * 2).await;
    assert_eq!(tries(), 2);

    // One that is there and goes again is not asked at once.
    vibestd.data().streams.push_back(stream(false));
    tokio::time::sleep(short * 2).await;
    assert_eq!(tries(), 3);
    tokio::time::sleep(RETRY).await;
    assert_eq!(tries(), 4);
    until(&mut snapshots, |s| s.problem == Some(Problem::NotRunning)).await;
}

/// The loop on one machine with one project, whose lists are read: what it is asked through, and its snapshots.
async fn with_one_project(vibestd: &FakeVibestd) -> (mpsc::Sender<String>, watch::Receiver<Arc<Snapshot>>) {
    let (live, mut snapshots) = Live::new(vibestd.client(), SOON, Arc::default());
    let asks = live.asks();
    tokio::spawn(live.run());
    until(&mut snapshots, |s| s.state.projects.len() == 1 && s.issues.len() == 1).await;
    (asks, snapshots)
}

#[tokio::test]
async fn reads_the_projects_of_a_machine_once_more_when_asked() {
    let projects = format!("GET /api/project {LOCAL}");
    let vibestd = one_machine(
        json!({ projects.clone(): page(&json!([project(1)])) }),
        Stream::Events {
            events: vec![connected("s1")],
            open: true,
        },
    );
    let (asks, mut snapshots) = with_one_project(&vibestd).await;
    let mut known = project(1);
    known["repositories"][0]["identity"] = "github.com/acme/p1".into();
    let both = page(&json!([known, project(2)]));
    vibestd.data().answers.insert(projects, both);
    asks.send(LOCAL.into()).await.unwrap();
    let snapshot = until(&mut snapshots, |s| s.state.projects.len() == 2).await;
    let first = &snapshot.state.projects[0].project;
    assert!(first.repositories[0].identity.is_some());
    assert_eq!(vibestd.asked("GET /api/project").len(), 2);
}

#[tokio::test]
async fn a_question_for_the_projects_that_is_refused_is_not_asked_again() {
    let projects = format!("GET /api/project {LOCAL}");
    let vibestd = one_machine(
        json!({ projects.clone(): page(&json!([project(1)])) }),
        Stream::Events {
            events: vec![connected("s1")],
            open: true,
        },
    );
    let (asks, mut snapshots) = with_one_project(&vibestd).await;
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "it does not answer" });
    let added = event("project.updated", LOCAL, json!({ "project": project(2) }));
    vibestd.data().answers.insert(projects.clone(), refusal);
    vibestd.data().after.insert(projects, vec![added]);
    asks.send(LOCAL.into()).await.unwrap();
    // The events go on beside it.
    until(&mut snapshots, |s| s.state.projects.len() == 2).await;
    tokio::time::sleep(SOON * 10).await;
    assert_eq!(vibestd.asked("GET /api/project").len(), 2);
    let snapshot = snapshots.borrow().clone();
    assert_eq!(why_unread(&snapshot.state, LOCAL, List::Projects), None);
}

#[tokio::test]
async fn has_the_issues_of_a_project_added_after_the_lists() {
    let samples: Value = serde_json::from_str(include_str!("../../api/tests/samples.json")).unwrap();
    let added = project(7);
    let project_id = added["projectId"].as_str().unwrap().to_string();
    let mut issue = samples["answers"]["GET /api/issue"]["data"][0].clone();
    issue["projectId"] = project_id.clone().into();
    let vibestd = one_machine(
        json!({ format!("GET /api/issue {LOCAL}"): page(&json!([issue])) }),
        Stream::Events {
            events: vec![
                connected("s1"),
                event("project.updated", LOCAL, json!({ "project": added })),
            ],
            open: true,
        },
    );
    let (mut snapshots, _) = follow(&vibestd, NEVER);
    let snapshot = until(&mut snapshots, |s| s.state.projects.len() == 1 && !s.issues.is_empty()).await;
    assert_eq!(snapshot.issues[LOCAL][&project_id].len(), 1);
    assert_eq!(vibestd.asked("GET /api/issue").len(), 1);
}

#[tokio::test]
async fn applies_automation_rows_without_reading_automations_again() {
    let fixture = fixture("attention");
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let environment_id = fixture["attention"].as_object().unwrap().keys().next().unwrap();
    let project_id = "prj_000000000001TestTestTestTe";
    let updated = |id: &str, status: &str| {
        let automation = json!({
            "automationId": id, "name": "PR gate", "projectId": project_id,
            "actor": {"type": "user"}, "trigger": {"type": "every", "every": "5m"}, "timeZone": "UTC",
            "action": {"type": "prompt", "prompt": "Check the PR"}, "status": status, "nextDueAt": 4000000000000u64,
            "runCount": 0, "failures": 0, "createdAt": 1, "updatedAt": 1,
        });
        event(
            "automation.updated",
            environment_id,
            json!({ "automation": automation }),
        )
    };
    let (kept, gone) = ("aut_000000000001TestTestTestTe", "aut_000000000002TestTestTestTe");
    let removed = json!({ "automationId": gone, "projectId": project_id });
    if let Some(Stream::Events { events, .. }) = vibestd.data().streams.front_mut() {
        events.extend([
            updated(kept, "active"),
            updated(gone, "active"),
            event("automation.removed", environment_id, removed),
            updated(kept, "paused"),
        ]);
    }
    let (mut snapshots, _) = follow(&vibestd, NEVER);
    let snapshot = until(&mut snapshots, |s| {
        s.automations
            .get(environment_id)
            .is_some_and(|l| l.len() == 1 && serde_json::to_value(&l[0]).unwrap()["status"] == "paused")
    })
    .await;
    assert_eq!(snapshot.automations[environment_id][0].automation_id.as_str(), kept);
    assert_eq!(vibestd.asked("GET /api/automation").len(), 2);
}

fn remote_session(terminal: Value) -> Value {
    json!({
        "environmentId": MINI,
        "sessionId": "ses_000000000004FixtureFixture",
        "projectId": "prj_000000000017FixtureFixture",
        "parentSessionId": null,
        "title": "Plan the release",
        "agent": "coordinator",
        "harness": "pi",
        "provider": null,
        "model": null,
        "runtime": "hc",
        "directory": "/work",
        "terminal": terminal,
        "to": [],
        "task": null,
        "execution": null,
        "state": "running",
        "createdAt": 1,
        "activeAt": 1,
    })
}

fn remote_place(snapshot: &Snapshot) -> Result<String, String> {
    let session = snapshot
        .state
        .sessions
        .iter()
        .find(|s| s.is(MINI, "ses_000000000004FixtureFixture"))
        .expect("remote session listed");
    Cores::new(|_| None)
        .place(&session.session)
        .expect("session has terminal")
        .map(|place| place.address)
}

fn mini_session_reads(vibestd: &FakeVibestd) -> usize {
    vibestd
        .asked("GET /api/session")
        .into_iter()
        .filter(|r| r.target.environment_id.as_deref() == Some(MINI) && !r.path.contains("stopped=true"))
        .count()
}

fn visible_mini() -> Value {
    json!({
        "name": "mac-mini",
        "environmentId": MINI,
        "target": { "type": "ssh", "destination": "mac-mini" },
        "status": "connected",
        "here": [{ "runtime": "hc", "visible": true, "as": "mac-mini" }],
    })
}

fn mini_hc_sessions() -> (Value, Value) {
    (
        remote_session(json!({ "runtime": "hc", "environmentId": MINI, "target": { "address": "t4" } })),
        remote_session(json!({ "runtime": "hc", "target": { "address": "mac-mini/t4" } })),
    )
}

#[tokio::test(start_paused = true)]
async fn reads_sessions_again_when_hc_turns_visible_by_event_or_by_read() {
    let (unreachable, reachable) = mini_hc_sessions();
    let sessions_key = format!("GET /api/session {MINI}");
    let visible_env = visible_mini();

    let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
    vibestd
        .data()
        .answers
        .insert(sessions_key.clone(), page(&json!([unreachable.clone()])));
    let (mut snapshots, _) = follow(&vibestd, NEVER);
    let initial = until(&mut snapshots, |s| s.state.lists.len() == 16).await;
    assert!(remote_place(&initial).is_err());
    assert_eq!(mini_session_reads(&vibestd), 1);

    vibestd.say(&[event(
        "environment.updated",
        LOCAL,
        json!({ "environment": visible_env }),
    )]);
    until(&mut snapshots, |s| {
        environment_place(&s.state, MINI).machine.as_deref() == Some("mac-mini")
    })
    .await;
    assert_eq!(mini_session_reads(&vibestd), 1);

    vibestd
        .data()
        .answers
        .insert(sessions_key.clone(), page(&json!([reachable.clone()])));
    tokio::time::sleep(Duration::from_millis(900)).await;
    assert_eq!(mini_session_reads(&vibestd), 1);

    let after_event = until(&mut snapshots, |s| remote_place(s).as_deref() == Ok("mac-mini/t4")).await;
    assert_eq!(remote_place(&after_event).as_deref(), Ok("mac-mini/t4"));
    assert_eq!(mini_session_reads(&vibestd), 2);

    vibestd.say(&[event(
        "environment.updated",
        LOCAL,
        json!({ "environment": visible_env }),
    )]);
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert_eq!(mini_session_reads(&vibestd), 2);

    let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
    {
        let mut data = vibestd.data();
        data.answers.insert(sessions_key.clone(), page(&json!([unreachable])));
        data.answers.get_mut("GET /api/environment").unwrap()["data"][0]["here"] =
            json!([{ "runtime": "hc", "visible": false }]);
    }
    let (mut snapshots, _) = follow(&vibestd, Duration::from_millis(30));
    let initial = until(&mut snapshots, |s| s.state.lists.len() == 16).await;
    assert!(remote_place(&initial).is_err());
    assert_eq!(mini_session_reads(&vibestd), 1);

    {
        let mut data = vibestd.data();
        data.answers.insert(sessions_key, page(&json!([reachable])));
        data.answers.get_mut("GET /api/environment").unwrap()["data"][0]["here"] =
            json!([{ "runtime": "hc", "visible": true, "as": "mac-mini" }]);
    }
    let after_read = until(&mut snapshots, |s| remote_place(s).as_deref() == Ok("mac-mini/t4")).await;
    assert_eq!(remote_place(&after_read).as_deref(), Ok("mac-mini/t4"));
    assert_eq!(mini_session_reads(&vibestd), 2);
}

#[tokio::test(start_paused = true)]
async fn paired_session_and_environment_read_rereads_once_after_cache_window() {
    let (unreachable, reachable) = mini_hc_sessions();
    let sessions_key = format!("GET /api/session {MINI}");
    let paired_server = |first_session: &Value| {
        let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
        let mut data = vibestd.data();
        data.answers.insert(sessions_key.clone(), page(&json!([first_session])));
        data.after.insert(
            "GET /api/environment".into(),
            vec![json!({
                "answers": {
                    "GET /api/environment": {
                        "environmentId": LOCAL,
                        "data": [visible_mini()],
                        "guests": [],
                        "cursor": {},
                    }
                }
            })],
        );
        drop(data);
        vibestd
    };

    let vibestd = paired_server(&unreachable);
    let (mut snapshots, _) = follow(&vibestd, RETRY);
    let initial = until(&mut snapshots, |s| s.state.lists.len() == 16).await;
    assert!(remote_place(&initial).is_err());
    assert_eq!(mini_session_reads(&vibestd), 1);

    vibestd
        .data()
        .answers
        .insert(sessions_key.clone(), page(&json!([reachable.clone()])));
    tokio::time::sleep(Duration::from_millis(900)).await;
    assert_eq!(mini_session_reads(&vibestd), 1);

    let after = until(&mut snapshots, |s| remote_place(s).as_deref() == Ok("mac-mini/t4")).await;
    assert_eq!(remote_place(&after).as_deref(), Ok("mac-mini/t4"));
    assert_eq!(mini_session_reads(&vibestd), 2);
    tokio::time::sleep(Duration::from_secs(60)).await;
    assert_eq!(mini_session_reads(&vibestd), 2);

    let vibestd = paired_server(&unreachable);
    let (mut snapshots, _) = follow(&vibestd, RETRY);
    until(&mut snapshots, |s| s.state.lists.len() == 16).await;
    tokio::time::sleep(Duration::from_secs(10)).await;
    assert_eq!(mini_session_reads(&vibestd), 2);

    let vibestd = paired_server(&reachable);
    let (mut snapshots, _) = follow(&vibestd, RETRY);
    let placed = until(&mut snapshots, |s| s.state.lists.len() == 16).await;
    assert_eq!(remote_place(&placed).as_deref(), Ok("mac-mini/t4"));
    tokio::time::sleep(Duration::from_secs(10)).await;
    assert_eq!(mini_session_reads(&vibestd), 1);
}

#[tokio::test(start_paused = true)]
async fn read_joining_asks_every_three_seconds_for_half_a_minute_then_backs_off() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("attention"));
    vibestd.data().answers.get_mut("GET /api/environment").unwrap()["data"][0]["here"] =
        json!([{ "runtime": "hc", "visible": false }]);
    let (mut snapshots, _) = follow(&vibestd, RETRY);
    until(&mut snapshots, |s| s.state.lists.len() == 16).await;

    let env_reads = || vibestd.asked("GET /api/environment").len();
    let start = tokio::time::Instant::now();
    let expected_waits_secs = [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 6, 12, 24, 48];
    let mut elapsed = 0;
    let mut expected_count = env_reads();
    for wait in expected_waits_secs {
        elapsed += wait;
        tokio::time::sleep_until(start + Duration::from_secs(elapsed) - Duration::from_millis(100)).await;
        assert_eq!(env_reads(), expected_count, "before {elapsed}s elapsed");
        tokio::time::sleep_until(start + Duration::from_secs(elapsed) + Duration::from_millis(100)).await;
        expected_count += 1;
        assert_eq!(env_reads(), expected_count, "after {elapsed}s elapsed");
    }
    tokio::time::sleep(Duration::from_secs(120)).await;
    assert_eq!(env_reads(), expected_count, "stops after the schedule ends");
}

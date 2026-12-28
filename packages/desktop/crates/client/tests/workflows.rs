//! How often the page of a run reads it, over a vibestd played from memory.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

mod playing;

use std::time::Duration;
use vibest_state::identity::ProjectKey;

use serde_json::{Value, json};
use vibest_api::types::Event;
use vibest_client::exec::Exec;
use vibest_client::fake::{FakeVibestd, page};
use vibest_client::store::{Page, Store};
use vibest_client::workflows::Workflows;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, WorkflowRef};

use playing::store_running;

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const CREATOR: &str = "ses_000000000016FixtureFixture";
const AGENT: &str = "ses_000000000015FixtureFixture";
const GET: &str = "GET /api/experimental/workflow/wfr_1";

fn fixture() -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/focus.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn run(status: &str) -> Value {
    json!({
        "workflowRunId": "wfr_1", "creatorSessionId": CREATOR, "title": "Review", "status": status,
        "createdAt": 1000, "updatedAt": 2000,
        "steps": [{ "workflowStepId": "wfs_1", "sessionId": AGENT, "status": status, "createdAt": 1000, "updatedAt": 2000 }],
    })
}

/// What vibestd says when the agent of the step changes, and when the run tells its starter.
fn changes(fixture: &Value) -> [Value; 2] {
    let mut steps = fixture["steps"].as_array().unwrap().iter();
    let sessions = steps.find_map(|step| step["lists"]["sessions"].as_array()).unwrap();
    let mut session = sessions.iter().find(|each| each["sessionId"] == AGENT).unwrap().clone();
    session["parentSessionId"] = json!(CREATOR);
    let event = |id: &str, kind: &str, data: Value| {
        json!({ "eventId": format!("evt_00000000000{id}FixtureFixture"), "createdAt": 1, "environmentId": HERE,
            "type": kind, "data": data })
    };
    let message = json!({ "sessionId": CREATOR, "messageId": 1, "sender": { "type": "vibest" }, "text": "Done.",
        "delivery": "queue", "sourceEnvironmentId": HERE });
    let mut enqueued = event("3", "session.inbox.enqueued", message);
    enqueued["durable"] = json!({ "aggregateId": CREATOR, "seq": 1, "version": 1 });
    [event("2", "session.updated", json!({ "session": session })), enqueued]
}

/// Ticks for a while, as the window does when it is woken.
async fn settle(store: &mut Store, workflows: &mut Workflows) {
    for _ in 0..20 {
        if store.has_news() {
            store.poll();
        }
        if workflows.has_news(store) {
            workflows.poll(store);
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test]
async fn a_run_is_read_when_it_changes_and_never_once_it_ended() {
    let fixture = fixture();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let listed = page(&json!([run("running")]));
    vibestd
        .data()
        .answers
        .insert("GET /api/experimental/workflow".into(), listed);
    vibestd.data().answers.insert(GET.into(), run("running"));
    let (mut store, _woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let at = WorkflowRef {
        environment_id: HERE.into(),
        run_id: "wfr_1".into(),
        creator_session_id: CREATOR.into(),
        title: "Review".into(),
    };
    let file = PanelFile {
        path: at.run_id.clone(),
        workflow: Some(at.clone().into()),
        ..PanelFile::default()
    };
    let item = PanelItem::File(file);
    let [agent, message] = changes(&fixture);
    // One that the client cannot read would end the stream without a word.
    serde_json::from_value::<Event>(message.clone()).unwrap();
    let mut workflows = Workflows::default();
    // The Overview lists the run and reads no detail of it, whatever is said.
    settle(&mut store, &mut workflows).await;
    vibestd.say(std::slice::from_ref(&agent));
    settle(&mut store, &mut workflows).await;
    assert_eq!(vibestd.asked(GET).len(), 0);
    store.open_item(item.clone(), false);
    settle(&mut store, &mut workflows).await;
    assert_eq!(vibestd.asked(GET).len(), 1);
    // Nothing of it is kept or read once its tab is closed.
    store.update_panel(&ProjectKey::repository("h/cards"), |panel| panel.close_item(&item));
    settle(&mut store, &mut workflows).await;
    vibestd.say(std::slice::from_ref(&agent));
    settle(&mut store, &mut workflows).await;
    assert!(workflows.run(&at).is_none());
    assert_eq!(vibestd.asked(GET).len(), 1);
    store.open_item(item, false);
    settle(&mut store, &mut workflows).await;
    assert_eq!(vibestd.asked(GET).len(), 2);
    vibestd.say(std::slice::from_ref(&agent));
    settle(&mut store, &mut workflows).await;
    assert_eq!(vibestd.asked(GET).len(), 3);
    vibestd.data().answers.insert(GET.into(), run("completed"));
    vibestd.say(std::slice::from_ref(&message));
    settle(&mut store, &mut workflows).await;
    assert_eq!(vibestd.asked(GET).len(), 4);
    vibestd.say(&[agent, message]);
    settle(&mut store, &mut workflows).await;
    assert_eq!(vibestd.asked(GET).len(), 4);
}

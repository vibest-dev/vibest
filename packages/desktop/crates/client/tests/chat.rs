//! The conversation of a session as the store reads it, and what the person says there, over a vibestd played from memory.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

mod playing;

use std::sync::Arc;

use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Event, Store};
use vibest_state::chat::Doing;

use playing::{store_running, until};

const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
const ID: &str = "ses_2ab7c0315001Qm4RtY8uIoPaSd";
const CHAT: &str = "/api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd";
const SESSION: &str = "/api/session/ses_2ab7c0315001Qm4RtY8uIoPaSd";

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../state/fixtures/chat.json")).unwrap()
}

/// The store over this fixture, with its conversation on screen, and the key of its pane.
async fn store_over(fixture: &Value) -> (FakeVibestd, Store, Arc<Notify>, String) {
    let vibestd = FakeVibestd::from_state_fixture(fixture);
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    let pane = format!("session:{LOCAL}:{ID}");
    store.show_chat(&pane);
    until(&woken, || {
        store.poll();
        store.chat(&pane).is_some()
    })
    .await;
    (vibestd, store, woken, pane)
}

/// What waits, in its order.
fn waiting(store: &Store, pane: &str) -> Vec<String> {
    let waiting = &store.chat(pane).unwrap().waiting;
    waiting.iter().map(|each| each.text.clone()).collect()
}

fn changed() -> Vec<Value> {
    vec![json!({
        "type": "session.transcript.changed", "eventId": "evt_000000000099FixtureFixture", "createdAt": 99,
        "environmentId": LOCAL, "data": { "sessionId": ID },
    })]
}

#[tokio::test]
async fn a_conversation_is_read_with_its_whole_steps_and_what_is_asked() {
    let request = json!({ "requestId": "req_2ab7c0315001Zx3CvB6nMqWeRt", "asked": { "type": "permission",
        "toolName": "Bash", "kind": "command", "title": "Push", "detail": "git push", "facts": [],
        "options": [{ "optionId": "allow", "label": "Yes", "effect": "allow" }] } });
    let list = format!("GET {CHAT}/request");
    let mut asks = fixture();
    asks["answers"][&list] = json!({ "data": [request], "cursor": {} });
    let (vibestd, mut store, woken, pane) = store_over(&asks).await;
    until(&woken, || {
        store.poll();
        !store.chat(&pane).unwrap().requests.is_empty()
    })
    .await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 4);

    store.read_chat_part(&pane, "c41:2210");
    until(&woken, || {
        store.poll();
        store.chat_part(&pane, "c41:2210").is_some()
    })
    .await;

    let reply = format!("POST {CHAT}/request/req_2ab7c0315001Zx3CvB6nMqWeRt/reply");
    vibestd.data().answers.insert(reply.clone(), json!(""));
    vibestd.data().answers.insert(list, json!({ "data": [], "cursor": {} }));
    let answer = json!({ "type": "option", "optionId": "allow" });
    let said = serde_json::from_value(answer.clone()).unwrap();
    store.reply(&pane, "req_2ab7c0315001Zx3CvB6nMqWeRt", said);
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().requests.is_empty()
    })
    .await;
    assert_eq!(vibestd.asked(&reply)[0].body, Some(answer));
}

#[tokio::test]
async fn a_conversation_that_cannot_be_read_says_why() {
    let mut away = fixture();
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "mini does not answer" });
    away["answers"][format!("GET {CHAT}/transcript")] = refusal;
    let (_, store, _, pane) = store_over(&away).await;
    let chat = store.chat(&pane).unwrap();
    assert_eq!(chat.unread.as_deref(), Some("mini does not answer"));
}

#[tokio::test]
async fn a_message_waits_until_the_agent_took_it() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    assert!(matches!(store.doing(&pane), Some(Doing::Works { since: Some(_) })));
    let send = format!("POST {SESSION}/send");
    let mut page = fixture()["answers"][format!("GET {CHAT}/transcript")].clone();
    let answer = |page: &Value| {
        let read = format!("GET {CHAT}/transcript?after=c41%3A4096");
        vibestd.data().answers.insert(read, page.clone());
    };
    let more = json!({ "messageId": 10, "text": "On Windows too." });
    page["waiting"].as_array_mut().unwrap().push(more);
    answer(&page);
    vibestd.data().answers.insert(send.clone(), json!({ "sessionId": ID }));

    assert!(store.send_chat(&pane, "On Windows too.".into()));
    let both = ["Then open a pull request.", "On Windows too."];
    assert_eq!(waiting(&store, &pane), both, "before vibestd has it");
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().waiting[1].message_id == 10
    })
    .await;
    assert_eq!(waiting(&store, &pane), both, "it is there once");
    assert_eq!(vibestd.asked(&send)[0].body, Some(json!({ "text": "On Windows too." })));

    page["waiting"] = json!([]);
    let taken = json!({ "id": "c41:6000", "role": "user", "metadata": { "harness": "claude" },
        "parts": [{ "type": "text", "text": "On Windows too." }] });
    page["messages"].as_array_mut().unwrap().push(taken);
    answer(&page);
    // Nothing tells of it: a page is asked for again while the agent works.
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().waiting.is_empty()
    })
    .await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 5);
}

#[tokio::test]
async fn a_message_that_vibestd_refuses_goes_back_into_the_field() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(format!("POST {SESSION}/send"), refusal);
    assert!(store.send_chat(&pane, "Go on".into()));
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().waiting[1].failed.is_some()
    })
    .await;
    let failed = store.chat(&pane).unwrap().waiting[1].clone();
    assert_eq!(failed.failed.as_deref(), Some("The session has ended"));
    assert_eq!(store.take_back(&pane, failed.message_id).as_deref(), Some("Go on"));
    assert_eq!(waiting(&store, &pane), ["Then open a pull request."]);
}

#[tokio::test]
async fn a_conversation_on_screen_is_read_again_when_its_session_says_so() {
    let mut idle = fixture();
    idle["steps"][2]["lists"]["statuses"][0]["status"] = json!("idle");
    let (vibestd, mut store, woken, pane) = store_over(&idle).await;
    let stop = format!("POST {SESSION}/interrupt");
    vibestd.data().after.insert(stop.clone(), changed());
    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(stop.clone(), refusal);
    let read = format!("GET {CHAT}/transcript");
    assert_eq!(vibestd.asked(&read).len(), 1);
    store.stop_turn(&pane);
    let mut failed = vec![];
    until(&woken, || {
        store.poll();
        failed.extend(store.take_events());
        vibestd.asked(&read).len() == 2
    })
    .await;
    assert_eq!(vibestd.asked(&stop).len(), 1);
    assert!(failed.iter().any(|event| matches!(event, Event::Failed { .. })));

    store.hide_chat(&pane);
    store.stop_turn(&pane);
    until(&woken, || {
        store.poll();
        !store.take_events().is_empty()
    })
    .await;
    assert_eq!(vibestd.asked(&read).len(), 2, "nobody sees it");
}

#[tokio::test]
async fn what_the_agent_writes_shows_until_the_conversation_has_it() {
    let live = format!("GET {CHAT}/transcript/live");
    let mut writes = fixture();
    let words = json!({ "parts": [{ "type": "text", "text": "The wait is" }] });
    writes["answers"][&live] = json!(format!("data: {words}\n\n"));
    let (vibestd, mut store, woken, pane) = store_over(&writes).await;
    let written = |store: &Store, pane: &str| store.chat_live(pane).next().map(|writing| writing.text.clone());
    until(&woken, || {
        store.poll();
        written(&store, &pane).as_deref() == Some("The wait is")
    })
    .await;

    let mut page = fixture()["answers"][format!("GET {CHAT}/transcript")].clone();
    let said = json!({ "id": "c41:6000", "role": "assistant", "metadata": { "harness": "claude", "executionId": 5 },
        "parts": [{ "type": "text", "text": "The wait is in seconds." }] });
    page["messages"].as_array_mut().unwrap().push(said);
    let read = format!("GET {CHAT}/transcript?after=c41%3A4096");
    vibestd.data().answers.insert(read, page);
    vibestd.stream(&live, &json!({ "parts": [] }));
    until(&woken, || {
        store.poll();
        let is_there = store.chat(&pane).unwrap().messages.len() == 5;
        let is_written = written(&store, &pane).is_some();
        assert!(is_there || is_written, "never gone in between");
        is_there && !is_written
    })
    .await;

    store.hide_chat(&pane);
    vibestd.stream(&live, &words);
    store.poll();
    assert_eq!(written(&store, &pane), None, "nobody sees it");
}

#[tokio::test]
async fn a_picture_of_the_conversation_is_read_by_its_part() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let picture = json!({ "part": { "type": "file", "mediaType": "image/png", "url": "data:image/png;base64,AQID",
        "providerMetadata": { "vibest": { "ref": "c41:7", "size": 3 } } } });
    let read = format!("GET {CHAT}/transcript?part=c41%3A7");
    vibestd.data().answers.insert(read, picture);
    store.read_chat_part(&pane, "c41:7");
    until(&woken, || {
        store.poll();
        store.chat_file(&pane, "c41:7").is_some()
    })
    .await;
    assert_eq!(store.chat_file(&pane, "c41:7").unwrap()[..], [1, 2, 3]);
}

#[tokio::test]
async fn a_session_shows_what_it_showed_before_a_restart() {
    let (_, mut store, _, pane) = store_over(&fixture()).await;
    assert!(!store.is_chat(&pane), "nobody has switched it");
    store.switch_chat(&pane, true);
    let (_, mut after, ..) = store_over(&fixture()).await;
    after.restore(store.saved());
    assert!(after.is_chat(&pane));
    after.switch_chat("terminal:here/t9", true);
    assert!(!after.is_chat("terminal:here/t9"), "a shell has no conversation");
}

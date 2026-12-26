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
use vibest_api::Target;
use vibest_client::exec::{Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Event, Page, Store};
use vibest_state::chat::Doing;
use vibest_state::composer::{Attached, Letter};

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
    shows(&mut store, &woken, |store| store.chat(&pane).is_some()).await;
    // The stream of everything, and that of the session.
    while vibestd.asked("GET /api/event").len() < 2 {
        tokio::task::yield_now().await;
    }
    (vibestd, store, woken, pane)
}

/// Follows what comes until the store shows this.
async fn shows(store: &mut Store, woken: &Notify, shown: impl Fn(&Store) -> bool) {
    until(woken, || {
        store.poll();
        shown(store)
    })
    .await;
}

fn letter(text: &str) -> Letter {
    Letter {
        text: text.into(),
        files: vec![],
    }
}

/// What waits, in its order.
fn waiting(store: &Store, pane: &str) -> Vec<String> {
    let waiting = &store.chat(pane).unwrap().waiting;
    waiting.iter().map(|each| each.payload.text.clone()).collect()
}

/// How many messages the conversation has.
fn messages(store: &Store, pane: &str) -> usize {
    store.chat(pane).unwrap().messages.len()
}

/// The newest page of the conversation, whose first message is the newest one.
fn page() -> Value {
    fixture()["answers"][format!("GET {CHAT}/message")].clone()
}

/// A message that waits, as vibestd lists it.
fn waits(id: i64, text: &str) -> Value {
    let mut item = fixture()["answers"][format!("GET {CHAT}/inbox")]["data"][0].clone();
    item["id"] = json!(id);
    item["payload"]["text"] = json!(text);
    item
}

/// That the turn ended, as the conversation has it.
fn end() -> Value {
    let mut end = message(&mut page(), "idle:4").clone();
    end["id"] = json!("idle:5");
    end
}

/// The message with this id in a page.
fn message<'a>(page: &'a mut Value, id: &str) -> &'a mut Value {
    let mut messages = page["data"].as_array_mut().unwrap().iter_mut();
    messages.find(|message| message["id"] == id).unwrap()
}

/// What the call for what came since the page of the fixture is answered with.
fn since() -> String {
    format!("GET {CHAT}/message?cursor=newer%3Ac41%3A4096")
}

fn event(kind: &str, data: Value) -> Value {
    json!({ "type": kind, "eventId": "evt_000000000099FixtureFixture", "createdAt": 99, "environmentId": LOCAL,
        "data": data })
}

/// That the conversation has other messages.
fn changed() -> Value {
    event("session.message.updated", json!({ "sessionId": ID }))
}

/// One that vibestd keeps, about this session.
fn durable(kind: &str, mut data: Value) -> Value {
    data["sessionId"] = json!(ID);
    let mut event = event(&format!("session.{kind}"), data);
    event["durable"] = json!({ "aggregateId": ID, "seq": 1, "version": 4 });
    event
}

/// That vibestd has the message that was sent last, under this number.
fn queued(vibestd: &FakeVibestd, number: i64) -> Value {
    let sent = vibestd.asked(&format!("POST {SESSION}/send")).pop().unwrap();
    let sent = sent.body.unwrap();
    let data = json!({ "messageId": number, "requestId": sent["requestId"], "sender": { "type": "user" },
        "text": sent["text"], "delivery": "queue", "sourceEnvironmentId": LOCAL });
    durable("inbox.enqueued", data)
}

/// What the agent writes, as its session tells it.
fn writes(kind: &str, mut data: Value) -> Value {
    data["sessionId"] = json!(ID);
    data["ordinal"] = json!(0);
    event(&format!("session.text.{kind}"), data)
}

/// Has vibestd tell this event, by a call that the store does not make.
async fn tell(vibestd: &FakeVibestd, store: &Store, event: Value) {
    let stop = format!("POST {SESSION}/stop");
    let ack = json!({ "sessionId": ID, "environmentId": LOCAL });
    vibestd.data().answers.insert(stop.clone(), ack);
    vibestd.data().after.insert(stop, vec![event]);
    let target = Target::environment(LOCAL);
    store.client().session_stop(&target, ID).await.unwrap();
}

#[tokio::test]
async fn a_conversation_is_read_with_its_whole_steps_and_what_is_asked() {
    let asked = json!({ "id": "req_2ab7c0315001Zx3CvB6nMqWeRt", "action": "command", "title": "Push",
        "detail": "git push", "facts": [], "always": null });
    let list = format!("GET {CHAT}/permission");
    let mut asks = fixture();
    asks["answers"][&list] = json!({ "data": [asked], "cursor": {} });
    let whole = message(&mut page(), "c41:612").clone();
    asks["answers"][format!("GET {CHAT}/message/c41%3A612")] = json!({ "data": whole });
    let (vibestd, mut store, woken, pane) = store_over(&asks).await;
    shows(&mut store, &woken, |store| !store.chat(&pane).unwrap().asks.is_empty()).await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 5);

    store.read_chat_part(&pane, "c41:2210");
    shows(&mut store, &woken, |store| store.chat_part(&pane, "c41:2210").is_some()).await;

    let reply = format!("POST {CHAT}/permission/req_2ab7c0315001Zx3CvB6nMqWeRt/reply");
    vibestd.data().answers.insert(reply.clone(), json!(""));
    vibestd.data().answers.insert(list, json!({ "data": [], "cursor": {} }));
    let yes = store.chat(&pane).unwrap().asks[0].offers().remove(0);
    store.reply(&pane, "req_2ab7c0315001Zx3CvB6nMqWeRt", yes.reply(None));
    shows(&mut store, &woken, |store| store.chat(&pane).unwrap().asks.is_empty()).await;
    assert_eq!(vibestd.asked(&reply)[0].body, Some(json!({ "decision": "once" })));
}

#[tokio::test]
async fn a_conversation_that_cannot_be_read_says_why() {
    let mut away = fixture();
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "mini does not answer" });
    away["answers"][format!("GET {CHAT}/message")] = refusal;
    let (_, store, _, pane) = store_over(&away).await;
    assert_eq!(store.chat_unread(&pane).as_deref(), Some("mini does not answer"));
}

#[tokio::test]
async fn a_vibest_that_is_too_old_for_the_chat_is_said_to_be() {
    let mut old = fixture();
    let read = format!("GET {CHAT}/message");
    old["answers"][&read] = json!({ "_tag": "EndpointNotFound", "message": "No GET /message" });
    let (vibestd, mut store, woken, pane) = store_over(&old).await;
    shows(&mut store, &woken, |store| store.chat_unread(&pane).is_some()).await;
    assert!(store.chat_unread(&pane).unwrap().contains("is too old for the chat"));

    vibestd.data().answers.insert(read, page());
    tell(&vibestd, &store, changed()).await;
    shows(&mut store, &woken, |store| {
        !store.chat(&pane).unwrap().messages.is_empty()
    })
    .await;
    assert_eq!(store.chat_unread(&pane), None, "what there is shows");
}

/// Has vibestd tell this event, and waits until the store has heard it: how full the context is shows after it.
async fn hear(vibestd: &FakeVibestd, store: &mut Store, woken: &Notify, pane: &str, told: Value) {
    tell(vibestd, store, told).await;
    let was = store.used(pane).is_some();
    let usage = (!was).then(|| json!({ "window": { "measured": 84300, "limit": 200_000 } }));
    let usage = event("session.usage.updated", json!({ "sessionId": ID, "usage": usage }));
    tell(vibestd, store, usage).await;
    shows(store, woken, |store| store.used(pane).is_some() != was).await;
}

#[tokio::test]
async fn one_step_is_read_for_its_changes_and_not_for_every_event() {
    let mut nothing_waits = fixture();
    nothing_waits["answers"][format!("GET {CHAT}/inbox")]["data"] = json!([]);
    let (vibestd, mut store, woken, pane) = store_over(&nothing_waits).await;
    assert!(matches!(store.doing(&pane), Some(Doing::Works { since: Some(_) })));
    shows(&mut store, &woken, |store| store.used(&pane).is_some()).await;
    let reads = || ["inbox", "message"].map(|what| vibestd.asked(&format!("GET {CHAT}/{what}")).len());
    assert_eq!(reads(), [1, 1], "it was opened");

    let send = format!("POST {SESSION}/send");
    vibestd.data().answers.insert(send.clone(), json!({ "sessionId": ID }));
    store.send_chat(&pane, letter("On Windows too.")).unwrap();
    assert_eq!(waiting(&store, &pane), ["On Windows too."], "before vibestd has it");
    shows(&mut store, &woken, |_| !vibestd.asked(&send).is_empty()).await;
    hear(&vibestd, &mut store, &woken, &pane, queued(&vibestd, 10)).await;
    assert_eq!(store.chat(&pane).unwrap().waiting[0].id, 10, "it can be taken back");
    assert_eq!(waiting(&store, &pane), ["On Windows too."], "it is there once");
    assert_eq!(reads(), [1, 1], "the event says it");

    // It is among what waits until the conversation has it.
    let still = json!({ "data": [waits(10, "On Windows too.")], "cursor": {} });
    vibestd.data().answers.insert(format!("GET {CHAT}/inbox"), still);
    vibestd.data().answers.insert(since(), page());
    let taken = durable("inbox.delivered", json!({ "messageId": 10, "recipientExecutionId": 5 }));
    hear(&vibestd, &mut store, &woken, &pane, taken).await;
    let begun = durable("execution.started", json!({ "executionId": 5 }));
    hear(&vibestd, &mut store, &woken, &pane, begun).await;
    shows(&mut store, &woken, |_| reads() == [2, 2]).await;

    let live = format!("GET /api/event?sessionId={ID}");
    let mut page = page();
    let mut comes = |message: Value| {
        page["data"].as_array_mut().unwrap().insert(0, message);
        vibestd.data().answers.insert(since(), page.clone());
        vibestd.stream(&live, &changed());
    };
    let said = |id: &str, role: &str, text: &str| {
        json!({ "id": id, "role": role, "metadata": { "harness": "claude", "executionId": 5 },
            "parts": [{ "type": "text", "text": text }] })
    };
    let mut asked = said("c41:6000", "user", "On Windows too.");
    asked["metadata"]["delivered"] = json!([{ "messageId": 10, "text": "On Windows too." }]);
    comes(asked);
    shows(&mut store, &woken, |store| messages(store, &pane) == 6).await;
    assert!(waiting(&store, &pane).is_empty());
    assert_eq!(reads(), [2, 3]);

    vibestd.stream(&live, &writes("started", json!({})));
    vibestd.stream(&live, &writes("delta", json!({ "delta": "It does." })));
    vibestd.stream(&live, &writes("ended", json!({})));
    comes(said("c41:7000", "assistant", "It does."));
    shows(&mut store, &woken, |store| messages(store, &pane) == 7).await;
    assert_eq!(store.chat_live(&pane).count(), 0);
    let over = durable("execution.completed", json!({ "executionId": 5 }));
    hear(&vibestd, &mut store, &woken, &pane, over).await;
    assert_eq!(reads(), [2, 4], "the text and its end are one change");

    comes(end());
    shows(&mut store, &woken, |store| messages(store, &pane) == 8).await;
    assert_eq!(reads(), [2, 5], "nothing waited when the turn ended");
}

#[tokio::test]
async fn a_message_that_the_agent_took_goes_also_when_the_end_of_the_turn_is_heard_last() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let mut page = page();
    page["data"].as_array_mut().unwrap().insert(0, end());
    vibestd.data().answers.insert(since(), page);
    let none = json!({ "data": [], "cursor": {} });
    vibestd.data().answers.insert(format!("GET {CHAT}/inbox"), none);
    vibestd.stream(&format!("GET /api/event?sessionId={ID}"), &changed());
    shows(&mut store, &woken, |store| messages(store, &pane) == 6).await;
    assert_eq!(
        waiting(&store, &pane),
        ["Then open a pull request."],
        "nothing is said of it"
    );
    let over = durable("execution.completed", json!({ "executionId": 5 }));
    tell(&vibestd, &store, over).await;
    shows(&mut store, &woken, |store| waiting(store, &pane).is_empty()).await;
}

#[tokio::test]
async fn a_message_that_was_refused_stays_while_the_person_looks_at_others() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(format!("POST {SESSION}/send"), refusal);
    store.send_chat(&pane, letter("Go on")).unwrap();
    shows(&mut store, &woken, |store| {
        store.chat(&pane).unwrap().waiting[1].failed.is_some()
    })
    .await;
    store.hide_chat(&pane);
    for other in 0..20 {
        let other = format!("session:{LOCAL}:ses_{other}");
        store.show_chat(&other);
        store.hide_chat(&other);
    }
    assert_eq!(waiting(&store, &pane), ["Then open a pull request.", "Go on"]);
}

#[tokio::test]
async fn a_message_can_name_the_files_of_the_folder_that_the_agent_works_in() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture());
    let listing = json!([{ "words": ["ls-files"], "in": "/home/me/shop", "stdout": "a.ts\0src/b.ts\0" }]);
    let (mut store, woken) = store_running(&vibestd, Exec::played(&listing)).await;
    let pane = format!("session:{LOCAL}:{ID}");
    store.show_chat(&pane);
    store.read_files_beside(&pane);
    shows(&mut store, &woken, |store| !store.files_beside(&pane).is_empty()).await;
    assert_eq!(store.files_beside(&pane), ["a.ts", "src/b.ts"]);
    assert!(store.files_beside("session:another").is_empty());
}

#[tokio::test]
async fn stopping_a_session_keeps_its_program_and_a_follow_up_resumes_the_same_tab() {
    let fixture = fixture();
    let (vibestd, mut store, woken, pane) = store_over(&fixture).await;
    store.open_session(LOCAL, ID);
    let running = &fixture["steps"][2]["lists"]["sessions"][0];
    let mut ended = running.clone();
    ended["state"] = json!("stopped");
    ended["terminal"] = Value::Null;
    let update = |session: &Value, event_id: &str| {
        vec![json!({
            "type": "session.updated", "eventId": event_id, "createdAt": 99,
            "environmentId": LOCAL, "data": { "session": session },
        })]
    };
    let stop = format!("POST {SESSION}/stop");
    let send = format!("POST {SESSION}/send");
    let ack = json!({ "sessionId": ID, "environmentId": LOCAL });
    {
        let mut data = vibestd.data();
        data.answers.insert(stop.clone(), ack.clone());
        data.answers.insert(send.clone(), ack);
        data.after
            .insert(stop, update(&ended, "evt_000000000096FixtureFixture"));
        data.after
            .insert(send.clone(), update(running, "evt_000000000097FixtureFixture"));
    }
    store
        .client()
        .session_stop(&Target::environment(LOCAL), ID)
        .await
        .unwrap();
    shows(&mut store, &woken, |store| store.has_ended(&pane)).await;
    assert_eq!(store.tab().unwrap().key(), pane);
    assert_eq!(store.session_at(&pane).unwrap().session.harness, "claude");
    store.send_chat(&pane, letter("Go on")).unwrap();
    shows(&mut store, &woken, |store| !store.has_ended(&pane)).await;
    assert_eq!(vibestd.asked(&send)[0].body.as_ref().unwrap()["text"], "Go on");
    assert_eq!(store.tab().unwrap().key(), pane);
}

#[tokio::test]
async fn a_message_that_vibestd_refuses_goes_back_into_the_field() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(format!("POST {SESSION}/send"), refusal);
    let picture = Attached {
        name: "a.png".into(),
        bytes: b"png".as_slice().into(),
    };
    let sent = Letter {
        files: vec![picture],
        ..letter("Go on")
    };
    store.send_chat(&pane, sent.clone()).unwrap();
    shows(&mut store, &woken, |store| {
        store.chat(&pane).unwrap().waiting[1].failed.is_some()
    })
    .await;
    let failed = store.chat(&pane).unwrap().waiting[1].clone();
    assert_eq!(failed.failed.as_deref(), Some("The session has ended"));
    let files = json!([{ "name": "a.png", "content": "cG5n" }]);
    let body = vibestd.asked(&format!("POST {SESSION}/send"))[0].body.clone().unwrap();
    assert_eq!((&body["text"], &body["files"]), (&json!("Go on"), &files));
    store.take_back(&pane, failed.id);
    assert_eq!(store.take_returned(), [(pane.clone(), sent)]);
    assert_eq!(waiting(&store, &pane), ["Then open a pull request."]);
}

/// The message that waits in the fixture, as it is answered when it is taken back.
fn taken_back(files: Value) -> Value {
    let mut item = fixture()["answers"][format!("GET {CHAT}/inbox")]["data"][0].clone();
    item["payload"]["files"] = files;
    json!({ "data": item })
}

#[tokio::test]
async fn a_message_that_waits_goes_back_into_the_field_or_to_the_agent_now() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let (take_back, now) = (format!("DELETE {CHAT}/inbox/9"), format!("PATCH {CHAT}/inbox/9"));
    let picture = json!({ "name": "a.png", "mediaType": "image/png", "size": 3, "content": "cG5n" });
    vibestd
        .data()
        .answers
        .insert(take_back.clone(), taken_back(json!([picture])));
    vibestd.data().answers.insert(now.clone(), json!(""));
    store.take_back(&pane, 9);
    assert!(waiting(&store, &pane).is_empty(), "it is gone at once");
    shows(&mut store, &woken, |store| store.has_returned()).await;
    let (_, letter) = store.take_returned().remove(0);
    assert_eq!(letter.text, "Then open a pull request.");
    assert_eq!(
        (letter.files[0].name.as_str(), &*letter.files[0].bytes),
        ("a.png", b"png".as_slice())
    );

    store.send_now(&pane, 9);
    shows(&mut store, &woken, |_| !vibestd.asked(&now).is_empty()).await;
    assert_eq!(vibestd.asked(&now)[0].body, Some(json!({ "delivery": "steer" })));
    assert!(!store.has_returned());

    let refusal = json!({ "_tag": "InboxItemNotWaiting", "message": "The agent has it already" });
    vibestd.data().answers.insert(take_back, refusal);
    store.take_events();
    store.take_back(&pane, 9);
    let mut events = vec![];
    until(&woken, || {
        store.poll();
        events.extend(store.take_events());
        !events.is_empty()
    })
    .await;
    assert!(matches!(&events[0], Event::Failed { title, .. } if title == "Couldn't take the message back"));
}

#[tokio::test]
async fn what_the_agent_runs_with_is_read_and_changed() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let runs = |store: &Store| {
        store
            .runs(&pane)
            .map(|runs| (runs.model.unwrap(), runs.effort.unwrap()))
    };
    let says = |model: &str, effort: &str| Some((model.to_string(), effort.to_string()));
    shows(&mut store, &woken, |store| {
        runs(store) == says("Opus 5.6", "High") && store.used(&pane).is_some()
    })
    .await;

    let switch = format!("POST {CHAT}/model");
    vibestd.data().answers.insert(switch.clone(), json!(""));
    let haiku = store.run_offers(&pane).unwrap().models.remove(2);
    store.switch_model(&pane, haiku.to);
    assert_eq!(runs(&store), says("Haiku 5.5", "High"), "it shows at once");
    let low = store.run_offers(&pane).unwrap().efforts.remove(0);
    let refusal = json!({ "_tag": "ModelNotSwitched", "message": "Haiku has no effort" });
    shows(&mut store, &woken, |_| !vibestd.asked(&switch).is_empty()).await;
    vibestd.data().answers.insert(switch.clone(), refusal);
    store.take_events();
    store.switch_model(&pane, low.to);
    assert_eq!(runs(&store), says("Haiku 5.5", "Low"));
    let mut events = vec![];
    until(&woken, || {
        store.poll();
        events.extend(store.take_events());
        runs(&store) == says("Opus 5.6", "High")
    })
    .await;
    assert!(matches!(&events[0], Event::Failed { title, .. } if title.starts_with("Couldn't change")));
    let asked: Vec<_> = vibestd.asked(&switch).into_iter().map(|asked| asked.body).collect();
    let haiku = json!({ "model": { "providerId": null, "id": "claude-haiku-5-5" } });
    let low = json!({ "model": { "providerId": null, "id": "claude-haiku-5-5", "variant": "low" } });
    assert_eq!(asked, [Some(haiku), Some(low)]);
}

#[tokio::test]
async fn each_event_has_only_its_own_part_read_again() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let parts = [
        format!("GET {CHAT}/context/usage"),
        "GET /api/experimental/command".into(),
    ];
    let count = || parts.each_ref().map(|part| vibestd.asked(part).len());
    shows(&mut store, &woken, |store| {
        count() == [1, 1] && store.used(&pane).is_some()
    })
    .await;
    tell(&vibestd, &store, event("command.updated", json!({ "sessionId": ID }))).await;
    shows(&mut store, &woken, |_| count() == [1, 2]).await;
    // This one has the answer itself.
    let usage = event("session.usage.updated", json!({ "sessionId": ID, "usage": null }));
    tell(&vibestd, &store, usage).await;
    shows(&mut store, &woken, |store| store.used(&pane).is_none()).await;
    assert_eq!(count(), [1, 2]);
}

/// Sends "Go on", and the answer gets lost.
async fn lose_answer(vibestd: &FakeVibestd, store: &mut Store, woken: &Notify, pane: &str) {
    let lost = json!({ "_tag": "ServiceUnavailable", "message": "The connection was lost" });
    vibestd.data().answers.insert(format!("POST {SESSION}/send"), lost);
    store.send_chat(pane, letter("Go on")).unwrap();
    shows(store, woken, |store| {
        store.chat(pane).unwrap().waiting[1].failed.is_some()
    })
    .await;
}

#[tokio::test]
async fn a_message_that_vibestd_had_already_is_there_once_when_it_is_sent_again() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    lose_answer(&vibestd, &mut store, &woken, &pane).await;
    let failed = store.chat(&pane).unwrap().waiting[1].id;
    store.take_back(&pane, failed);
    let (send, inbox) = (format!("POST {SESSION}/send"), format!("GET {CHAT}/inbox"));
    let both = [waits(9, "Then open a pull request."), waits(10, "Go on")];
    vibestd
        .data()
        .answers
        .insert(inbox.clone(), json!({ "data": both, "cursor": {} }));
    vibestd.data().answers.insert(send.clone(), json!({ "sessionId": ID }));
    // It has the first one, so no event comes.
    store.send_chat(&pane, letter("Go on")).unwrap();
    shows(&mut store, &woken, |store| {
        store.chat(&pane).unwrap().waiting[1].id == 10
    })
    .await;
    assert_eq!(
        waiting(&store, &pane),
        ["Then open a pull request.", "Go on"],
        "it is there once"
    );
    let sent = vibestd.asked(&send);
    let request = |at: usize| sent[at].body.as_ref().unwrap()["requestId"].clone();
    assert_eq!(request(0), request(1));
    assert_eq!(vibestd.asked(&inbox).len(), 2, "when it was opened, and now");
}

#[tokio::test]
async fn a_message_whose_answer_got_lost_waits_once_vibestd_says_that_it_has_it() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    lose_answer(&vibestd, &mut store, &woken, &pane).await;
    tell(&vibestd, &store, queued(&vibestd, 10)).await;
    shows(&mut store, &woken, |store| {
        let waiting = &store.chat(&pane).unwrap().waiting;
        waiting.iter().all(|each| each.failed.is_none())
    })
    .await;
}

#[tokio::test]
async fn a_message_that_begins_with_a_command_gives_it() {
    let mut knows = fixture();
    let command = |name: &str, terminal| json!({ "name": name, "description": "", "terminal": terminal });
    let commands = json!({ "data": [command("login", true), command("compact", false)], "cursor": {} });
    knows["answers"]["GET /api/experimental/command"] = commands;
    let give = format!("POST {CHAT}/command");
    knows["answers"][&give] = json!("");
    let (vibestd, mut store, woken, pane) = store_over(&knows).await;
    shows(&mut store, &woken, |store| store.commands(&pane, "/").len() == 2).await;
    store.send_chat(&pane, letter("/compact keep the plan")).unwrap();
    assert_eq!(
        waiting(&store, &pane),
        ["Then open a pull request."],
        "its row comes from vibestd"
    );
    shows(&mut store, &woken, |_| !vibestd.asked(&give).is_empty()).await;
    let given = json!({ "name": "compact", "text": "keep the plan" });
    assert_eq!(vibestd.asked(&give)[0].body, Some(given));

    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(give, refusal);
    store.send_chat(&pane, letter("/compact")).unwrap();
    shows(&mut store, &woken, |store| store.has_returned()).await;
    assert_eq!(
        store.take_returned(),
        [(pane, letter("/compact"))],
        "it goes back into the field"
    );
}

#[tokio::test]
async fn stopping_first_takes_what_waits_back_into_the_field() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let (take_back, stop) = (format!("DELETE {CHAT}/inbox/9"), format!("POST {SESSION}/interrupt"));
    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(take_back, taken_back(json!([])));
    vibestd.data().answers.insert(stop, refusal);
    store.take_events();
    store.stop_turn(&pane);
    let mut events = vec![];
    until(&woken, || {
        store.poll();
        events.extend(store.take_events());
        !events.is_empty()
    })
    .await;
    assert!(matches!(&events[0], Event::Failed { title, .. } if title == "Couldn't stop the agent"));
    assert_eq!(store.take_returned(), [(pane, letter("Then open a pull request."))]);
    let data = vibestd.data();
    let calls = data.requests.iter().map(|request| request.method.as_str());
    let calls: Vec<_> = calls.filter(|method| *method != "GET").collect();
    assert_eq!(calls, ["DELETE", "POST"]);
}

#[tokio::test]
async fn stopping_says_when_a_message_could_not_be_taken_back() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let stop = format!("POST {SESSION}/interrupt");
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "mini does not answer" });
    vibestd.data().answers.insert(format!("DELETE {CHAT}/inbox/9"), refusal);
    vibestd.data().answers.insert(stop.clone(), json!({ "sessionId": ID }));
    store.take_events();
    store.stop_turn(&pane);
    let mut events = vec![];
    until(&woken, || {
        store.poll();
        events.extend(store.take_events());
        !events.is_empty()
    })
    .await;
    assert!(matches!(&events[0], Event::Failed { title, .. } if title == "Couldn't take back what waits"));
    assert_eq!(vibestd.asked(&stop).len(), 1, "it stops all the same");
}

#[tokio::test]
async fn a_conversation_on_screen_is_read_again_when_its_session_says_so() {
    let mut idle = fixture();
    idle["steps"][2]["lists"]["statuses"][0]["status"] = json!("idle");
    let (vibestd, mut store, woken, pane) = store_over(&idle).await;
    let read = format!("GET {CHAT}/message");
    assert_eq!(vibestd.asked(&read).len(), 1);
    // The agent began another record: what is there goes.
    let gone = json!({ "_tag": "InvalidCursor", "message": "This record is over" });
    let mut other: Value = serde_json::from_str(&page().to_string().replace("c41:", "c42:")).unwrap();
    other["data"].as_array_mut().unwrap().truncate(2);
    vibestd.data().answers.insert(since(), gone);
    vibestd.data().answers.insert(read.clone(), other);
    tell(&vibestd, &store, changed()).await;
    shows(&mut store, &woken, |store| messages(store, &pane) == 2).await;
    assert_eq!(vibestd.asked(&read).len(), 3);

    store.hide_chat(&pane);
    store.take_events();
    tell(&vibestd, &store, changed()).await;
    let refusal = json!({ "_tag": "ModelNotSwitched", "message": "" });
    vibestd.data().answers.insert(format!("POST {CHAT}/model"), refusal);
    let model = json!({ "providerId": null, "id": "claude-haiku-5-5" });
    store.switch_model(&pane, serde_json::from_value(model).unwrap());
    until(&woken, || {
        store.poll();
        !store.take_events().is_empty()
    })
    .await;
    assert_eq!(vibestd.asked(&read).len(), 3, "nobody sees it");
}

#[tokio::test]
async fn what_the_agent_writes_shows_until_the_conversation_has_it() {
    let live = format!("GET /api/event?sessionId={ID}");
    let delta = writes("delta", json!({ "delta": "The wait is" }));
    let begun = format!("data: {}\n\ndata: {delta}\n\n", writes("started", json!({})));
    let mut fixture = fixture();
    fixture["answers"][&live] = json!(begun);
    let (vibestd, mut store, woken, pane) = store_over(&fixture).await;
    let written = |store: &Store, pane: &str| store.chat_live(pane).next().map(|writing| writing.text.clone());
    shows(&mut store, &woken, |store| {
        written(store, &pane).as_deref() == Some("The wait is")
    })
    .await;
    let asked = vibestd.asked("GET /api/event");
    let asked = asked.iter().find(|request| request.path.contains("sessionId="));
    assert_eq!(
        asked.unwrap().target,
        Target::environment(LOCAL),
        "the machine that runs it"
    );

    let mut page = page();
    let said = json!({ "id": "c41:6000", "role": "assistant", "metadata": { "harness": "claude", "executionId": 5 },
        "parts": [{ "type": "text", "text": "The wait is in seconds." }] });
    page["data"].as_array_mut().unwrap().insert(0, said);
    // The first look for it fails.
    let away = json!({ "_tag": "EnvironmentUnavailable", "message": "mini does not answer" });
    vibestd.data().answers.insert(since(), away);
    let read = format!("GET {CHAT}/message");
    let looks = vibestd.asked(&read).len();
    vibestd.stream(&live, &writes("ended", json!({})));
    vibestd.stream(&live, &changed());
    shows(&mut store, &woken, |_| vibestd.asked(&read).len() > looks).await;
    vibestd.data().answers.insert(since(), page);
    vibestd.stream(&live, &changed());
    shows(&mut store, &woken, |store| {
        let is_there = messages(store, &pane) == 6;
        let is_written = written(store, &pane).is_some();
        assert!(is_there || is_written, "never gone in between");
        is_there && !is_written
    })
    .await;

    store.hide_chat(&pane);
    vibestd.stream(&live, &delta);
    store.poll();
    assert_eq!(written(&store, &pane), None, "nobody sees it");

    store.show_chat(&pane);
    shows(&mut store, &woken, |store| written(store, &pane).is_some()).await;
    let again = store.chat_live(&pane).next().map(|writing| writing.id);
    assert_eq!(again, Some(2), "it is not the text from before");
}

/// The example, whose first message has a file, and what is in it when the message is read whole.
fn with_file(name: &str, media_type: &str) -> Value {
    let mut fixture = fixture();
    let mut put = |call: String, page: Value| fixture["answers"][call] = page;
    let file = |url: String| {
        json!({ "type": "file", "mediaType": media_type, "filename": name, "url": url,
            "providerMetadata": { "vibest": { "ref": "c41:7", "size": 3 } } })
    };
    let mut page = page();
    let first = message(&mut page, "c41:0");
    let mut whole = first.clone();
    first["parts"].as_array_mut().unwrap().push(file(String::new()));
    let content = file(format!("data:{media_type};base64,AQID"));
    whole["parts"].as_array_mut().unwrap().push(content);
    put(format!("GET {CHAT}/message"), page);
    put(format!("GET {CHAT}/message/c41%3A0"), json!({ "data": whole }));
    fixture
}

#[tokio::test]
async fn a_picture_of_the_conversation_is_read_alone() {
    let (vibestd, mut store, woken, pane) = store_over(&with_file("a.png", "image/png")).await;
    store.read_chat_part(&pane, "c41:7");
    shows(&mut store, &woken, |store| store.chat_file(&pane, "c41:7").is_some()).await;
    assert_eq!(store.chat_file(&pane, "c41:7").unwrap()[..], [1, 2, 3]);
    store.drop_chat_files(&pane);
    assert!(!store.has_chat_files(&pane));
    let asked = vibestd.asked(&format!("GET {CHAT}/message/c41%3A0"));
    assert!(asked[0].path.ends_with("?part=c41%3A7"), "{}", asked[0].path);
}

#[tokio::test]
async fn a_picture_that_the_agent_names_is_read_from_its_folder() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture());
    let exec = Exec::fake(|command| Output {
        code: Some(0),
        stdout: command.argv.last().unwrap().as_bytes().into(),
        ..Output::default()
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project("github.com/me/shop".into()));
    let pane = format!("session:{LOCAL}:{ID}");
    store.show_chat(&pane);
    store.read_named_picture(&pane, "a/0:page.png", "/work/page.png");
    shows(&mut store, &woken, |store| {
        store.chat_file(&pane, "a/0:page.png").is_some()
    })
    .await;
    assert_eq!(store.chat_file(&pane, "a/0:page.png").unwrap()[..], *b"/work/page.png");
}

#[tokio::test]
async fn a_file_of_the_conversation_opens_in_the_panel() {
    let vibestd = FakeVibestd::from_state_fixture(&with_file("delivery.md", "text/markdown"));
    // Every path that is looked for is there.
    let exec = Exec::fake(|command| Output {
        code: Some(0),
        stdout: format!("1\0text\0{}", command.argv.last().unwrap()).into(),
        ..Output::default()
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project("github.com/me/shop".into()));
    let pane = format!("session:{LOCAL}:{ID}");
    store.show_chat(&pane);
    shows(&mut store, &woken, |store| store.chat(&pane).is_some()).await;
    store.open_chat_file(&pane, "c41:7", "delivery.md");
    shows(&mut store, &woken, |store| store.panel().visible_file().is_some()).await;
    let path = &store.panel().visible_file().unwrap().path;
    assert!(path.ends_with("/delivery.md"));
    assert_eq!(std::fs::read(path).unwrap(), [1, 2, 3]);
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

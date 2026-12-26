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
    until(&woken, || {
        store.poll();
        store.chat(&pane).is_some()
    })
    .await;
    // The stream of everything, and that of the session.
    while vibestd.asked("GET /api/event").len() < 2 {
        tokio::task::yield_now().await;
    }
    (vibestd, store, woken, pane)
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

/// The newest page of the conversation, whose first message is the newest one.
fn page() -> Value {
    fixture()["answers"][format!("GET {CHAT}/message")].clone()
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
    until(&woken, || {
        store.poll();
        !store.chat(&pane).unwrap().asks.is_empty()
    })
    .await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 5);

    store.read_chat_part(&pane, "c41:2210");
    until(&woken, || {
        store.poll();
        store.chat_part(&pane, "c41:2210").is_some()
    })
    .await;

    let reply = format!("POST {CHAT}/permission/req_2ab7c0315001Zx3CvB6nMqWeRt/reply");
    vibestd.data().answers.insert(reply.clone(), json!(""));
    vibestd.data().answers.insert(list, json!({ "data": [], "cursor": {} }));
    let yes = store.chat(&pane).unwrap().asks[0].offers().remove(0);
    store.reply(&pane, "req_2ab7c0315001Zx3CvB6nMqWeRt", yes.reply(None));
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().asks.is_empty()
    })
    .await;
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
    until(&woken, || {
        store.poll();
        store.chat_unread(&pane).is_some()
    })
    .await;
    assert!(store.chat_unread(&pane).unwrap().contains("is too old for the chat"));

    vibestd.data().answers.insert(read, page());
    tell(
        &vibestd,
        &store,
        event("session.message.updated", json!({ "sessionId": ID })),
    )
    .await;
    until(&woken, || {
        store.poll();
        !store.chat(&pane).unwrap().messages.is_empty()
    })
    .await;
    assert_eq!(store.chat_unread(&pane), None, "what there is shows");
}

#[tokio::test]
async fn a_message_waits_until_the_agent_took_it() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    assert!(matches!(store.doing(&pane), Some(Doing::Works { since: Some(_) })));
    let send = format!("POST {SESSION}/send");
    let inbox = format!("GET {CHAT}/inbox");
    let mut waits = fixture()["answers"][&inbox].clone();
    let mut more = waits["data"][0].clone();
    more["id"] = json!(10);
    more["payload"]["text"] = json!("On Windows too.");
    waits["data"].as_array_mut().unwrap().push(more);
    vibestd.data().answers.insert(since(), page());
    vibestd.data().answers.insert(inbox.clone(), waits);
    vibestd.data().answers.insert(send.clone(), json!({ "sessionId": ID }));

    store.send_chat(&pane, letter("On Windows too.")).unwrap();
    let both = ["Then open a pull request.", "On Windows too."];
    assert_eq!(waiting(&store, &pane), both, "before vibestd has it");
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().waiting[1].id == 10
    })
    .await;
    assert_eq!(waiting(&store, &pane), both, "it is there once");
    let sent = vibestd.asked(&send)[0].body.clone().unwrap();
    assert_eq!(sent["text"], "On Windows too.");
    assert!(sent["requestId"].is_string(), "it is known by this when it comes twice");

    let taken = json!({ "id": "c41:6000", "role": "user", "metadata": { "harness": "claude" },
        "parts": [{ "type": "text", "text": "On Windows too." }] });
    let mut page = page();
    page["data"].as_array_mut().unwrap().insert(0, taken);
    vibestd.data().answers.insert(since(), page);
    vibestd
        .data()
        .answers
        .insert(inbox, json!({ "data": [], "cursor": {} }));
    tell(
        &vibestd,
        &store,
        event("session.message.updated", json!({ "sessionId": ID })),
    )
    .await;
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().waiting.is_empty()
    })
    .await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 6);
}

#[tokio::test]
async fn a_message_that_was_refused_stays_while_the_person_looks_at_others() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(format!("POST {SESSION}/send"), refusal);
    store.send_chat(&pane, letter("Go on")).unwrap();
    until(&woken, || {
        store.poll();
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
    until(&woken, || {
        store.poll();
        !store.files_beside(&pane).is_empty()
    })
    .await;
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
    until(&woken, || {
        store.poll();
        store.has_ended(&pane)
    })
    .await;
    assert_eq!(store.tab().unwrap().key(), pane);
    assert_eq!(store.session_at(&pane).unwrap().session.harness, "claude");
    store.send_chat(&pane, letter("Go on")).unwrap();
    until(&woken, || {
        store.poll();
        !store.has_ended(&pane)
    })
    .await;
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
    until(&woken, || {
        store.poll();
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
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
    let (_, letter) = store.take_returned().remove(0);
    assert_eq!(letter.text, "Then open a pull request.");
    assert_eq!(
        (letter.files[0].name.as_str(), &*letter.files[0].bytes),
        ("a.png", b"png".as_slice())
    );

    store.send_now(&pane, 9);
    until(&woken, || {
        store.poll();
        !vibestd.asked(&now).is_empty()
    })
    .await;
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
    until(&woken, || {
        store.poll();
        runs(&store) == says("Opus 5.6", "High") && store.used(&pane).is_some()
    })
    .await;

    let switch = format!("POST {CHAT}/model");
    vibestd.data().answers.insert(switch.clone(), json!(""));
    let haiku = store.run_offers(&pane).unwrap().models.remove(2);
    store.switch_model(&pane, haiku.to);
    assert_eq!(runs(&store), says("Haiku 5.5", "High"), "it shows at once");
    let low = store.run_offers(&pane).unwrap().efforts.remove(0);
    let refusal = json!({ "_tag": "ModelNotSwitched", "message": "Haiku has no effort" });
    until(&woken, || {
        store.poll();
        !vibestd.asked(&switch).is_empty()
    })
    .await;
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
    until(&woken, || {
        store.poll();
        count() == [1, 1] && store.used(&pane).is_some()
    })
    .await;
    tell(&vibestd, &store, event("command.updated", json!({ "sessionId": ID }))).await;
    until(&woken, || {
        store.poll();
        count() == [1, 2]
    })
    .await;
    // This one has the answer itself.
    let usage = event("session.usage.updated", json!({ "sessionId": ID, "usage": null }));
    tell(&vibestd, &store, usage).await;
    until(&woken, || {
        store.poll();
        store.used(&pane).is_none()
    })
    .await;
    assert_eq!(count(), [1, 2]);
}

#[tokio::test]
async fn a_message_whose_answer_got_lost_waits_once_vibestd_says_that_it_has_it() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let send = format!("POST {SESSION}/send");
    let lost = json!({ "_tag": "ServiceUnavailable", "message": "The connection was lost" });
    vibestd.data().answers.insert(send.clone(), lost);
    store.send_chat(&pane, letter("Go on")).unwrap();
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().waiting[1].failed.is_some()
    })
    .await;
    let request = vibestd.asked(&send)[0].body.clone().unwrap()["requestId"].clone();
    let data = json!({ "sessionId": ID, "messageId": 10, "requestId": request, "sender": { "type": "user" },
        "text": "Go on", "delivery": "queue", "sourceEnvironmentId": LOCAL });
    let mut queued = event("session.inbox.enqueued", data);
    queued["durable"] = json!({ "aggregateId": ID, "seq": 1, "version": 4 });
    tell(&vibestd, &store, queued).await;
    until(&woken, || {
        store.poll();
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
    until(&woken, || {
        store.poll();
        store.commands(&pane, "/").len() == 2
    })
    .await;
    store.send_chat(&pane, letter("/compact keep the plan")).unwrap();
    assert_eq!(
        waiting(&store, &pane),
        ["Then open a pull request."],
        "its row comes from vibestd"
    );
    until(&woken, || {
        store.poll();
        !vibestd.asked(&give).is_empty()
    })
    .await;
    let given = json!({ "name": "compact", "text": "keep the plan" });
    assert_eq!(vibestd.asked(&give)[0].body, Some(given));

    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(give, refusal);
    store.send_chat(&pane, letter("/compact")).unwrap();
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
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
    let mut other = page();
    other["data"].as_array_mut().unwrap().truncate(2);
    vibestd.data().answers.insert(since(), gone);
    vibestd.data().answers.insert(read.clone(), other);
    let changed = event("session.message.updated", json!({ "sessionId": ID }));
    tell(&vibestd, &store, changed.clone()).await;
    until(&woken, || {
        store.poll();
        store.chat(&pane).unwrap().messages.len() == 2
    })
    .await;
    assert_eq!(vibestd.asked(&read).len(), 3);

    store.hide_chat(&pane);
    store.take_events();
    tell(&vibestd, &store, changed).await;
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
    let writes = |kind: &str, mut data: Value| {
        data["sessionId"] = json!(ID);
        data["ordinal"] = json!(0);
        event(&format!("session.text.{kind}"), data)
    };
    let delta = writes("delta", json!({ "delta": "The wait is" }));
    let begun = format!("data: {}\n\ndata: {delta}\n\n", writes("started", json!({})));
    let mut fixture = fixture();
    fixture["answers"][&live] = json!(begun);
    let (vibestd, mut store, woken, pane) = store_over(&fixture).await;
    let written = |store: &Store, pane: &str| store.chat_live(pane).next().map(|writing| writing.text.clone());
    until(&woken, || {
        store.poll();
        written(&store, &pane).as_deref() == Some("The wait is")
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
    until(&woken, || {
        store.poll();
        vibestd.asked(&read).len() > looks
    })
    .await;
    vibestd.data().answers.insert(since(), page);
    vibestd.stream(&live, &event("session.message.updated", json!({ "sessionId": ID })));
    until(&woken, || {
        store.poll();
        let is_there = store.chat(&pane).unwrap().messages.len() == 6;
        let is_written = written(&store, &pane).is_some();
        assert!(is_there || is_written, "never gone in between");
        is_there && !is_written
    })
    .await;

    store.hide_chat(&pane);
    vibestd.stream(&live, &delta);
    store.poll();
    assert_eq!(written(&store, &pane), None, "nobody sees it");

    store.show_chat(&pane);
    until(&woken, || {
        store.poll();
        written(&store, &pane).is_some()
    })
    .await;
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
    until(&woken, || {
        store.poll();
        store.chat_file(&pane, "c41:7").is_some()
    })
    .await;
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
    until(&woken, || {
        store.poll();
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
    until(&woken, || {
        store.poll();
        store.chat(&pane).is_some()
    })
    .await;
    store.open_chat_file(&pane, "c41:7", "delivery.md");
    until(&woken, || {
        store.poll();
        store.panel().visible_file().is_some()
    })
    .await;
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

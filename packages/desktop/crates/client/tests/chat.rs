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
    let step = asks["answers"][format!("GET {CHAT}/transcript")]["messages"][1]["parts"][2].clone();
    asks["answers"][format!("GET {CHAT}/transcript?part=c41%3A2210")] = json!({ "part": step });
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
    assert_eq!(store.chat_unread(&pane).as_deref(), Some("mini does not answer"));
}

#[tokio::test]
async fn an_empty_conversation_says_that_vibest_is_too_old_for_it() {
    let mut old = fixture();
    let page = old["answers"][format!("GET {CHAT}/transcript")].clone();
    let unknown = json!({ "_tag": "EndpointNotFound", "message": "No GET /chat" });
    old["answers"][format!("GET {CHAT}/chat")] = unknown;
    old["answers"][format!("GET {CHAT}/transcript")] =
        json!({ "messages": [], "turns": [], "cursor": { "before": null, "after": null }, "replaced": false });
    let (vibestd, mut store, woken, pane) = store_over(&old).await;
    until(&woken, || {
        store.poll();
        store.chat_unread(&pane).is_some()
    })
    .await;
    assert!(store.chat_unread(&pane).unwrap().contains("is too old for the chat"));

    // It is asked again while the agent works.
    vibestd.data().answers.insert(format!("GET {CHAT}/transcript"), page);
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
    let mut page = fixture()["answers"][format!("GET {CHAT}/transcript")].clone();
    let answer = |page: &Value| {
        let read = format!("GET {CHAT}/transcript?after=c41%3A4096");
        vibestd.data().answers.insert(read, page.clone());
    };
    let more = json!({ "messageId": 10, "text": "On Windows too." });
    page["waiting"].as_array_mut().unwrap().push(more);
    answer(&page);
    vibestd.data().answers.insert(send.clone(), json!({ "sessionId": ID }));

    store.send_chat(&pane, letter("On Windows too.")).unwrap();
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
    assert_eq!(vibestd.asked(&send)[0].body, Some(json!({ "text": "Go on" })));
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
    let body = json!({ "text": "Go on", "files": files });
    assert_eq!(vibestd.asked(&format!("POST {SESSION}/send"))[0].body, Some(body));
    store.take_back(&pane, failed.message_id);
    assert_eq!(store.take_returned(), [(pane.clone(), sent)]);
    assert_eq!(waiting(&store, &pane), ["Then open a pull request."]);
}

#[tokio::test]
async fn a_message_that_waits_goes_back_into_the_field_or_to_the_agent_now() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let (take_back, send) = (format!("DELETE {CHAT}/message/9"), format!("POST {SESSION}/send"));
    let back = json!({ "text": "Then open a pull request.", "files": [{ "name": "a.png", "content": "cG5n" }] });
    vibestd.data().answers.insert(take_back.clone(), back.clone());
    vibestd.data().answers.insert(send.clone(), json!({ "sessionId": ID }));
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
        !vibestd.asked(&send).is_empty()
    })
    .await;
    let mut now = back;
    now["delivery"] = json!("steer");
    assert_eq!(vibestd.asked(&send)[0].body, Some(now));
    assert!(!store.has_returned());

    let refusal = json!({ "_tag": "MessageNotWaiting", "message": "The agent has it already" });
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
    let read = format!("GET {CHAT}/chat");
    let runs = |model: &str, controls: Value| {
        json!({
            "model": { "provider": null, "model": model }, "effort": "high", "efforts": ["low", "high"],
            "context": { "tokens": 50, "window": 200 }, "commands": [], "terminalCommands": [],
            "changes": "session", "controls": controls,
        })
    };
    let models = json!([
        { "modelId": "opus", "name": "Opus", "default": true },
        { "modelId": "haiku", "name": "Haiku", "default": false },
    ]);
    let mut runs_opus = fixture();
    runs_opus["answers"][&read] = runs("opus", json!([]));
    runs_opus["answers"]["GET /api/harness/claude/model"] = json!({ "data": models, "cursor": {} });
    let (vibestd, mut store, woken, pane) = store_over(&runs_opus).await;
    let model = |store: &Store| store.runs(&pane).and_then(|runs| runs.model);
    until(&woken, || {
        store.poll();
        model(&store).as_deref() == Some("Opus")
    })
    .await;
    assert_eq!(store.used(&pane).unwrap().share, 0.25);

    let control = json!({ "type": "model", "provider": null, "model": "haiku" });
    let asked =
        |status: &str| json!({ "controlId": "c1", "control": control, "status": status, "text": "No such model" });
    vibestd
        .data()
        .answers
        .insert(format!("POST {CHAT}/chat"), asked("waiting"));
    vibestd
        .data()
        .answers
        .insert(read.clone(), runs("opus", json!([asked("failed")])));
    let haiku = store.run_offers(&pane).unwrap().models.remove(1);
    store.take_events();
    store.control(&pane, haiku.control);
    let mut events = vec![];
    until(&woken, || {
        store.poll();
        events.extend(store.take_events());
        !events.is_empty()
    })
    .await;
    assert_eq!(
        vibestd.asked(&format!("POST {CHAT}/chat"))[0].body,
        Some(control.clone())
    );
    assert!(matches!(&events[0], Event::Failed { title, .. } if title.starts_with("Couldn't change")));
    assert_eq!(model(&store).as_deref(), Some("Opus"));
}

#[tokio::test]
async fn a_command_goes_to_the_program_of_the_agent_and_says_what_came_of_it() {
    let read = format!("GET {CHAT}/chat");
    let control = json!({ "type": "command", "name": "compact", "args": "keep the plan" });
    let asked =
        |status: &str, text: Value| json!({ "controlId": "c1", "control": control, "status": status, "text": text });
    let chat = |controls: Value| {
        json!({
            "model": null, "effort": null, "efforts": [], "context": null, "terminalCommands": ["login"],
            "commands": [{ "name": "compact", "description": "Compact the conversation" }],
            "changes": null, "controls": controls,
        })
    };
    let mut knows = fixture();
    knows["answers"][&read] = chat(json!([]));
    let (vibestd, mut store, woken, pane) = store_over(&knows).await;
    until(&woken, || {
        store.poll();
        store.commands(&pane, "/com").len() == 1
    })
    .await;
    store.take_events();
    assert_eq!(store.send_chat(&pane, letter("/login")), Err(letter("/login")));
    assert!(matches!(&store.take_events()[0], Event::Failed { title, .. } if title == "Couldn't send the message"));

    let give = format!("POST {CHAT}/chat");
    vibestd
        .data()
        .answers
        .insert(give.clone(), asked("waiting", json!(null)));
    let done = asked("done", json!("84k became 12k"));
    vibestd.data().answers.insert(read.clone(), chat(json!([done])));
    assert!(store.said(&pane).is_empty());
    store.send_chat(&pane, letter("/compact keep the plan")).unwrap();
    until(&woken, || {
        store.poll();
        store.said(&pane) == ["/compact: 84k became 12k"]
    })
    .await;
    assert_eq!(vibestd.asked(&give)[0].body, Some(control.clone()));
    assert_eq!(
        waiting(&store, &pane),
        ["Then open a pull request."],
        "it is no message"
    );
    store.send_chat(&pane, letter("Go on")).unwrap();
    assert!(store.said(&pane).is_empty(), "the next message goes on from there");

    let failed = asked("failed", json!("Nothing to compact"));
    vibestd.data().answers.insert(read, chat(json!([failed])));
    store.send_chat(&pane, letter("/compact keep the plan")).unwrap();
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
    assert_eq!(
        store.take_returned(),
        [(pane.clone(), letter("/compact keep the plan"))]
    );
    assert_eq!(store.said(&pane), ["/compact failed: Nothing to compact"]);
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

    store.show_chat(&pane);
    until(&woken, || {
        store.poll();
        written(&store, &pane).is_some()
    })
    .await;
    let again = store.chat_live(&pane).next().map(|writing| writing.id);
    assert_eq!(again, Some(2), "it is not the text from before");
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
async fn a_file_of_the_conversation_opens_in_the_panel() {
    let mut sent = fixture();
    sent["answers"][format!("GET {CHAT}/transcript?part=c41%3A7")] = json!({ "part": { "type": "file",
        "mediaType": "text/markdown", "url": "data:text/markdown;base64,AQID",
        "providerMetadata": { "vibest": { "ref": "c41:7", "size": 3 } } } });
    let vibestd = FakeVibestd::from_state_fixture(&sent);
    // Every path that is looked for is there.
    let exec = Exec::fake(|command| Output {
        code: Some(0),
        stdout: format!("1\0text\0{}", command.argv.last().unwrap()).into(),
        ..Output::default()
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project("github.com/me/shop".into()));
    store.open_chat_file(&format!("session:{LOCAL}:{ID}"), "c41:7", "delivery.md");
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

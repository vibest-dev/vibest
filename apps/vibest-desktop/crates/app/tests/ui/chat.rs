//! The chat view, on the conversations of fixtures/chat.json that a played vibestd answers.

use std::sync::Arc;

use gpui_kit::base::Root;
use gpui_kit::component::input::Paste;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, ClipboardItem, Entity, Image, ImageFormat, TestAppContext, WindowHandle};
use serde_json::{Value, json};
use vibest_desktop::conversation::Conversation;
use vibest_desktop::fake::{FakeVibestd, page as listed};
use vibest_desktop::live::{Heard, Snapshot};
use vibest_desktop::store::Store;
use vibest_state::chat::Item;
use vibest_state::model::Session;
use vibest_state::project_tabs::session_tab_key;

use crate::{add_screens, click, frame, groups_of, no_start, open_on, press, snapshot_from, until};

const MACHINE: &str = "00000000-0000-4000-8000-000000000001";
const DRAG: &str = "ses_000000000001FixtureFixture";
const RELEASE: &str = "ses_000000000003FixtureFixture";
const NEW: &str = "ses_000000000004FixtureFixture";
const RENAME: &str = "ses_000000000005FixtureFixture";

/// Opens the window on the session with this title.
fn open(cx: &mut TestAppContext, title: &str) -> (WindowHandle<Root>, Entity<Store>, Entity<Conversation>) {
    let (window, store, conversation, _) = open_played(cx, title, vec![]);
    (window, store, conversation)
}

/// Opens the window on the session with this title, on a vibestd that also has these answers.
fn open_played(
    cx: &mut TestAppContext,
    title: &str,
    answers: Vec<(String, Value)>,
) -> (WindowHandle<Root>, Entity<Store>, Entity<Conversation>, FakeVibestd) {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/chat.json");
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let snapshot = snapshot_from(&fixture);
    let groups = groups_of(&snapshot);
    let named = |session: &&Session| session.session.title == title;
    let session = groups[0].sessions.iter().find(named).unwrap().clone();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    add_screens(&vibestd, &snapshot);
    vibestd.data().answers.extend(answers);
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    store.update(cx, |store, cx| {
        store.open_session(session.environment_id(), session.id(), cx);
    });
    frame(cx, window);
    frame(cx, window);
    let key = session_tab_key(session.environment_id(), session.id());
    let conversation = store
        .read_with(cx, |store, _| store.conversation(&key).cloned())
        .unwrap();
    (window, store, conversation, vibestd)
}

fn transcript_of(session: &str) -> String {
    format!("GET /api/experimental/session/{session}/transcript")
}

fn send_to(session: &str) -> String {
    format!("POST /api/session/{session}/send")
}

/// vibestd takes the messages to this session.
fn takes(session: &str) -> (String, Value) {
    (send_to(session), json!({ "sessionId": session }))
}

/// What was sent to the session: each message's text, how it goes in, and its files.
fn sent(vibestd: &FakeVibestd, session: &str) -> Vec<Value> {
    let sent = vibestd.asked(&send_to(session)).into_iter();
    sent.map(|request| request.body.unwrap()).collect()
}

/// Says to the window that what changed of the session is worth reading again.
fn changed(cx: &mut TestAppContext, store: &Entity<Store>, session: &str, change: impl Fn(&mut Heard)) {
    store.update(cx, |store, cx| {
        let mut snapshot = Snapshot::clone(store.snapshot());
        change(snapshot.heard.entry(session_tab_key(MACHINE, session)).or_default());
        store.set(Arc::new(snapshot), cx);
    });
}

/// Whether the chat shows what the agent is writing.
fn writes(cx: &mut TestAppContext, conversation: &Entity<Conversation>) -> bool {
    conversation.read_with(cx, |conversation, _| {
        let mut items = conversation.chat().turns.iter().flat_map(|turn| turn.items.iter());
        items.any(|item| item.id().starts_with("live/"))
    })
}

/// A page with one message of the person, in a turn of its own that is over.
fn page(text: &str, turn: u64, before: Option<&str>, after: &str) -> Value {
    json!({
        "messages": [{ "id": format!("m{turn}"), "role": "user", "metadata": { "harness": "claude", "executionId": turn, "time": turn },
            "parts": [{ "type": "text", "text": text }] }],
        "turns": [{ "executionId": turn, "allocatedAt": turn, "endedAt": turn, "outcome": "completed", "failure": null,
            "files": [], "commands": { "total": 0, "failed": 0 } }],
        "cursor": { "before": before, "after": after },
        "replaced": false,
    })
}

/// What the person said in the conversation, the first first.
fn said(cx: &mut TestAppContext, conversation: &Entity<Conversation>) -> Vec<String> {
    conversation.read_with(cx, |conversation, _| {
        let items = conversation.chat().turns.iter().flat_map(|turn| turn.items.iter());
        let messages = items.filter_map(|item| match &**item {
            Item::Message(message) => Some(message.text.to_string()),
            _ => None,
        });
        messages.collect()
    })
}

#[track_caller]
fn shows(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &'static str) -> bool {
    frame(cx, window);
    cx.update_window(window.into(), |_, window, _| window.try_find(id).is_some())
        .unwrap()
}

fn write(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    cx.update_window(window.into(), |_, window, cx| window.input(text, cx))
        .unwrap();
}

fn requests(cx: &mut TestAppContext, conversation: &Entity<Conversation>) -> Vec<String> {
    conversation.read_with(cx, |conversation, _| {
        let requests = conversation.requests().iter();
        requests.map(|request| request.request_id.clone()).collect()
    })
}

fn waiting(cx: &mut TestAppContext, conversation: &Entity<Conversation>) -> Vec<String> {
    conversation.read_with(cx, |conversation, _| {
        let waiting = conversation.chat().waiting.iter();
        waiting.map(|waiting| waiting.text.clone()).collect()
    })
}

#[gpui_kit::test]
fn a_session_shows_its_conversation_and_its_terminal_on_demand(cx: &mut TestAppContext) {
    let (window, _, _) = open(cx, "Drag the split");
    assert!(shows(cx, window, "chat"));
    click(cx, window, "show-terminal");
    assert!(!shows(cx, window, "chat"));
    press(cx, window, "ctrl-`");
    assert!(shows(cx, window, "chat"));
}

#[gpui_kit::test]
fn a_conversation_reads_older_pages_and_what_changed_on_its_machine(cx: &mut TestAppContext) {
    let (window, store, conversation, vibestd) = open_played(
        cx,
        "Check the release",
        vec![
            (
                format!("{} {MACHINE}", transcript_of(RELEASE)),
                page("Second", 2, Some("b1"), "a2"),
            ),
            (
                format!("{}?before=b1", transcript_of(RELEASE)),
                page("First", 1, None, "a1"),
            ),
            (
                format!("{}?after=a2", transcript_of(RELEASE)),
                page("Third", 3, None, "a3"),
            ),
        ],
    );
    frame(cx, window);
    assert_eq!(
        said(cx, &conversation),
        ["First", "Second"],
        "its first line in sight reads the page before"
    );
    changed(cx, &store, RELEASE, |heard| heard.transcript += 1);
    frame(cx, window);
    assert_eq!(said(cx, &conversation), ["First", "Second", "Third"]);
    let asked = vibestd.asked(&transcript_of(RELEASE));
    assert_eq!(asked.len(), 3);
    assert!(
        asked
            .iter()
            .all(|request| request.target.environment_id.as_deref() == Some(MACHINE))
    );
}

#[gpui_kit::test]
fn what_the_agent_writes_shows_while_its_chat_is_on_screen(cx: &mut TestAppContext) {
    let (window, _, conversation, vibestd) = open_played(cx, "Drag the split", vec![]);
    let live = format!("{}/live", transcript_of(DRAG));
    assert!(writes(cx, &conversation));
    click(cx, window, "show-terminal");
    assert!(!writes(cx, &conversation));
    press(cx, window, "ctrl-`");
    frame(cx, window);
    assert!(writes(cx, &conversation));
    assert_eq!(vibestd.asked(&live).len(), 2);
    assert_eq!(
        vibestd.asked(&transcript_of(DRAG)).len(),
        2,
        "back on screen, the chat reads once"
    );
}

#[gpui_kit::test]
fn what_the_agent_wrote_gives_way_to_the_transcript_that_has_it(cx: &mut TestAppContext) {
    let writing = "data: {\"parts\":[{\"type\":\"text\",\"text\":\"Look\"}]}\n\ndata: {\"parts\":[]}\n\n";
    let live = (format!("{}/live {MACHINE}", transcript_of(DRAG)), json!(writing));
    let (window, _, conversation, vibestd) = open_played(cx, "Drag the split", vec![live]);
    frame(cx, window);
    assert!(!writes(cx, &conversation));
    assert_eq!(vibestd.asked(&transcript_of(DRAG)).len(), 2);
}

#[gpui_kit::test]
fn a_conversation_shows_its_session_as_it_is_now_once_it_read_what_changed(cx: &mut TestAppContext) {
    let (window, store, conversation) = open(cx, "Drag the split");
    let current = |cx: &mut TestAppContext| conversation.read_with(cx, |conversation, _| conversation.is_current());
    assert!(current(cx));
    changed(cx, &store, DRAG, |heard| heard.transcript += 1);
    assert!(!current(cx), "what is on screen is from before the change");
    frame(cx, window);
    assert!(current(cx));
}

#[gpui_kit::test]
fn a_session_whose_conversation_vibestd_cannot_read_shows_its_terminal(cx: &mut TestAppContext) {
    let (window, ..) = open(cx, "Review the split");
    assert!(!shows(cx, window, "chat"));
    assert!(!shows(cx, window, "show-terminal"), "nothing offers its conversation");
}

#[gpui_kit::test]
fn a_step_opens_below_its_line(cx: &mut TestAppContext) {
    let (window, ..) = open(cx, "Check the release");
    assert!(!shows(cx, window, "chat-s1"), "a turn that is over folds its steps");
    click(cx, window, "chat-turn-1/worked");
    assert!(shows(cx, window, "chat-s1"));
    click(cx, window, "chat-s1");
    assert!(shows(cx, window, "chat-output-s1"));
}

#[gpui_kit::test]
fn a_message_shows_as_sent_until_vibestd_has_it_and_cmd_sends_it_at_once(cx: &mut TestAppContext) {
    let interrupt = format!("POST /api/session/{DRAG}/interrupt");
    let answers = vec![takes(DRAG), (interrupt.clone(), json!({ "sessionId": DRAG }))];
    let (window, store, conversation, vibestd) = open_played(cx, "Drag the split", answers);
    write(cx, window, "And one more");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(
        sent(&vibestd, DRAG),
        [json!({ "text": "And one more", "delivery": "queue" })]
    );
    assert_eq!(
        said(cx, &conversation).last().unwrap(),
        "And one more",
        "it shows on its way"
    );
    let queue = format!("GET /api/experimental/session/{DRAG}/queue {MACHINE}");
    let waits = json!({ "messageId": 4, "text": "And one more", "files": [], "delivery": "queue" });
    vibestd.data().answers.get_mut(&queue).unwrap()["data"]
        .as_array_mut()
        .unwrap()
        .push(waits);
    changed(cx, &store, DRAG, |heard| heard.queue += 1);
    frame(cx, window);
    assert_eq!(waiting(cx, &conversation).last().unwrap(), "And one more");
    assert_ne!(
        said(cx, &conversation).last().unwrap(),
        "And one more",
        "the queue has it now"
    );
    write(cx, window, "Use points");
    press(cx, window, "cmd-enter");
    frame(cx, window);
    assert_eq!(sent(&vibestd, DRAG)[1]["delivery"], "steer");
    press(cx, window, "escape");
    frame(cx, window);
    assert_eq!(vibestd.asked(&interrupt).len(), 1);
}

#[gpui_kit::test]
fn a_waiting_message_is_sent_now_or_taken_back_into_the_field(cx: &mut TestAppContext) {
    let back = |id: u64| format!("DELETE /api/experimental/session/{DRAG}/queue/{id}");
    let answers = vec![
        takes(DRAG),
        (
            back(1),
            json!({ "text": "Then run the tests on the other Mac and send me the video.", "files": [] }),
        ),
        (
            back(3),
            json!({ "text": "Update the page about terminals.", "files": [] }),
        ),
    ];
    let (window, _, conversation, vibestd) = open_played(cx, "Drag the split", answers);
    click(cx, window, "waiting-send-1");
    frame(cx, window);
    click(cx, window, "waiting-back-3");
    frame(cx, window);
    assert_eq!(waiting(cx, &conversation).len(), 1);
    write(cx, window, " And the one about tabs.");
    press(cx, window, "enter");
    frame(cx, window);
    let sent = sent(&vibestd, DRAG);
    assert_eq!(sent[0]["delivery"], "steer");
    assert_eq!(
        sent[0]["text"],
        "Then run the tests on the other Mac and send me the video."
    );
    assert_eq!(
        sent[1]["text"],
        "Update the page about terminals. And the one about tabs."
    );
}

#[gpui_kit::test]
fn a_message_sent_now_that_vibestd_does_not_take_comes_back_before_the_draft(cx: &mut TestAppContext) {
    let back = format!("DELETE /api/experimental/session/{DRAG}/queue/1");
    let taken = json!({ "text": "Then run the tests on the other Mac and send me the video.", "files": [] });
    let refusal = json!({ "_tag": "SessionNotFound", "message": "it ended by itself" });
    let answers = vec![(back, taken), (send_to(DRAG), refusal)];
    let (window, store, _, vibestd) = open_played(cx, "Drag the split", answers);
    write(cx, window, "And the tabs.");
    click(cx, window, "waiting-send-1");
    frame(cx, window);
    assert_eq!(
        sent(&vibestd, DRAG)[0]["delivery"],
        "steer",
        "it went to the agent, which vibestd refused"
    );
    assert!(shows(cx, window, "chat-problem"), "the field says why");
    let drafts = store.read_with(cx, |store, _| store.saved())["chatDrafts"].to_string();
    let taken = drafts.find("Then run the tests").expect("the message is in the field");
    assert!(taken < drafts.find("And the tabs.").unwrap(), "before what was written");
}

#[gpui_kit::test]
fn a_pasted_picture_goes_with_the_message(cx: &mut TestAppContext) {
    let (window, _, _, vibestd) = open_played(cx, "New session", vec![takes(NEW)]);
    cx.write_to_clipboard(ClipboardItem::new_image(&Image::from_bytes(
        ImageFormat::Png,
        vec![1, 2, 3],
    )));
    cx.update_window(window.into(), |_, window, cx| {
        window.dispatch_action(Box::new(Paste), cx)
    })
    .unwrap();
    assert!(shows(cx, window, "attachment-0"));
    write(cx, window, "Look");
    press(cx, window, "enter");
    frame(cx, window);
    let files = json!([{ "name": "pasted-1.png", "content": "AQID" }]);
    assert_eq!(
        sent(&vibestd, NEW),
        [json!({ "text": "Look", "delivery": "queue", "files": files })]
    );
    assert!(!shows(cx, window, "attachment-0"));
}

#[gpui_kit::test]
fn a_draft_stays_with_its_session_and_up_brings_back_what_was_sent(cx: &mut TestAppContext) {
    let (window, store, conversation, _) = open_played(cx, "New session", vec![takes(NEW)]);
    write(cx, window, "First");
    press(cx, window, "enter");
    press(cx, window, "up");
    write(cx, window, " again");
    press(cx, window, "cmd-enter");
    frame(cx, window);
    let sent: Vec<String> = conversation.read_with(cx, |conversation, _| {
        conversation.chat().sent().map(|text| text.to_string()).collect()
    });
    assert_eq!(sent, ["First again", "First"]);
    write(cx, window, "Not yet");
    cx.executor().advance_clock(std::time::Duration::from_secs(1));
    cx.run_until_parked();
    let saved = store.read_with(cx, |store, _| store.saved());
    assert!(saved["chatDrafts"].to_string().contains("Not yet"));
}

#[gpui_kit::test]
fn a_request_does_not_take_what_is_typed(cx: &mut TestAppContext) {
    let (window, _, conversation, vibestd) = open_played(cx, "Rename the setting", vec![takes(RENAME)]);
    assert!(shows(cx, window, "chat-asks"), "the turn says that the agent waits");
    write(cx, window, "Also the docs");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(sent(&vibestd, RENAME)[0]["text"], "Also the docs");
    assert_eq!(requests(cx, &conversation), ["r1", "r2", "r3", "r4"]);
}

#[gpui_kit::test]
fn a_request_is_answered_after_tab_and_the_keyboard_goes_back_to_the_field(cx: &mut TestAppContext) {
    let answered = |id: &str| format!("POST /api/experimental/session/{RENAME}/request/{id}");
    let answers = vec![takes(RENAME), (answered("r1"), json!("")), (answered("r2"), json!(""))];
    let (window, _, conversation, vibestd) = open_played(cx, "Rename the setting", answers);
    press(cx, window, "tab");
    press(cx, window, "enter");
    assert_eq!(requests(cx, &conversation), ["r2", "r3", "r4"]);
    press(cx, window, "enter");
    assert_eq!(
        requests(cx, &conversation),
        ["r2", "r3", "r4"],
        "a second Enter answers nothing unseen"
    );
    press(cx, window, "tab");
    press(cx, window, "escape");
    write(cx, window, "Wait");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(sent(&vibestd, RENAME)[0]["text"], "Wait");
    click(cx, window, "request-option-deny");
    assert_eq!(requests(cx, &conversation), ["r3", "r4"]);
    frame(cx, window);
    let body = |id: &str| vibestd.asked(&answered(id))[0].body.clone().unwrap();
    assert_eq!(body("r1"), json!({ "type": "option", "optionId": "allow" }));
    assert_eq!(body("r2"), json!({ "type": "option", "optionId": "deny" }));
}

#[gpui_kit::test]
fn an_answer_given_in_the_terminal_takes_the_card_away(cx: &mut TestAppContext) {
    let (window, store, conversation, vibestd) = open_played(cx, "Rename the setting", vec![]);
    assert!(
        shows(cx, window, "request-option-allow_always"),
        "the card offers what the harness offers"
    );
    let open = format!("GET /api/experimental/session/{RENAME}/request {MACHINE}");
    vibestd.data().answers.get_mut(&open).unwrap()["data"]
        .as_array_mut()
        .unwrap()
        .remove(0);
    changed(cx, &store, RENAME, |heard| heard.requests += 1);
    frame(cx, window);
    assert_eq!(requests(cx, &conversation), ["r2", "r3", "r4"]);
    assert!(!shows(cx, window, "request-option-allow_always"));
}

/// What the agent of the session runs with, as vibestd reads it.
fn agent_of(session: &str) -> String {
    format!("GET /api/experimental/session/{session}/chat {MACHINE}")
}

fn control_of(session: &str) -> String {
    format!("POST /api/experimental/session/{session}/chat")
}

/// An agent that runs Opus with high effort, a quarter into its context, and can compact in the chat.
fn agent(changes: Value, controls: Value) -> Value {
    json!({
        "model": { "provider": null, "model": "opus" }, "effort": "high", "efforts": ["low", "high"],
        "context": { "tokens": 50000, "window": 200000 },
        "commands": [{ "name": "compact", "description": "Summarize the conversation" }],
        "terminalCommands": ["login"], "changes": changes, "controls": controls,
    })
}

/// vibestd takes this change and waits for the agent.
fn waits_for(control: Value) -> Value {
    json!({ "controlId": "c1", "control": control, "status": "waiting", "text": null })
}

/// What was asked of the session's agent.
fn asked_of(vibestd: &FakeVibestd, session: &str) -> Vec<Value> {
    let asked = vibestd.asked(&control_of(session)).into_iter();
    asked.map(|request| request.body.unwrap()).collect()
}

#[gpui_kit::test]
fn the_agents_model_is_chosen_under_the_field(cx: &mut TestAppContext) {
    let models = json!([{ "modelId": "sonnet", "name": "Sonnet", "default": false }]);
    let sonnet = json!({ "type": "model", "provider": null, "model": "sonnet" });
    let answers = vec![
        (agent_of(DRAG), agent(json!("session"), json!([]))),
        ("GET /api/harness/claude/model".to_string(), listed(&models)),
        (control_of(DRAG), waits_for(sonnet.clone())),
    ];
    let (window, _, _, vibestd) = open_played(cx, "Drag the split", answers);
    assert!(shows(cx, window, "chat-context"), "it says how full the context is");
    click(cx, window, "chat-model");
    until(cx, window, |window| window.try_find("popup-menu").is_some());
    // The only row, whether the pointer left it chosen or not.
    press(cx, window, "down");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(asked_of(&vibestd, DRAG), [sonnet]);
    assert!(shows(cx, window, "chat-said-0"), "it waits for the agent");
}

#[gpui_kit::test]
fn a_command_of_the_chat_goes_to_the_agent_and_one_of_its_terminal_stays(cx: &mut TestAppContext) {
    let compact = json!({ "type": "command", "name": "compact", "args": "" });
    let answers = vec![
        (agent_of(DRAG), agent(json!(null), json!([]))),
        (control_of(DRAG), waits_for(compact.clone())),
    ];
    let (window, _, _, vibestd) = open_played(cx, "Drag the split", answers);
    write(cx, window, "/co");
    click(cx, window, "command-compact");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(asked_of(&vibestd, DRAG), [compact]);
    write(cx, window, "/login");
    assert!(shows(cx, window, "command-in-terminal"), "it is not offered");
    press(cx, window, "enter");
    assert!(
        shows(cx, window, "chat-problem"),
        "it says that it works in the terminal"
    );
    assert_eq!(asked_of(&vibestd, DRAG).len(), 1);
    assert!(sent(&vibestd, DRAG).is_empty(), "neither is a message");
}

#[gpui_kit::test]
fn a_command_the_agent_did_not_take_comes_back_to_the_field(cx: &mut TestAppContext) {
    let compact = json!({ "type": "command", "name": "compact", "args": "now" });
    let answers = vec![
        (agent_of(DRAG), agent(json!(null), json!([]))),
        (control_of(DRAG), waits_for(compact.clone())),
    ];
    let (window, store, _, vibestd) = open_played(cx, "Drag the split", answers);
    write(cx, window, "/compact now");
    press(cx, window, "enter");
    frame(cx, window);
    let failed = json!([{ "controlId": "c1", "control": compact, "status": "failed", "text": "Busy" }]);
    vibestd
        .data()
        .answers
        .insert(agent_of(DRAG), agent(json!(null), failed));
    changed(cx, &store, DRAG, |heard| heard.chat += 1);
    frame(cx, window);
    assert!(shows(cx, window, "chat-said-0"), "it says why");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(asked_of(&vibestd, DRAG), [compact.clone(), compact]);
}

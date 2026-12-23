//! The chat view, on the conversations of fixtures/chat.json.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Entity, TestAppContext, WindowHandle};
use serde_json::Value;
use vibest_desktop::conversation::{Conversation, in_fixture};
use vibest_desktop::store::Store;
use vibest_state::chat::{Item, Outcome};
use vibest_state::model::Session;
use vibest_state::project_tabs::session_tab_key;

use crate::{click, frame, groups_of, open_window, press, snapshot_from};

/// Opens the window on the session with this title.
fn open(cx: &mut TestAppContext, title: &str) -> (WindowHandle<Root>, Entity<Store>, Entity<Conversation>) {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/chat.json");
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let snapshot = snapshot_from(&fixture);
    let groups = groups_of(&snapshot);
    let named = |session: &&Session| session.session.title == title;
    let session = groups[0].sessions.iter().find(named).unwrap().clone();
    let (window, store) = open_window(cx, snapshot);
    store.update(cx, |store, cx| {
        store.set_chats(in_fixture(&fixture), cx);
        store.open_session(session.environment_id(), session.id(), cx);
    });
    frame(cx, window);
    frame(cx, window);
    let key = session_tab_key(session.environment_id(), session.id());
    let conversation = store
        .read_with(cx, |store, _| store.conversation(&key).cloned())
        .unwrap();
    (window, store, conversation)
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
        let requests = conversation.chat().requests.iter();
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
fn a_step_opens_below_its_line(cx: &mut TestAppContext) {
    let (window, ..) = open(cx, "Check the release");
    assert!(!shows(cx, window, "chat-s1"), "a turn that is over folds its steps");
    click(cx, window, "chat-turn-1/worked");
    assert!(shows(cx, window, "chat-s1"));
    click(cx, window, "chat-s1");
    assert!(shows(cx, window, "chat-output-s1"));
}

#[gpui_kit::test]
fn a_message_waits_while_the_agent_works_and_goes_in_at_once_with_cmd(cx: &mut TestAppContext) {
    let (window, _, conversation) = open(cx, "Drag the split");
    write(cx, window, "And one more");
    press(cx, window, "enter");
    assert_eq!(waiting(cx, &conversation).last().unwrap(), "And one more");
    write(cx, window, "Use points");
    press(cx, window, "cmd-enter");
    assert_eq!(waiting(cx, &conversation).len(), 4);
    conversation.read_with(cx, |conversation, _| {
        let last = conversation.chat().turns.last().unwrap();
        assert!(matches!(&**last.items.last().unwrap(), Item::Message(message) if &*message.text == "Use points"));
    });
    press(cx, window, "escape");
    conversation.read_with(cx, |conversation, _| {
        assert_eq!(conversation.chat().turns.last().unwrap().outcome, Outcome::Stopped);
    });
}

#[gpui_kit::test]
fn a_waiting_message_is_sent_now_or_taken_back_into_the_field(cx: &mut TestAppContext) {
    let (window, _, conversation) = open(cx, "Drag the split");
    click(cx, window, "waiting-send-1");
    click(cx, window, "waiting-back-3");
    assert_eq!(waiting(cx, &conversation).len(), 1);
    frame(cx, window);
    write(cx, window, " And the one about tabs.");
    press(cx, window, "enter");
    let left = waiting(cx, &conversation);
    assert_eq!(left[1], "Update the page about terminals. And the one about tabs.");
}

#[gpui_kit::test]
fn a_draft_stays_with_its_session_and_up_brings_back_what_was_sent(cx: &mut TestAppContext) {
    let (window, store, conversation) = open(cx, "New session");
    write(cx, window, "First");
    press(cx, window, "enter");
    press(cx, window, "up");
    write(cx, window, " again");
    press(cx, window, "cmd-enter");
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
    let (window, _, conversation) = open(cx, "Rename the setting");
    assert!(shows(cx, window, "chat-asks"), "the turn says that the agent waits");
    write(cx, window, "Also the docs");
    press(cx, window, "enter");
    assert_eq!(waiting(cx, &conversation), ["Also the docs"]);
    assert_eq!(requests(cx, &conversation), ["r1", "r2", "r3", "r4"]);
}

#[gpui_kit::test]
fn a_request_is_answered_after_tab_and_the_keyboard_goes_back_to_the_field(cx: &mut TestAppContext) {
    let (window, _, conversation) = open(cx, "Rename the setting");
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
    assert_eq!(waiting(cx, &conversation), ["Wait"]);
    click(cx, window, "request-option-deny");
    assert_eq!(requests(cx, &conversation), ["r3", "r4"]);
}

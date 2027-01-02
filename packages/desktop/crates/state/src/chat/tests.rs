use serde_json::{Value, json};

use super::*;
use crate::composer::Attached;

/// What the example of the design answers, as the scripts play it.
fn example<T: serde::de::DeserializeOwned>(call: &str) -> T {
    let fixture: Value = serde_json::from_str(include_str!("../../fixtures/chat.json")).unwrap();
    let path = format!("GET /api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd/{call}");
    serde_json::from_value(fixture["answers"][path].clone()).unwrap()
}

/// The example, read.
fn shown() -> Chat {
    let mut chat = Chat::default();
    chat.take_inbox(example::<Rows<SessionInboxItem>>("inbox").data);
    chat.take(&Which::Newest, example("message"));
    chat
}

#[derive(Deserialize)]
struct Rows<T> {
    data: Vec<T>,
}

/// A page with a message for each id, the oldest first, which says it.
fn page(ids: &[&str], older: Option<&str>, newer: Option<&str>) -> SessionMessagePage {
    let messages = ids.iter().rev().map(|id| {
        json!({ "id": id, "role": "user", "metadata": { "harness": "claude" }, "parts": [{ "type": "text", "text": id }] })
    });
    let cursor = json!({ "previous": newer, "next": older });
    serde_json::from_value(json!({ "data": messages.collect::<Value>(), "cursor": cursor })).unwrap()
}

fn inbox(texts: &[&str]) -> Vec<SessionInboxItem> {
    let items = texts.iter().zip(1..).map(|(text, id)| {
        json!({ "id": id, "type": "user", "payload": { "text": text, "files": [] }, "delivery": "queue",
            "sender": { "type": "user" }, "time": { "created": 1 } })
    });
    serde_json::from_value(items.collect()).unwrap()
}

fn ids(chat: &Chat) -> Vec<&str> {
    chat.messages.iter().map(|message| message.id.as_str()).collect()
}

fn waiting(chat: &Chat) -> Vec<&str> {
    chat.waiting.iter().map(|each| each.payload.text.as_str()).collect()
}

#[test]
fn the_first_page_has_the_messages_and_how_a_turn_ended() {
    let chat = shown();
    assert_eq!(ids(&chat), ["c41:0", "c41:612", "idle:4", "c41:4096", "c41:5020"]);
    let over: Vec<_> = chat
        .messages
        .iter()
        .filter_map(ended)
        .map(|idle| idle.commands.failed)
        .collect();
    assert_eq!(over, [1]);
    assert_eq!(waiting(&chat), ["Then open a pull request."]);
    assert_eq!(chat.messages[0].metadata.delivered[0].message_id, 7);
    let Part::DynamicTool4(failed) = &chat.messages[1].parts[1] else {
        panic!("{:?}", chat.messages[1].parts[1])
    };
    assert_eq!(failed.call_provider_metadata.vibest.exit_code, Some(1));
    assert_eq!(chat.message_with_step("c41:1040"), Some("c41:612"));
    assert!(!chat.has_older());
    assert_eq!(chat.newer(), Which::Since("newer:c41:4096".into()));
}

#[test]
fn finds_a_denied_step_by_its_ref() {
    let denied = json!({
        "type": "dynamic-tool",
        "toolName": "Bash",
        "toolCallId": "toolu_denied",
        "input": null,
        "state": "output-denied",
        "approval": { "id": "toolu_denied", "approved": false, "reason": "Skip build folder for now." },
        "callProviderMetadata": { "vibest": { "ref": "c41:99", "size": 0, "title": "Make the build folder", "kind": "command" } }
    });
    let mut page = page(&["m1"], None, None);
    page.data[0].parts = serde_json::from_value(json!([denied])).unwrap();
    let mut chat = Chat::default();
    chat.take(&Which::Newest, page);
    assert_eq!(chat.message_with_step("c41:99"), Some("m1"));
}

#[test]
fn a_newer_page_takes_the_place_of_all_from_its_first_message_on() {
    let mut chat = Chat::default();
    assert_eq!(chat.newer(), Which::Newest);
    chat.take(&Which::Newest, page(&["a", "b", "c"], Some("a"), Some("b")));
    chat.take(&chat.newer(), page(&["b", "d"], None, Some("d")));
    assert_eq!(ids(&chat), ["a", "b", "d"]);
    assert!(chat.has_older(), "a newer page says nothing of the older ones");
    assert_eq!(chat.newer(), Which::Since("d".into()));
    chat.take(&chat.newer(), page(&[], None, Some("d")));
    assert_eq!(ids(&chat), ["a", "b", "d"], "nothing changed since");
}

#[test]
fn an_older_page_goes_before_the_first_message() {
    let mut chat = Chat::default();
    chat.take(&Which::Newest, page(&["c", "d"], Some("c"), Some("d")));
    chat.take(&chat.older().unwrap(), page(&["a", "b"], None, None));
    assert_eq!(ids(&chat), ["a", "b", "c", "d"]);
    assert_eq!((chat.older(), chat.newer()), (None, Which::Since("d".into())));
}

#[test]
fn a_turn_that_is_longer_than_a_page_keeps_what_is_before_the_page() {
    let mut chat = Chat::default();
    chat.take(&Which::Newest, page(&["c", "d"], Some("c"), Some("c")));
    chat.take(&chat.older().unwrap(), page(&["a", "b"], Some("a"), None));
    // vibestd refuses the page since "c", which would be too long, and the newest one is read.
    chat.take(&Which::Newest, page(&["d", "e"], Some("d"), Some("c")));
    assert_eq!(ids(&chat), ["a", "b", "c", "d", "e"]);
    assert_eq!(chat.older(), Some(Which::Before("a".into())));
    assert_eq!(chat.newer(), Which::Since("c".into()));
}

#[test]
fn a_conversation_that_starts_over_leaves_nothing_of_before() {
    let mut chat = shown();
    chat.take_inbox(vec![]);
    chat.take(&Which::Newest, page(&["z"], None, Some("z")));
    assert_eq!((ids(&chat), chat.waiting.len()), (vec!["z"], 0));
}

#[test]
fn a_conversation_that_vibestd_cannot_read_says_why() {
    let notice = json!({ "type": "data-vibest-notice", "data": { "kind": "unsupported", "text": "Not for Pi." } });
    let mut cannot = page(&["unsupported"], None, None);
    cannot.data[0].parts = serde_json::from_value(json!([notice])).unwrap();
    let mut chat = Chat::default();
    chat.take(&Which::Newest, cannot);
    assert_eq!((chat.unread.as_deref(), chat.messages.len()), (Some("Not for Pi."), 0));
}

#[test]
fn a_message_that_the_agent_has_waits_no_more() {
    let mut chat = shown();
    let mut newer: SessionMessagePage = example("message");
    newer.data.truncate(2);
    newer.data[1].metadata.delivered[0].message_id = 9;
    chat.take(&chat.newer(), newer);
    assert!(chat.waiting.is_empty(), "the inbox was read before it");
}

#[test]
fn a_delivered_waiting_message_stays_marked_until_it_stands_in_the_conversation() {
    let mut chat = shown();
    assert!(!chat.is_delivered(9));
    chat.mark_delivered(9);
    assert!(chat.is_delivered(9));
    assert_eq!(waiting(&chat), ["Then open a pull request."]);
    let mut newer: SessionMessagePage = example("message");
    newer.data.truncate(2);
    newer.data[1].metadata.delivered[0].message_id = 9;
    chat.take(&chat.newer(), newer);
    assert!(chat.waiting.is_empty());
    assert!(!chat.is_delivered(9));
}

#[test]
fn a_refused_take_back_stays_hidden_until_the_next_queue_read_decides() {
    let mut chat = shown();
    let queued = example::<Rows<SessionInboxItem>>("inbox").data;
    chat.hide(9, true);
    assert!(chat.waiting.is_empty());
    chat.show_if_waiting(9);
    // An inbox read that started before the refusal does not flash it back.
    chat.take_inbox(queued.clone());
    assert!(chat.waiting.is_empty());

    chat.ask();
    chat.take_inbox(queued.clone());
    assert_eq!(waiting(&chat), ["Then open a pull request."]);

    let mut failed = queued;
    failed[0].failed = Some("Its terminal is gone".into());
    chat.hide(9, true);
    chat.show_if_waiting(9);
    chat.ask();
    chat.take_inbox(failed);
    assert_eq!(chat.waiting[0].failed.as_deref(), Some("Its terminal is gone"));

    chat.hide(9, true);
    chat.show_if_waiting(9);
    chat.ask();
    chat.take_inbox(vec![]);
    assert!(chat.waiting.is_empty());
}

fn letter(text: &str) -> Letter {
    Letter {
        text: text.into(),
        files: vec![],
    }
}

/// Reads what waits and the newer messages, which are these.
fn read(chat: &mut Chat, inbox: Vec<SessionInboxItem>, page: SessionMessagePage) {
    chat.ask();
    chat.take_inbox(inbox);
    chat.take(&chat.newer(), page);
}

#[test]
fn a_message_to_an_agent_that_rests_is_said_at_once_and_stays_there_until_the_agent_took_it() {
    let mut chat = Chat::default();
    read(&mut chat, vec![], page(&["a"], None, Some("a")));
    let (id, request) = chat.send(letter("Go on"), 9, true);
    assert_eq!(ids(&chat), ["a", "sent:1"]);
    chat.queued(&request, 1);
    chat.sent(id, Ok(()));
    read(&mut chat, inbox(&["Go on"]), page(&["a"], None, Some("a")));
    assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "sent:1"], vec![]));
    read(&mut chat, vec![], page(&["a", "Go on"], None, Some("b")));
    assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "Go on"], vec![]));
}

#[test]
fn a_message_to_an_agent_that_works_waits_until_the_agent_took_it() {
    let mut chat = Chat::default();
    read(&mut chat, inbox(&["First"]), page(&["a"], None, Some("a")));
    let (id, request) = chat.send(letter("Then this"), 9, false);
    assert_eq!((ids(&chat), waiting(&chat)), (vec!["a"], vec!["First", "Then this"]));
    assert!(chat.queued(&request, 2) && !chat.queued("from a phone", 3));
    chat.hide(2, true);
    assert_eq!(waiting(&chat), ["First"], "it goes back into the field");
    chat.hide(2, false);
    chat.sent(id, Ok(()));
    read(&mut chat, inbox(&["First", "Then this"]), page(&["a"], None, Some("a")));
    assert_eq!(waiting(&chat), ["First", "Then this"]);
    read(&mut chat, inbox(&["Then this"]), page(&["a", "First"], None, Some("b")));
    assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "First"], vec!["Then this"]));
}

#[test]
fn a_message_is_known_by_its_number_and_not_by_its_words() {
    let mut chat = Chat::default();
    read(&mut chat, inbox(&["continue"]), page(&["a"], None, Some("a")));
    let (id, request) = chat.send(letter("continue"), 9, true);
    chat.queued(&request, 2);
    chat.sent(id, Ok(()));
    read(
        &mut chat,
        inbox(&["continue", "continue"]),
        page(&["a"], None, Some("a")),
    );
    let both = (vec!["a", "sent:1"], vec!["continue"]);
    assert_eq!((ids(&chat), waiting(&chat)), both, "the other one still waits");

    let mut chat = Chat::default();
    let (_, request) = chat.send(letter("The wait is too short."), 9, true);
    chat.take(&Which::Newest, example("message"));
    chat.queued(&request, 7);
    assert_eq!(ids(&chat), ids(&shown()), "the page that was under way has it");
}

#[test]
fn a_message_whose_answer_got_lost_is_not_sent_twice() {
    let mut chat = Chat::default();
    let (id, request) = chat.send(letter("Go on"), 9, true);
    chat.sent(id, Err("The connection was lost".into()));
    chat.queued(&request, 1);
    assert_eq!((ids(&chat), waiting(&chat)), (vec!["sent:1"], vec![]), "vibestd has it");

    let (id, request) = chat.send(letter("Next"), 10, true);
    assert!(!chat.sent(id, Err("The connection was lost".into())));
    chat.take_back(id);
    let (id, again) = chat.send(letter("Next"), 11, true);
    assert_eq!(again, request);
    let is_untold = chat.sent(id, Err("The connection was lost".into()));
    assert!(is_untold, "vibestd may have it from before");
    chat.take_back(id);
    let (_, other) = chat.send(letter("Next, please"), 12, true);
    assert_ne!(other, request, "these are other words");
    let (_, later) = chat.send(letter("Next"), 13, true);
    assert_ne!(later, request, "this is a new message with the words of the old one");
}

#[test]
fn the_version_goes_up_only_with_other_messages() {
    let mut chat = shown();
    let version = chat.version();
    read(&mut chat, inbox(&["Later"]), example("message"));
    assert_eq!((waiting(&chat), chat.version()), (vec!["Later"], version));
    chat.send(letter("Go on"), 9, true);
    assert_ne!(chat.version(), version);
}

#[test]
fn a_message_that_was_not_taken_says_why_and_goes_back_into_the_field() {
    let mut chat = Chat::default();
    let picture = Attached {
        name: "a.png".into(),
        bytes: Arc::default(),
        path: None,
    };
    let with_picture = Letter {
        files: vec![picture],
        ..letter("Go on")
    };
    let (id, _) = chat.send(with_picture.clone(), 9, true);
    assert_eq!(chat.messages[0].parts.len(), 2);
    assert!(chat.sent_file("sent:1:0").is_some());
    chat.sent(id, Err("The session has ended".into()));
    read(&mut chat, vec![], page(&["a"], None, Some("a")));
    assert_eq!(ids(&chat), ["a"]);
    assert_eq!(chat.waiting[0].failed.as_deref(), Some("The session has ended"));
    assert_eq!(chat.waiting[0].payload.files[0].name, "a.png");
    assert!(chat.has_unsent());
    assert_eq!(chat.take_back(id), Some(with_picture));
    assert!(!chat.has_unsent());
    assert!(chat.waiting.is_empty() && chat.sent_file("sent:1:0").is_none());

    let mut failed = inbox(&["Lost"]);
    failed[0].failed = Some("Its terminal is gone".into());
    chat.take_inbox(failed.clone());
    assert_eq!(chat.take_back(1), None, "vibestd has it");
    chat.hide(1, true);
    chat.take_inbox(failed);
    assert!(chat.waiting.is_empty(), "vibestd still lists it");
    chat.hide(1, false);
    assert_eq!(waiting(&chat), ["Lost"]);
}

#[test]
fn the_line_of_work_says_how_long_and_where_to_answer() {
    let mut chat = shown();
    let words = |chat: &Chat, status, asks: Option<&[Ask]>| {
        let doing = chat.doing(status, asks)?;
        Some(doing.words("Claude", 1_800_000_000_000))
    };
    let works = words(&chat, AgentStatus::Working, None);
    assert_eq!(works.as_deref(), Some("Working · 1m 12s"));
    assert_eq!(words(&chat, AgentStatus::Idle, None), None);
    let unread = words(&chat, AgentStatus::Blocked, None);
    assert_eq!(unread, None, "what it asks is still to be read");
    let there = words(&chat, AgentStatus::Blocked, Some(&[]));
    assert_eq!(there.as_deref(), Some("Claude waits for you in its terminal"));
    let form = json!({ "id": "req_2ab7c0315001Zx3CvB6nMqWeRt", "title": "Questions",
        "metadata": { "kind": "question" }, "facts": [], "fields": [] });
    let asks = [Ask::Form(serde_json::from_value(form).unwrap())];
    let here = words(&chat, AgentStatus::Blocked, Some(&asks));
    assert_eq!(here.as_deref(), Some("Waits for your answer"));
    let works = words(&chat, AgentStatus::Working, Some(&asks));
    assert_eq!(works.as_deref(), Some("Working · 1m 12s"), "a helper asks");
    // A turn that Vibest did not see has no number: the message that began it says when.
    for message in &mut chat.messages {
        message.metadata.execution_id = None;
    }
    let works = words(&chat, AgentStatus::Working, None);
    assert_eq!(works.as_deref(), Some("Working · 1m 12s"));
    assert_eq!(duration(3_780_000), "1h 3m");

    let thinking = Doing::Works {
        since: Some(1_799_999_991_000),
        at: Work::Thinking,
    };
    assert_eq!(thinking.words("Claude", 1_800_000_000_000), "Thinking · 9s");
    assert_eq!(
        Doing::Works {
            since: None,
            at: Work::Thinking,
        }
        .words("Claude", 1_800_000_000_000),
        "Thinking"
    );
    let running = Doing::Works {
        since: Some(1_799_999_986_000),
        at: Work::step("git grep -n UIMessage\nsecond line"),
    };
    assert_eq!(
        running.words("Claude", 1_800_000_000_000),
        "Working · 14s · git grep -n UIMessage"
    );
    let unnamed = Doing::Works {
        since: Some(1_799_999_986_000),
        at: Work::step("   "),
    };
    assert_eq!(unnamed.words("Claude", 1_800_000_000_000), "Working · 14s");
    assert_eq!(
        Doing::Works {
            since: None,
            at: Work::step("ls"),
        }
        .words("Claude", 1_800_000_000_000),
        "Working · ls"
    );
}

#[test]
fn the_time_counts_from_the_turn_that_runs_and_not_from_a_message_on_its_way() {
    let says = |page: SessionMessagePage| {
        let mut chat = Chat::default();
        chat.take(&Which::Newest, page);
        chat.send(letter("Go on"), 1_799_999_998_000, true);
        chat.doing(AgentStatus::Working, None)
            .map(|doing| doing.words("Antigravity", 1_800_000_000_000))
    };
    let mut page: SessionMessagePage = example("message");
    assert_eq!(says(page.clone()).as_deref(), Some("Working · 1m 12s"));
    // The newest are first: without them the last turn is over.
    page.data.drain(..2);
    assert_eq!(says(page).as_deref(), Some("Working"));
}

#[test]
fn a_session_shows_its_terminal_until_the_person_switches() {
    let mut views = Views::default();
    let a = RowId::session("e", "a");
    assert!(!views.is_chat(&a));
    views.show(&a, true);
    let kept: Views = serde_json::from_str(&serde_json::to_string(&views).unwrap()).unwrap();
    assert!(kept.is_chat(&a) && !kept.is_chat(&RowId::session("e", "b")));
    views.show(&a, false);
    assert_eq!(views, Views::default());
}

#[test]
fn neither_the_first_message_nor_one_before_the_last_compaction_is_changed() {
    let said = |id: &str| {
        json!({ "id": id, "role": "user", "metadata": { "harness": "pi", "editable": true },
        "parts": [{ "type": "text", "text": id }] })
    };
    let compacted = json!({ "id": "c", "role": "assistant", "metadata": { "harness": "pi" },
        "parts": [{ "type": "data-vibest-notice", "data": { "kind": "compacted", "text": "" } }] });
    let changed = |messages: Value| {
        let chat = Chat {
            messages: serde_json::from_value(messages).unwrap(),
            ..Chat::default()
        };
        ["a", "b", "d"].map(|id| chat.rewordable(id).is_some())
    };
    assert_eq!(changed(json!([said("a"), said("b")])), [false, true, false]);
    assert_eq!(
        changed(json!([said("a"), said("b"), compacted, said("d")])),
        [false, false, true]
    );
}

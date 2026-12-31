use serde_json::{Value, json};
use vibest_state::chat::Which;

use super::*;
use crate::turns::File;

#[test]
fn a_line_that_was_being_written_stays_the_same_when_the_conversation_has_it() {
    let take = |chat: &mut Chat, parts: Value| {
        let metadata = json!({ "harness": "claude", "time": 5 });
        let page = json!({ "data": [{ "id": "a", "role": "assistant", "metadata": metadata, "parts": parts }],
            "cursor": { "previous": null, "next": null } });
        chat.take(&Which::Newest, serde_json::from_value(page).unwrap());
    };
    let writing = |id, is_thought, text: &str| Writing {
        id,
        is_thought,
        text: text.into(),
    };
    let live = |words| [writing(1, true, "Hm"), writing(2, false, words)];
    let works = || {
        Some(Doing::Works {
            since: None,
            at: Work::Any,
        })
    };
    let (mut chat, mut page) = (Chat::default(), Page::default());
    let keys = |page: &Page| page.rows.iter().map(|row| row.key.clone()).collect::<Vec<_>>();
    take(&mut chat, json!([{ "type": "text", "text": "I look." }]));
    page.lay(&chat, &live("The")[..1], works(), None);
    assert_eq!(keys(&page), ["a/0", NOW], "thinking has no line of its own");
    assert_eq!(
        page.rows.last().map(|row| &row.line),
        Some(&Line::Now(Doing::Works {
            since: None,
            at: Work::Thinking,
        }))
    );
    page.lay(&chat, &live("The"), works(), None);
    assert_eq!(keys(&page), ["a/0", "live-2", NOW]);
    assert_eq!(
        page.rows.last().map(|row| &row.line),
        Some(&Line::Now(Doing::Works {
            since: None,
            at: Work::Any,
        }))
    );
    let version = page.version;
    assert!(page.lay(&chat, &live("The wait"), works(), None));
    assert!(!page.lay(&chat, &live("The wait"), works(), None));
    assert_eq!(page.version, version, "the list has the same lines");

    let thought =
        json!({ "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": "r", "size": 2 } } });
    let said = [
        json!({ "type": "text", "text": "I look." }),
        thought,
        json!({ "type": "text", "text": "The wait is in seconds." }),
    ];
    take(&mut chat, json!(said));
    for live in [&live("The wait")[..], &[]] {
        page.lay(&chat, live, works(), None);
        assert_eq!(keys(&page), ["a/0", "live-2", NOW]);
    }
    assert!(matches!(&page.rows[1].line, Line::Item(Item::Text { text, .. }) if text.ends_with("seconds.")));
    page.lay(&chat, &[writing(3, false, "Next")], works(), None);
    assert_eq!(keys(&page), ["a/0", "live-2", "live-3", NOW]);
}

#[test]
fn a_thought_at_the_end_shows_in_the_foot_line_above_a_message_on_its_way() {
    let thought =
        json!({ "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": "r", "size": 2 } } });
    let page_json = json!({
        "data": [
            { "id": "sent:1", "role": "user", "metadata": { "harness": "", "time": 9 }, "parts": [{ "type": "text", "text": "And?" }] },
            { "id": "a", "role": "assistant", "metadata": { "harness": "claude", "time": 5, "executionId": 1 }, "parts": [thought] }
        ],
        "cursor": { "previous": null, "next": null }
    });
    let mut chat = Chat::default();
    chat.take(&Which::Newest, serde_json::from_value(page_json).unwrap());
    let mut page = Page::default();
    let works = Some(Doing::Works {
        since: Some(5),
        at: Work::Any,
    });
    page.lay(&chat, &[], works, None);
    assert_eq!(
        page.rows.iter().map(|row| row.key.as_str()).collect::<Vec<_>>(),
        ["sent:1", NOW]
    );
    assert_eq!(
        page.rows.last().map(|row| &row.line),
        Some(&Line::Now(Doing::Works {
            since: Some(5),
            at: Work::Thinking,
        }))
    );
}

fn file(at: usize) -> File {
    File {
        part: at.to_string(),
        name: "logo.png".into(),
        is_picture: true,
    }
}

#[test]
fn a_page_reads_the_small_pictures_it_has_room_for() {
    let row = |line: Line| Row {
        key: String::new(),
        is_inside: false,
        line,
    };
    let pictures = Line::Pictures {
        fold: "a/worked".into(),
        groups: vec![],
        files: (0..12).map(file).collect(),
    };
    let mut page = Page {
        rows: vec![row(pictures)],
        sight: 0..1,
        column: 292.0,
        ..Page::default()
    };
    let mut unread = page.unread_pictures(|_| false);
    unread.sort_unstable();
    assert_eq!(unread, ["0", "1"], "beside them stands +10");
}

#[test]
fn a_page_reads_the_pictures_in_sight_and_keeps_those_about_them() {
    let row = |at: usize| {
        let (id, files) = (format!("a/{at}"), vec![file(at)]);
        Row {
            key: id.clone(),
            is_inside: false,
            line: Line::Item(Item::Files { id, files }),
        }
    };
    let mut page = Page {
        rows: (0..200).map(row).collect(),
        ..Page::default()
    };
    let mut unread = |sight: Range<usize>| {
        page.sight = sight;
        let mut unread: Vec<usize> = page
            .unread_pictures(|_| false)
            .iter()
            .map(|at| at.parse().unwrap())
            .collect();
        unread.sort_unstable();
        (unread.first().copied(), unread.last().copied(), page.pictures.len())
    };
    assert_eq!(unread(190..200), (Some(190), Some(199), 10));
    assert_eq!(unread(185..195), (Some(185), Some(189), 15), "a few lines further");
    assert_eq!(unread(100..110), (Some(100), Some(109), 10), "the others went");
}

#[test]
fn a_line_being_written_with_a_leading_empty_line_stays_once_and_keeps_its_key() {
    let take = |chat: &mut Chat, parts: Value| {
        let metadata = json!({ "harness": "claude", "time": 5 });
        let page = json!({ "data": [{ "id": "a", "role": "assistant", "metadata": metadata, "parts": parts }],
            "cursor": { "previous": null, "next": null } });
        chat.take(&Which::Newest, serde_json::from_value(page).unwrap());
    };
    let writing = [Writing {
        id: 2,
        is_thought: false,
        text: "\nThe wait".into(),
    }];
    let works = || {
        Some(Doing::Works {
            since: None,
            at: Work::Any,
        })
    };
    let (mut chat, mut page) = (Chat::default(), Page::default());
    let keys = |page: &Page| page.rows.iter().map(|row| row.key.as_str()).collect::<Vec<_>>();
    take(&mut chat, json!([{ "type": "text", "text": "I look." }]));
    page.lay(&chat, &writing, works(), None);
    assert_eq!(keys(&page), ["a/0", "live-2", NOW]);
    assert!(matches!(&page.rows[1].line, Line::Writes(text, _) if text == "\nThe wait"));

    take(
        &mut chat,
        json!([
            { "type": "text", "text": "I look." },
            { "type": "text", "text": "\nThe wait is in seconds." },
        ]),
    );
    page.lay(&chat, &writing, works(), None);
    assert_eq!(keys(&page), ["a/0", "live-2", NOW]);
    assert!(matches!(&page.rows[1].line, Line::Item(Item::Text { text, .. }) if text == "\nThe wait is in seconds."));
    page.lay(&chat, &[], works(), None);
    assert_eq!(keys(&page), ["a/0", "live-2", NOW]);
}

#[test]
fn ending_a_running_turn_while_scrolled_up_keeps_folded_folded_and_opened_open() {
    let tool = |id: &str, kind: &str, title: &str| {
        json!({
            "type": "dynamic-tool",
            "toolName": "tool",
            "toolCallId": id,
            "state": "output-available",
            "input": null,
            "output": null,
            "callProviderMetadata": { "vibest": { "ref": id, "size": 1, "title": title, "kind": kind } }
        })
    };
    let thought = json!({
        "type": "reasoning",
        "text": "",
        "providerMetadata": { "vibest": { "ref": "r1", "size": 1 } }
    });
    let meta = json!({ "harness": "claude", "time": 1_000, "executionId": 1 });
    let user = json!({ "id": "u1", "role": "user", "metadata": meta, "parts": [{ "type": "text", "text": "Fix it" }] });
    let steps = [
        tool("s1", "command", "pnpm test"),
        tool("s2", "read", "a.rs"),
        tool("s3", "read", "b.rs"),
        thought,
        tool("s4", "edit", "a.rs"),
    ];
    let running_msg = json!({ "id": "a1", "role": "assistant", "metadata": meta, "parts": steps });
    let mut done_parts = steps.to_vec();
    done_parts.push(json!({ "type": "text", "text": "Fixed." }));
    let done_msg = json!({ "id": "a1", "role": "assistant", "metadata": meta, "parts": done_parts });
    let idle = json!({
        "id": "idle:1",
        "role": "system",
        "metadata": { "harness": "claude", "time": 21_000, "executionId": 1 },
        "parts": [{
            "type": "data-vibest-idle",
            "data": { "outcome": "completed", "allocatedAt": 1_000, "endedAt": 21_000, "files": [],
                "commands": { "total": 1, "failed": 0 } }
        }]
    });
    let load = |chat: &mut Chat, mut messages: Vec<Value>| {
        messages.reverse();
        let page = json!({ "data": messages, "cursor": { "previous": null, "next": null } });
        chat.take(&Which::Newest, serde_json::from_value(page).unwrap());
    };
    let keys = |page: &Page| page.rows.iter().map(|row| row.key.as_str()).collect::<Vec<_>>();
    let works = Some(Doing::Works {
        since: Some(1_000),
        at: Work::Any,
    });

    // Folded while running and scrolled up -> stays folded when over.
    let (mut chat, mut folded_page) = (
        Chat::default(),
        Page {
            is_away: true,
            ..Page::default()
        },
    );
    load(&mut chat, vec![user.clone(), running_msg.clone()]);
    folded_page.lay(&chat, &[], works.clone(), None);
    assert_eq!(keys(&folded_page), ["u1", "s1/group", NOW]);
    assert_eq!(
        folded_page.running_groups.get("s4").map(String::as_str),
        Some("s1/group")
    );

    load(&mut chat, vec![user.clone(), done_msg.clone(), idle.clone()]);
    folded_page.lay(&chat, &[], None, None);
    assert_eq!(keys(&folded_page), ["u1", "turn-1/worked", "a1/5", "turn-1/end"]);
    assert!(!folded_page.open.contains("turn-1/worked"));

    // Opened while running and scrolled up -> stays open when over, including looks inside it.
    let (mut chat, mut opened_page) = (
        Chat::default(),
        Page {
            is_away: true,
            ..Page::default()
        },
    );
    load(&mut chat, vec![user.clone(), running_msg]);
    opened_page.open.insert("s1/group".into());
    opened_page.lay(&chat, &[], works, None);
    assert_eq!(keys(&opened_page), ["u1", "s1/group", "s1", "s2", "s3", "s4", NOW]);

    load(&mut chat, vec![user, done_msg, idle]);
    opened_page.lay(&chat, &[], None, None);
    assert_eq!(
        keys(&opened_page),
        [
            "u1",
            "turn-1/worked",
            "s1",
            "s2/group",
            "s2",
            "s3",
            "a1/3",
            "s4",
            "a1/5",
            "turn-1/end"
        ]
    );
    assert!(opened_page.open.contains("turn-1/worked"));
    assert!(opened_page.open.contains("s2/group"));
}

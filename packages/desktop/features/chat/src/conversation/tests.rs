use serde_json::{Value, json};
use vibest_state::chat::Which;
use vibest_state::composer::Letter;

use super::*;
use crate::turns::File;

fn keys(page: &Page) -> Vec<&str> {
    page.rows.iter().map(|row| row.key.as_str()).collect()
}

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
        extends: None,
    };
    let live = |words| [writing(1, true, "Hm"), writing(2, false, words)];
    let works = || {
        Some(Doing::Works {
            since: None,
            at: Work::Any,
        })
    };
    let (mut chat, mut page) = (Chat::default(), Page::default());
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
fn a_thought_at_the_end_shows_in_the_foot_line_below_a_message_on_its_way() {
    let thought =
        json!({ "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": "r", "size": 2 } } });
    let page_json = json!({
        "data": [
            { "id": "a", "role": "assistant", "metadata": { "harness": "claude", "time": 5, "executionId": 1 }, "parts": [thought] }
        ],
        "cursor": { "previous": null, "next": null }
    });
    let mut chat = Chat::default();
    chat.take(&Which::Newest, serde_json::from_value(page_json).unwrap());
    chat.send(
        Letter {
            text: "And?".into(),
            files: vec![],
        },
        9,
        true,
    );
    let mut page = Page::default();
    let works = Some(Doing::Works {
        since: Some(5),
        at: Work::Any,
    });
    page.lay(&chat, &[], works, None);
    assert_eq!(keys(&page), ["sent:1", NOW]);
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
        extends: None,
    }];
    let works = || {
        Some(Doing::Works {
            since: None,
            at: Work::Any,
        })
    };
    let (mut chat, mut page) = (Chat::default(), Page::default());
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
fn ending_a_running_turn_keeps_its_layout_when_scrolled_up_or_open_and_folds_at_the_foot() {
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
    let meta = json!({ "harness": "claude", "time": 1_000, "executionId": 1 });
    let user = json!({ "id": "u1", "role": "user", "metadata": meta, "parts": [{ "type": "text", "text": "Fix it" }] });
    let parts = [
        tool("s1", "command", "pnpm test"),
        tool("s2", "edit", "a.rs"),
        json!({ "type": "text", "text": "Found it." }),
        tool("s3", "read", "b.rs"),
        tool("s4", "command", "pnpm check"),
        json!({ "type": "text", "text": "Fixed." }),
    ];
    let assistant = json!({ "id": "a1", "role": "assistant", "metadata": meta, "parts": parts });
    let idle = json!({
        "id": "idle:1",
        "role": "system",
        "metadata": { "harness": "claude", "time": 21_000, "executionId": 1 },
        "parts": [{
            "type": "data-vibest-idle",
            "data": {
                "outcome": "completed",
                "allocatedAt": 1_000,
                "endedAt": 21_000,
                "files": [{ "path": "a.rs", "added": 2, "removed": 1 }],
                "commands": { "total": 2, "failed": 0 }
            }
        }]
    });
    let load = |chat: &mut Chat, mut messages: Vec<Value>| {
        messages.reverse();
        let page = json!({ "data": messages, "cursor": { "previous": null, "next": null } });
        chat.take(&Which::Newest, serde_json::from_value(page).unwrap());
    };
    let works = Some(Doing::Works {
        since: Some(1_000),
        at: Work::Any,
    });

    // (a) Scrolled up with nothing open: keeps running layout, paragraph stays, foot goes, ended line appears.
    let (mut chat, mut away_page) = (
        Chat::default(),
        Page {
            is_away: true,
            ..Page::default()
        },
    );
    load(&mut chat, vec![user.clone(), assistant.clone()]);
    away_page.lay(&chat, &[], works.clone(), None);
    assert_eq!(keys(&away_page), ["u1", "s1/group", "a1/2", "s3/group", "a1/5", NOW]);

    load(&mut chat, vec![user.clone(), assistant.clone(), idle.clone()]);
    away_page.lay(&chat, &[], None, None);
    assert_eq!(
        keys(&away_page),
        ["u1", "s1/group", "a1/2", "s3/group", "a1/5", "turn-1/end"]
    );
    assert!(matches!(
        &away_page.rows[5].line,
        Line::Ended { took: Some(took), result, .. } if took == "20s" && result.files == 1
    ));
    assert_eq!(away_page.step_groups["s4"], "s3/group");

    // Reopened fresh: lays out as finished.
    let mut reopened = Page::default();
    reopened.lay(&chat, &[], None, None);
    assert_eq!(keys(&reopened), ["u1", "turn-1/worked", "a1/5", "turn-1/end"]);

    // (b) At the foot with the second run open: keeps running layout, first run stays folded, second stays open.
    let (mut chat, mut open_page) = (Chat::default(), Page::default());
    load(&mut chat, vec![user.clone(), assistant.clone()]);
    open_page.open.insert("s3/group".into());
    open_page.lay(&chat, &[], works.clone(), None);
    assert_eq!(
        keys(&open_page),
        ["u1", "s1/group", "a1/2", "s3/group", "s3", "s4", "a1/5", NOW]
    );

    load(&mut chat, vec![user.clone(), assistant.clone(), idle.clone()]);
    open_page.lay(&chat, &[], None, None);
    assert_eq!(
        keys(&open_page),
        ["u1", "s1/group", "a1/2", "s3/group", "s3", "s4", "a1/5", "turn-1/end"]
    );

    // (c) At the foot with nothing open: takes the finished layout at once.
    let (mut chat, mut foot_page) = (Chat::default(), Page::default());
    load(&mut chat, vec![user.clone(), assistant.clone()]);
    foot_page.lay(&chat, &[], works, None);
    assert_eq!(keys(&foot_page), ["u1", "s1/group", "a1/2", "s3/group", "a1/5", NOW]);

    load(&mut chat, vec![user, assistant, idle]);
    foot_page.lay(&chat, &[], None, None);
    assert_eq!(keys(&foot_page), ["u1", "turn-1/worked", "a1/5", "turn-1/end"]);
    assert_eq!(foot_page.rows[1].line, Line::Worked("20s · 4 steps".into()));
}

#[test]
fn a_partial_page_keeps_growing_in_place_without_duplicating_or_losing_words() {
    let take = |chat: &mut Chat, text: &str| {
        let metadata = json!({ "harness": "opencode", "time": 5, "executionId": 1 });
        let page = json!({
            "data": [{ "id": "a", "role": "assistant", "metadata": metadata, "parts": [{ "type": "text", "text": text }] }],
            "cursor": { "previous": null, "next": null }
        });
        chat.take(&Which::Newest, serde_json::from_value(page).unwrap());
    };
    let works = || {
        Some(Doing::Works {
            since: None,
            at: Work::Any,
        })
    };
    let (mut chat, mut page) = (Chat::default(), Page::default());
    let first = [Writing {
        id: 2,
        is_thought: false,
        text: "The wait is".into(),
        extends: None,
    }];
    page.lay(&chat, &first, works(), None);
    assert_eq!(keys(&page), ["live-2", NOW]);
    let Line::Writes(_, epoch) = page.rows[0].line else {
        panic!("expected live writes row");
    };

    take(&mut chat, "The wait");
    let extended = [Writing {
        id: 2,
        is_thought: false,
        text: "The wait is in".into(),
        extends: Some("a/0".into()),
    }];
    page.lay(&chat, &extended, works(), None);
    assert_eq!(keys(&page), ["live-2", NOW]);
    assert_eq!(page.rows[0].line, Line::Writes("The wait is in".into(), epoch));

    let version = page.version;
    let more = [Writing {
        id: 2,
        is_thought: false,
        text: "The wait is in seconds.".into(),
        extends: Some("a/0".into()),
    }];
    assert!(page.lay(&chat, &more, works(), None));
    assert_eq!(page.version, version, "growing in place keeps virtual row keys");
    assert_eq!(page.rows[0].line, Line::Writes("The wait is in seconds.".into(), epoch));

    take(&mut chat, "The wait is in seconds.");
    page.lay(&chat, &[], works(), None);
    assert_eq!(keys(&page), ["live-2", NOW]);
    assert!(matches!(
        &page.rows[0].line,
        Line::Item(Item::Text { text, .. }) if text == "The wait is in seconds."
    ));
}

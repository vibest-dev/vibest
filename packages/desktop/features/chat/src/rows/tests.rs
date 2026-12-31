use serde_json::{Value, json};
use vibest_api::types::VibestUiMessage;

use super::*;
use crate::turns::{Message, turns};

/// The example of the design, as the scripts play it.
fn example() -> Vec<Turn> {
    let fixture: Value = serde_json::from_str(include_str!("../../../../crates/state/fixtures/chat.json")).unwrap();
    let page = &fixture["answers"]["GET /api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd/message"];
    let mut messages: Vec<Value> = serde_json::from_value(page["data"].clone()).unwrap();
    messages.reverse();
    read(&messages)
}

fn of(messages: &[Value], works: bool) -> Vec<Turn> {
    let messages: Vec<VibestUiMessage> = serde_json::from_value(json!(messages)).unwrap();
    turns(&messages, works)
}

fn read(messages: &[Value]) -> Vec<Turn> {
    of(messages, false)
}

/// How the turn 1 ended.
fn end(ended_at: i64, outcome: &str) -> Value {
    end_turn(1, 0, ended_at, outcome)
}

fn end_turn(execution_id: i64, allocated_at: i64, ended_at: i64, outcome: &str) -> Value {
    let data = json!({ "outcome": outcome, "allocatedAt": allocated_at, "endedAt": ended_at, "files": [],
        "commands": { "total": 0, "failed": 0 } });
    json!({ "id": format!("idle:{execution_id}"), "role": "system",
        "metadata": { "harness": "claude", "time": ended_at, "executionId": execution_id },
        "parts": [{ "type": "data-vibest-idle", "data": data }] })
}

fn tool(id: &str, kind: &str, title: &str, state: &str) -> Value {
    let mut tool = json!({ "type": "dynamic-tool", "toolName": "tool", "toolCallId": id, "state": state, "input": null,
        "callProviderMetadata": { "vibest": { "ref": id, "size": 1, "title": title, "kind": kind } } });
    match state {
        "output-available" => tool["output"] = Value::Null,
        "output-error" => tool["errorText"] = json!("failed"),
        _ => {}
    }
    tool
}

/// A turn with a message, these parts and an answer.
fn turn(parts: &[Value], ended_at: Option<i64>) -> Turn {
    let mut parts = parts.to_vec();
    parts.push(json!({ "type": "text", "text": "Done." }));
    let metadata = json!({ "harness": "claude", "time": 0, "executionId": 1 });
    let mut messages = vec![
        json!({ "id": "m", "role": "user", "metadata": metadata, "parts": [{ "type": "text", "text": "Go" }] }),
        json!({ "id": "a", "role": "assistant", "metadata": metadata, "parts": parts }),
    ];
    messages.extend(ended_at.map(|at| end(at, "completed")));
    read(&messages).remove(0)
}

fn keys(rows: &[Row]) -> Vec<&str> {
    rows.iter().map(|row| row.key.as_str()).collect()
}

#[test]
fn a_file_whose_lines_are_not_known_leaves_the_turn_without_a_sum() {
    let metadata = json!({ "harness": "pi", "time": 0, "executionId": 1 });
    let message = json!({ "id": "a", "role": "assistant", "metadata": metadata,
        "parts": [{ "type": "text", "text": "Done." }] });
    let mut end = end(10, "completed");
    end["parts"][0]["data"]["files"] = json!([{ "path": "a", "added": 4, "removed": 1 }, { "path": "b" }]);
    let result = read(&[message, end]).remove(0).result;
    assert_eq!((result.files, result.added, result.removed), (2, 0, 0));
}

#[test]
fn a_turn_with_only_its_end_says_why_it_failed_and_nothing_when_it_went_well() {
    let says = |id: &str, turn: i64| {
        let metadata = json!({ "harness": "pi", "time": 0, "executionId": turn });
        json!({ "id": id, "role": "assistant", "metadata": metadata, "parts": [{ "type": "text", "text": "Done." }] })
    };
    let rows = |end: Value| -> Vec<Row> {
        let turns = read(&[says("a", 0), end, says("b", 2)]);
        turns.iter().flat_map(|turn| turn_rows(turn, None, |_| false)).collect()
    };
    let mut failed = end(1000, "failed");
    failed["parts"][0]["data"]["error"] = json!({ "message": "Nothing to compact" });
    let failed = rows(failed);
    assert_eq!(
        keys(&failed),
        ["a/0", "turn-0/end", "turn-1/failed", "turn-1/end", "b/0"]
    );
    assert_eq!(failed[2].line, Line::Failed(1, "Nothing to compact".into()));
    assert_eq!(keys(&rows(end(1000, "completed"))), ["a/0", "turn-0/end", "b/0"]);
}

#[test]
fn the_example_has_a_turn_that_is_over_and_one_that_goes_on() {
    let turns = example();
    let [over, on] = turns.as_slice() else {
        panic!("{turns:?}")
    };
    assert_eq!(
        keys(&turn_rows(over, None, |_| false)),
        ["message-7", "turn-4/worked", "c41:612/4", "turn-4/end"]
    );
    let rows = turn_rows(over, None, |_| true);
    assert_eq!(rows[1].line, Line::Worked("20s · 2 steps".into()));
    let steps = rows.iter().filter_map(|row| match &row.line {
        Line::Item(Item::Step(step)) => Some((step.part.as_str(), step.state, step.exit_code, step.lines)),
        _ => None,
    });
    assert_eq!(
        steps.collect::<Vec<_>>(),
        [
            ("c41:1040", StepState::Failed, Some(1), (0, 0)),
            ("c41:2210", StepState::Done, None, (1, 1))
        ]
    );
    assert_eq!(over.result.failed, 1);
    let running = turn_rows(on, None, |_| false);
    assert_eq!(keys(&running), ["message-8", "toolu_03/group"]);
    assert_eq!(
        running[1].line,
        Line::Group {
            title: "1 step".into(),
            is_looks: false,
        }
    );
    let Item::Message(Message { from, text, .. }) = &on.items[0] else {
        panic!("{:?}", on.items[0])
    };
    assert!(matches!(from, Sender::Session { title, .. } if title == "Check the retry"));
    assert!(text.starts_with("Please also"), "without the wrapper");
}

#[test]
fn a_message_on_its_way_does_not_fold_the_turn_that_goes_on_above_it() {
    let metadata = json!({ "harness": "agy", "time": 5, "executionId": 1 });
    let step = tool("s1", "command", "node wait.mjs", "input-available");
    let works = json!({ "id": "a", "role": "assistant", "metadata": metadata, "parts": [step] });
    let sent = json!({ "id": "sent:1", "role": "user", "metadata": { "harness": "", "time": 9 },
        "parts": [{ "type": "text", "text": "Go on" }] });
    let shown = |messages: &[Value]| -> Vec<Row> {
        let turns = of(messages, true);
        turns.iter().flat_map(|turn| turn_rows(turn, None, |_| false)).collect()
    };
    let running = shown(&[works.clone(), sent.clone()]);
    assert_eq!(keys(&running), ["s1/group", "sent:1"]);
    assert_eq!(
        running[0].line,
        Line::Group {
            title: "1 step".into(),
            is_looks: false,
        }
    );
    let over = shown(&[works, end(20_000, "interrupted"), sent]);
    assert_eq!(keys(&over), ["turn-1/worked", "sent:1"]);
    assert_eq!(over[0].line, Line::Worked("Stopped after 20s · 1 step".into()));
}

#[test]
fn steps_that_only_look_are_one_line_in_an_opened_ended_turn_and_a_failed_one_is_not_among_them() {
    let done = "output-available";
    let parts = [
        tool("s1", "read", "a.rs", done),
        tool("s2", "search", "Pane", done),
        tool("s3", "read", "b.rs", "output-error"),
        tool("s4", "read", "c.rs", done),
        tool("s5", "edit", "c.rs", done),
    ];
    let turn = turn(&parts, Some(20_000));
    let rows = turn_rows(&turn, None, |key| key == "turn-1/worked");
    assert_eq!(
        keys(&rows),
        ["m", "turn-1/worked", "s1/group", "s3", "s4", "s5", "a/5", "turn-1/end"]
    );
    let group = Line::Group {
        title: "Read 1 file, searched 1 time".into(),
        is_looks: true,
    };
    assert_eq!(rows[2].line, group);
    let rows = turn_rows(&turn, None, |key| key == "turn-1/worked" || key == "s1/group");
    assert_eq!(keys(&rows)[2..5], ["s1/group", "s1", "s2"]);
    assert!(rows[4].is_inside && !rows[5].is_inside);
}

#[test]
fn the_pictures_of_what_is_folded_stand_under_its_line() {
    let done = "output-available";
    let picture = |name: &str| {
        json!({ "type": "file", "mediaType": "image/png", "filename": name, "url": "",
            "providerMetadata": { "vibest": { "ref": name, "size": 1 } } })
    };
    let parts = [
        tool("s1", "read", "a.png", done),
        picture("a"),
        tool("s2", "read", "b.png", done),
        picture("b"),
        tool("s3", "other", "browser: take screenshot", done),
        picture("c"),
        tool("s4", "command", "pnpm shot", done),
        picture("d"),
    ];
    let turn = turn(&parts, Some(20_000));
    let small = |open: &[&str]| {
        let rows = turn_rows(&turn, None, |key| open.contains(&key));
        let rows = rows.iter().filter_map(|row| match &row.line {
            Line::Pictures { files, .. } => {
                let files: String = files.iter().map(|file| file.part.as_str()).collect();
                Some(format!("{} {files}", row.key))
            }
            _ => None,
        });
        rows.collect::<Vec<_>>()
    };
    assert_eq!(
        small(&[]),
        ["turn-1/worked/pictures abc"],
        "the last stands with the answer"
    );
    assert_eq!(small(&["turn-1/worked"]), ["s1/group/pictures ab"]);
    assert!(small(&["turn-1/worked", "s1/group"]).is_empty());
}

#[test]
fn hides_only_a_read_of_the_exact_photo_just_sent_in_folded_strips() {
    let done = "output-available";
    let picture = |part: &str| {
        json!({ "type": "file", "mediaType": "image/png", "filename": "photo.png", "url": "",
            "providerMetadata": { "vibest": { "ref": part, "size": 9 } } })
    };
    let sent_path = "/home/user/.vibest/projects/prj_1/sessions/ses_1/files/7/photo.png";
    let windows_path = r"C:\Users\me\.vibest\projects\prj_1\sessions\ses_1\files\7\photo.png";
    let other_session_path = "/home/user/.vibest/projects/prj_1/sessions/ses_2/files/7/photo.png";
    let turns = read(&[
        json!({
            "id": "m1",
            "role": "user",
            "metadata": {
                "harness": "claude",
                "time": 1_000,
                "executionId": 1,
                "delivered": [{ "messageId": 7, "text": "Check this", "files": [picture("file:7/photo.png")] }]
            },
            "parts": [{ "type": "text", "text": "<wrapped>" }]
        }),
        json!({
            "id": "a1",
            "role": "assistant",
            "metadata": { "harness": "claude", "time": 2_000, "executionId": 1 },
            "parts": [
                tool("s1", "read", sent_path, done),
                picture("r1"),
                tool("s1w", "read", windows_path, done),
                picture("r1w"),
                tool("s2", "read", "assets/photo.png", done),
                picture("r2"),
                tool("s3", "read", other_session_path, done),
                picture("r3"),
                { "type": "text", "text": "Checked." }
            ]
        }),
        end_turn(1, 0, 20_000, "completed"),
        json!({
            "id": "m2",
            "role": "user",
            "metadata": { "harness": "claude", "time": 21_000, "executionId": 2 },
            "parts": [{ "type": "text", "text": "Check it again" }]
        }),
        json!({
            "id": "a2",
            "role": "assistant",
            "metadata": { "harness": "claude", "time": 22_000, "executionId": 2 },
            "parts": [
                tool("s4", "read", sent_path, done),
                picture("r4"),
                { "type": "text", "text": "Still good." }
            ]
        }),
        end_turn(2, 20_000, 30_000, "completed"),
    ]);
    let [first, second] = turns.as_slice() else {
        panic!("{turns:?}")
    };
    let small = |turn: &Turn, open: &[&str]| {
        turn_rows(turn, Some("ses_1"), |key| open.contains(&key))
            .into_iter()
            .filter_map(|row| match row.line {
                Line::Pictures { files, groups, .. } => {
                    let files: String = files.iter().map(|file| file.part.as_str()).collect();
                    Some((row.key, files, groups))
                }
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    let folded = small(first, &[]);
    assert_eq!(folded.len(), 1);
    assert_eq!(
        (folded[0].0.as_str(), folded[0].1.as_str()),
        ("turn-1/worked/pictures", "r2r3")
    );
    assert!(folded[0].2.contains(&"s1/group".to_string()), "keeps group key for +N");

    let group_folded = small(first, &["turn-1/worked"]);
    assert_eq!(group_folded.len(), 1);
    assert_eq!(
        (group_folded[0].0.as_str(), group_folded[0].1.as_str()),
        ("s1/group/pictures", "r2r3")
    );

    let opened = turn_rows(first, Some("ses_1"), |key| key == "turn-1/worked" || key == "s1/group");
    let first_step = opened.iter().find(|row| row.key == "s1").unwrap();
    let Line::Item(Item::Step(step)) = &first_step.line else {
        panic!("{first_step:?}")
    };
    assert_eq!(step.files.len(), 1);
    assert_eq!(step.files[0].part, "r1");

    let later = small(second, &[]);
    assert_eq!(later.len(), 1);
    assert_eq!(
        (later[0].0.as_str(), later[0].1.as_str()),
        ("turn-2/worked/pictures", "r4")
    );

    let single = read(&[
        json!({
            "id": "m1",
            "role": "user",
            "metadata": {
                "harness": "claude",
                "time": 1_000,
                "executionId": 1,
                "delivered": [{ "messageId": 7, "text": "Check this", "files": [picture("file:7/photo.png")] }]
            },
            "parts": []
        }),
        json!({
            "id": "a1",
            "role": "assistant",
            "metadata": { "harness": "claude", "time": 2_000, "executionId": 1 },
            "parts": [
                tool("s1", "read", sent_path, done),
                picture("r1"),
                { "type": "text", "text": "Seen." }
            ]
        }),
        end_turn(1, 0, 5_000, "completed"),
    ]);
    assert!(small(&single[0], &[]).is_empty(), "no duplicate strip under 1 step");
}

#[test]
fn a_turn_that_asked_something_folds_into_what_was_chosen() {
    let asked = |output: Value| {
        let mut asked = tool("s2", "other", "AskUserQuestion", "output-available");
        asked["toolName"] = json!("AskUserQuestion");
        asked["input"] =
            json!({ "questions": [{ "question": "Where?", "options": [{ "label": "At the checkout" }] }] });
        asked["output"] = output;
        let parts = [tool("s1", "command", "ls", "output-available"), asked];
        turn(&parts, Some(20_000))
    };
    let folded = |turn: &Turn| turn_rows(turn, None, |_| false)[1].line.clone();
    let skipped = asked(json!({ "questions": [], "answers": {} }));
    assert_eq!(folded(&skipped), Line::Worked("20s · 2 steps".into()));
    let answers = json!({ "questions": [], "answers": { "Where?": "At the checkout" } });
    assert_eq!(folded(&asked(answers)), Line::Worked("20s · At the checkout".into()));
    let Item::Step(step) = &skipped.items[2] else {
        panic!("{:?}", skipped.items)
    };
    assert_eq!(step.title, "Question", "and not what vibestd calls it");
}

#[test]
fn a_notice_names_a_session_by_its_title() {
    let title = |rest: &str| notice_title(&format!("ses_2ab7c0315001Qm4RtY8uIoPaSd {rest}\nMore."));
    assert_eq!(
        title("(Pickup time) (pi) is reported blocked by its terminal runtime since 00:05"),
        "Pickup time is reported blocked by its terminal runtime since 00:05"
    );
    assert_eq!(
        title("(Fix (again)) failed to start pi: gone"),
        "Fix (again) failed to start pi: gone"
    );
    assert_eq!(
        notice_title("A message to ses_2ab7c0315001Qm4RtY8uIoPaSd (Pickup time) was not delivered: it ended"),
        "A message to Pickup time was not delivered: it ended"
    );
    assert_eq!(notice_title("CI finished (2 failed)"), "CI finished (2 failed)");
}

#[test]
fn all_that_is_said_after_the_last_step_is_the_answer() {
    let says = |text: &str| json!({ "type": "text", "text": text });
    let step = tool("s1", "command", "ls", "output-available");
    let turn = turn(&[says("I look."), step, says("I can see it.")], Some(20_000));
    let rows = turn_rows(&turn, None, |_| false);
    assert_eq!(keys(&rows), ["m", "turn-1/worked", "a/2", "a/3", "turn-1/end"]);
    let Line::Ended { answer, .. } = &rows[4].line else {
        panic!("{:?}", rows[4])
    };
    assert_eq!(answer, &Some(("a/3".into(), "I can see it.\n\nDone.".into())));
}

#[test]
fn a_turn_that_was_stopped_has_a_stopped_step_and_no_answer() {
    let message = |id: &str, role: &str, parts: Value| json!({ "id": id, "role": role, "metadata": { "harness": "grok", "executionId": 1 }, "parts": parts });
    let messages = [
        message(
            "a",
            "assistant",
            json!([
                tool("s1", "read", "gone.rs", "output-error"),
                { "type": "text", "text": "I'll wait for it." },
                tool("s2", "command", "sleep 120", "output-error"),
                { "type": "data-vibest-notice", "data": { "kind": "compacted", "text": "The conversation was compacted" } },
            ]),
        ),
        end(9, "interrupted"),
    ];
    let turns = read(&messages);
    let states = turns[0].items.iter().filter_map(|item| match item {
        Item::Step(step) => Some(step.state),
        _ => None,
    });
    assert_eq!(states.collect::<Vec<_>>(), [StepState::Failed, StepState::Stopped]);
    let rows = turn_rows(&turns[0], None, |_| false);
    assert_eq!(
        keys(&rows),
        ["turn-1/worked", "a/3"],
        "it said nothing after its last step"
    );
    assert_eq!(rows[0].line, Line::Worked("Stopped · 2 steps".into()));
}

#[test]
fn a_turn_without_closing_words_says_that_a_command_failed() {
    let metadata = json!({ "harness": "claude", "time": 0, "executionId": 1 });
    let message = json!({ "id": "a", "role": "assistant", "metadata": metadata,
        "parts": [tool("s1", "command", "pnpm test", "output-error")] });
    let mut end = end(20_000, "completed");
    end["parts"][0]["data"]["commands"] = json!({ "total": 1, "failed": 1 });
    let rows = turn_rows(&read(&[message, end])[0], None, |_| false);
    assert_eq!(keys(&rows), ["turn-1/worked", "turn-1/end"]);
    let Line::Ended { result, answer, .. } = &rows[1].line else {
        panic!("{:?}", rows[1])
    };
    assert_eq!((result.failed, answer), (1, &None));
}

#[test]
fn what_was_written_before_a_message_of_the_person_stays_above_it() {
    let message = |id: &str, role: &str, time: i64, parts: Value| json!({ "id": id, "role": role, "metadata": { "harness": "pi", "time": time, "executionId": 1 }, "parts": parts });
    let says = |text: &str| json!({ "type": "text", "text": text });
    let messages = [
        message("a", "user", 0, json!([says("Write a long answer")])),
        message("b", "assistant", 10, json!([says("Sixty lines.")])),
        message("c", "user", 58_000, json!([says("Then change a file")])),
        message(
            "d",
            "assistant",
            58_010,
            json!([tool("s", "edit", "notes.md", "output-available"), says("I wrote it.")]),
        ),
    ];
    let rows = |many: usize, ended_at: i64| {
        let mut messages = messages[..many].to_vec();
        messages.push(end(ended_at, "completed"));
        let turns = read(&messages);
        let rows = turns.iter().flat_map(|turn| turn_rows(turn, None, |_| false));
        rows.collect::<Vec<_>>()
    };
    let all = rows(4, 60_000);
    assert_eq!(
        keys(&all),
        ["a", "b/0", "turn-1/end", "c", "turn-1/c/worked", "d/1", "turn-1/c/end"]
    );
    assert_eq!(all[4].line, Line::Worked("2s · 1 step".into()));
    // The agent was done before it had the message.
    let rows = rows(3, 57_000);
    assert_eq!(keys(&rows), ["a", "b/0", "turn-1/end", "c"]);
    let Line::Ended { took, .. } = &rows[2].line else {
        panic!("{:?}", rows[2])
    };
    assert_eq!(took.as_deref(), Some("57s"));
}

#[test]
fn a_command_of_the_person_stands_under_their_message_and_files_with_what_they_came_with() {
    let file = |name: &str| {
        let of = json!({ "vibest": { "ref": name, "size": 1 } });
        json!({ "type": "file", "mediaType": "image/png", "filename": name, "url": "", "providerMetadata": of })
    };
    let message = |id: &str, role: &str, parts: Value| json!({ "id": id, "role": role, "metadata": { "harness": "claude", "time": 5 }, "parts": parts });
    let messages = [
        message(
            "a",
            "user",
            json!([{ "type": "text", "text": "!ls" }, tool("s1", "command", "ls", "output-available")]),
        ),
        message("b", "user", json!([file("shot.png")])),
        message(
            "c",
            "assistant",
            json!([
                tool("s2", "read", "before.png", "output-available"), file("before.png"),
                tool("s3", "other", "Take a picture", "output-available"), file("early.png"),
                tool("s4", "other", "Take a picture", "output-available"), file("late.png"), file("wide.png"),
                { "type": "text", "text": "Here." },
            ]),
        ),
    ];
    let turns = read(&messages);
    let [own, asked] = turns.as_slice() else {
        panic!("{turns:?}")
    };
    assert_eq!(keys(&turn_rows(own, None, |_| false)), ["a", "s1"]);
    let Item::Message(message) = &asked.items[0] else {
        panic!("{:?}", asked.items[0])
    };
    assert_eq!(
        (message.text.as_str(), message.files[0].name.as_str()),
        ("", "shot.png")
    );
    assert_eq!(
        keys(&turn_rows(asked, None, |_| false)),
        ["b", "b/worked", "b/worked/pictures", "c/5", "c/7", "b/end"]
    );
    let (Item::Step(look), Item::Files { files, .. }) = (&asked.items[1], &asked.items[5]) else {
        panic!("{:?}", asked.items)
    };
    assert_eq!(
        (look.files.len(), files.len()),
        (1, 2),
        "what it looked at is in the step"
    );
}

#[test]
fn a_message_vibest_did_not_give_starts_a_turn_of_its_own() {
    let message = |id: &str, role: &str, text: &str| json!({ "id": id, "role": role, "metadata": { "harness": "claude", "time": 5 }, "parts": [{ "type": "text", "text": text }] });
    let messages = [
        message("a", "user", "One"),
        message("b", "assistant", "1"),
        message("c", "user", "Two"),
    ];
    let turns = read(&messages);
    let items: Vec<_> = turns.iter().map(|turn| turn.items.len()).collect();
    assert_eq!(items, [2, 1]);
    assert_eq!(turns[0].ended_at, Some(5));
}

#[test]
fn a_message_alone_has_no_end_and_a_turn_vibest_does_not_know_goes_on_while_the_agent_works() {
    let message = |id: &str, role: &str, part: Value| json!({ "id": id, "role": role, "metadata": { "harness": "claude", "time": 5 }, "parts": [part] });
    let messages = [
        message("a", "user", json!({ "type": "text", "text": "One" })),
        message("b", "assistant", tool("s", "command", "ls", "input-available")),
    ];
    assert_eq!(keys(&turn_rows(&read(&messages[..1])[0], None, |_| false)), ["a"]);
    let rows = |works| turn_rows(&of(&messages, works)[0], None, |_| false);
    assert_eq!(keys(&rows(false)), ["a", "a/worked"]);
    assert_eq!(keys(&rows(true)), ["a", "s/group"]);
}

#[test]
fn an_interrupted_turn_ending_in_an_open_question_shows_as_a_plain_question() {
    let mut ask = tool("call_14", "other", "Question", "output-error");
    ask["toolName"] = json!("AskQuestion");
    ask["input"] = json!({
        "questions": [{
            "id": "day",
            "prompt": "Where should the delivery day show?",
            "options": [{ "id": "o1", "label": "In the cart" }, { "id": "o2", "label": "At the checkout" }]
        }]
    });
    let q_meta = json!({ "harness": "grok", "time": 1_000, "executionId": 1 });
    let lone = read(&[
        json!({ "id": "u1", "role": "user", "metadata": q_meta, "parts": [{ "type": "text", "text": "Ask me" }] }),
        json!({ "id": "a1", "role": "assistant", "metadata": q_meta, "parts": [ask.clone()] }),
        end(3_000, "interrupted"),
    ]);
    assert_eq!(lone[0].outcome, Outcome::Asked);
    let lone_rows = turn_rows(&lone[0], None, |_| false);
    assert_eq!(keys(&lone_rows), ["u1", "call_14"]);
    assert!(matches!(&lone_rows[1].line, Line::Item(Item::Step(step)) if step.state == StepState::Asked));

    let with_earlier = read(&[
        json!({ "id": "u1", "role": "user", "metadata": q_meta, "parts": [{ "type": "text", "text": "Ask me" }] }),
        json!({
            "id": "a1",
            "role": "assistant",
            "metadata": q_meta,
            "parts": [tool("call_13", "read", "cart.ts", "output-available"), ask]
        }),
        end(3_000, "interrupted"),
    ]);
    assert_eq!(with_earlier[0].outcome, Outcome::Asked);
    let earlier_rows = turn_rows(&with_earlier[0], None, |_| false);
    assert_eq!(keys(&earlier_rows), ["u1", "turn-1/worked", "call_14"]);
    assert_eq!(earlier_rows[1].line, Line::Worked("3s · 1 step".into()));
    assert!(matches!(&earlier_rows[2].line, Line::Item(Item::Step(step)) if step.state == StepState::Asked));
}

#[test]
fn writes_epoch_stays_fixed_on_append_and_bumps_on_rewrite() {
    let first = writes_epoch(&[], "live-1", "Hello");
    let row = Row {
        key: "live-1".into(),
        is_inside: false,
        line: Line::Writes("Hello".into(), first),
    };
    assert_eq!(writes_epoch(std::slice::from_ref(&row), "live-1", "Hello world"), first);
    let rewritten = writes_epoch(std::slice::from_ref(&row), "live-1", "Different");
    assert_ne!(rewritten, first);
}

fn thought(id: &str) -> Value {
    json!({ "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": id, "size": 1 } } })
}

fn running_turn(parts: &[Value]) -> Turn {
    let metadata = json!({ "harness": "claude", "time": 0, "executionId": 1 });
    let messages = [
        json!({ "id": "m", "role": "user", "metadata": metadata, "parts": [{ "type": "text", "text": "Go" }] }),
        json!({ "id": "a", "role": "assistant", "metadata": metadata, "parts": parts }),
    ];
    read(&messages).remove(0)
}

#[test]
fn running_steps_fold_from_the_first_step_and_name_failures() {
    let done = "output-available";
    let one = running_turn(&[tool("s1", "command", "git status", "input-available")]);
    let rows = turn_rows(&one, None, |_| false);
    assert_eq!(keys(&rows), ["m", "s1/group"]);
    assert_eq!(
        rows[1].line,
        Line::Group {
            title: "1 step".into(),
            is_looks: false,
        }
    );

    let six = running_turn(&[
        thought("r0"),
        tool("s1", "read", "a.rs", done),
        tool("s2", "search", "UIMessage", done),
        thought("r1"),
        tool("s3", "command", "pnpm test", "output-error"),
        tool("s4", "edit", "a.rs", done),
        tool("s5", "other", "Poll", done),
        tool("s6", "command", "git grep -n UIMessage", "input-available"),
    ]);
    let rows = turn_rows(&six, None, |_| false);
    assert_eq!(keys(&rows), ["m", "s1/group"]);
    assert_eq!(
        rows[1].line,
        Line::Group {
            title: "6 steps, 1 failed".into(),
            is_looks: false,
        }
    );
    assert_eq!(group_of(&[six], "s4").as_deref(), Some("s1/group"));
}

#[test]
fn an_opened_running_group_stays_open_as_more_steps_arrive() {
    let done = "output-available";
    let two = running_turn(&[
        tool("s1", "read", "a.rs", done),
        thought("r1"),
        tool("s2", "edit", "a.rs", done),
    ]);
    let opened = turn_rows(&two, None, |key| key == "s1/group");
    assert_eq!(keys(&opened), ["m", "s1/group", "s1", "s2"]);
    assert!(opened[2].is_inside && opened[3].is_inside);

    let three = running_turn(&[
        tool("s1", "read", "a.rs", done),
        thought("r1"),
        tool("s2", "edit", "a.rs", done),
        tool("s3", "command", "pnpm test", "input-available"),
    ]);
    let still_open = turn_rows(&three, None, |key| key == "s1/group");
    assert_eq!(keys(&still_open), ["m", "s1/group", "s1", "s2", "s3"]);
    assert_eq!(
        still_open[1].line,
        Line::Group {
            title: "3 steps".into(),
            is_looks: false,
        }
    );
    assert!(still_open[4].is_inside);
}

#[test]
fn agent_words_stay_between_folded_running_groups_until_the_turn_ends() {
    let done = "output-available";
    let parts = [
        tool("s1", "read", "a.rs", done),
        tool("s2", "command", "pnpm test", done),
        json!({ "type": "text", "text": "Found it." }),
        tool("s3", "edit", "a.rs", done),
        tool("s4", "command", "pnpm test", "input-available"),
    ];
    let running = running_turn(&parts);
    let rows = turn_rows(&running, None, |_| false);
    assert_eq!(keys(&rows), ["m", "s1/group", "a/2", "s3/group"]);
    assert_eq!(
        rows[1].line,
        Line::Group {
            title: "2 steps".into(),
            is_looks: false,
        }
    );
    assert_eq!(
        rows[3].line,
        Line::Group {
            title: "2 steps".into(),
            is_looks: false,
        }
    );

    let ended = turn(&parts, Some(20_000));
    let rows = turn_rows(&ended, None, |_| false);
    assert_eq!(keys(&rows), ["m", "turn-1/worked", "a/5", "turn-1/end"]);
    assert_eq!(rows[1].line, Line::Worked("20s · 4 steps".into()));
}

#[test]
fn open_questions_waiting_plans_own_commands_notices_and_pictures_stay_outside_running_groups() {
    let done = "output-available";
    let mut question = tool("q1", "other", "AskUserQuestion", "input-available");
    question["toolName"] = json!("AskUserQuestion");
    question["input"] = json!({ "questions": [{ "question": "Where?", "options": [{ "label": "Here" }] }] });
    let mut plan = tool("p1", "other", "ExitPlanMode", "input-available");
    plan["toolName"] = json!("ExitPlanMode");
    let picture = json!({
        "type": "file",
        "mediaType": "image/png",
        "filename": "shot.png",
        "url": "",
        "providerMetadata": { "vibest": { "ref": "img1", "size": 1 } }
    });
    let notice = json!({
        "type": "data-vibest-notice",
        "data": { "kind": "compacted", "text": "The conversation was compacted" }
    });
    let metadata = json!({ "harness": "claude", "time": 0, "executionId": 1 });
    let messages = [
        json!({
            "id": "m",
            "role": "user",
            "metadata": metadata,
            "parts": [{ "type": "text", "text": "!ls" }, tool("own1", "command", "ls", done)]
        }),
        json!({
            "id": "a",
            "role": "assistant",
            "metadata": metadata,
            "parts": [
                tool("s1", "read", "shot.png", done),
                picture,
                question,
                plan,
                tool("s2", "edit", "a.rs", done),
                notice,
            ]
        }),
    ];
    let turn = read(&messages).remove(0);
    let rows = turn_rows(&turn, None, |_| false);
    assert_eq!(
        keys(&rows),
        [
            "m",
            "own1",
            "s1/group",
            "s1/group/pictures",
            "q1",
            "p1",
            "s2/group",
            "a/5"
        ]
    );
    assert!(!rows[1].is_inside && !rows[4].is_inside && !rows[5].is_inside);

    // Once answered or approved, questions and plans fold with surrounding steps.
    let mut answered = tool("q1", "other", "AskUserQuestion", done);
    answered["toolName"] = json!("AskUserQuestion");
    answered["input"] = json!({ "questions": [{ "question": "Where?", "options": [{ "label": "Here" }] }] });
    answered["output"] = json!({ "questions": [], "answers": { "Where?": "Here" } });
    let mut approved = tool("p1", "other", "ExitPlanMode", done);
    approved["toolName"] = json!("ExitPlanMode");
    let settled = running_turn(&[tool("s1", "read", "a.rs", done), answered, approved]);
    let rows = turn_rows(&settled, None, |_| false);
    assert_eq!(keys(&rows), ["m", "s1/group"]);
    assert_eq!(
        rows[1].line,
        Line::Group {
            title: "3 steps".into(),
            is_looks: false,
        }
    );
}

#[test]
fn reasoning_has_no_row_while_a_turn_runs_and_shows_when_an_ended_turn_is_opened() {
    let done = "output-available";
    let only_thinking = running_turn(&[thought("r0")]);
    assert_eq!(keys(&turn_rows(&only_thinking, None, |_| false)), ["m"]);
    assert_eq!(running_work(&only_thinking), Work::Thinking);

    let after_step = running_turn(&[tool("s1", "read", "a.rs", done), thought("r1")]);
    assert_eq!(keys(&turn_rows(&after_step, None, |_| false)), ["m", "s1/group"]);
    assert_eq!(
        keys(&turn_rows(&after_step, None, |key| key == "s1/group")),
        ["m", "s1/group", "s1"]
    );
    assert_eq!(running_work(&after_step), Work::Thinking);

    let ended = turn(
        &[thought("r0"), tool("s1", "read", "a.rs", done), thought("r1")],
        Some(20_000),
    );
    let opened = turn_rows(&ended, None, |key| key == "turn-1/worked");
    assert_eq!(
        keys(&opened),
        ["m", "turn-1/worked", "a/0", "s1", "a/2", "a/3", "turn-1/end"]
    );
    assert!(matches!(opened[2].line, Line::Item(Item::Reasoning { .. })));
    assert!(matches!(opened[4].line, Line::Item(Item::Reasoning { .. })));
    assert_eq!(running_work(&ended), Work::Any);
}

#[test]
fn running_work_reports_the_active_step_title_thinking_or_plain_work() {
    let done = "output-available";
    let step = running_turn(&[
        tool("s1", "read", "a.rs", done),
        tool("s2", "command", "git grep -n UIMessage\nmore", "input-available"),
    ]);
    assert_eq!(running_work(&step), Work::Step("git grep -n UIMessage".into()));

    let unnamed = running_turn(&[tool("s1", "other", "  ", "input-available")]);
    assert_eq!(running_work(&unnamed), Work::Any);

    let after_text = running_turn(&[thought("r0"), json!({ "type": "text", "text": "Checking now." })]);
    assert_eq!(running_work(&after_text), Work::Any);

    let mut open_q = tool("q1", "other", "AskUserQuestion", "input-available");
    open_q["toolName"] = json!("AskUserQuestion");
    open_q["input"] = json!({ "questions": [{ "question": "Where?", "options": [{ "label": "Here" }] }] });
    let waiting = running_turn(&[open_q]);
    assert_eq!(running_work(&waiting), Work::Any);
}

use serde_json::{Value, json};

use super::tests::{keys, read, tool, turn};
use super::*;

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
    let mut recorded = vec![];
    let rows = turn_rows_with(
        &six,
        None,
        true,
        |_| false,
        |step, group| {
            recorded.push((step.to_owned(), group.to_owned()));
        },
    );
    assert_eq!(keys(&rows), ["m", "s1/group"]);
    assert_eq!(
        rows[1].line,
        Line::Group {
            title: "6 steps, 1 failed".into(),
            is_looks: false,
        }
    );
    assert!(recorded.contains(&("s4".into(), "s1/group".into())));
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

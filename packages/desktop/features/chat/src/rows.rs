//! From the first client's chat, apps/vibest-desktop/crates/state/src/chat.rs at 3b9d93d4b (desktop/chat-live); changed:
//! what the agent does now is a line of its own after the last turn.
//!
//! The lines of the page: what of a turn folds into one, and what a turn came to.

use std::sync::atomic::{AtomicU64, Ordering};

use vibest_api::types::SessionStepKind as Kind;
use vibest_state::chat::{Doing, duration};

use crate::cards::Card;
use crate::turns::{File, Item, Outcome, Step, StepState, Turn, TurnResult};

/// The key of the line that says what the agent does now.
pub const NOW: &str = "now";

/// One line of the page.
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    /// Stays the same while the line changes.
    pub key: String,
    /// Belongs to the group above it.
    pub is_inside: bool,
    pub line: Line,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Line {
    Item(Item),
    /// What the agent is writing, paired with a monotonic epoch that stays fixed across append-only updates.
    Writes(String, u64),
    /// That the agent thinks, before the conversation has it.
    Thinks,
    /// Steps that only look at something, in one line.
    Group {
        title: String,
        is_running: bool,
    },
    /// How the turn went, above its answer.
    Worked(String),
    /// The pictures of what is folded into the line above, by its key, and the keys of the groups they may be in.
    Pictures {
        fold: String,
        groups: Vec<String>,
        files: Vec<File>,
    },
    /// Why the turn failed.
    Failed(i64, String),
    Ended {
        /// How long it took, where no other line says it.
        took: Option<String>,
        result: TurnResult,
        /// The agent's answer, to copy, after the id of its last item.
        answer: Option<(String, String)>,
    },
    /// What the agent does now.
    Now(Doing),
}

/// The key of the line a turn that is over folds into.
pub fn worked_key(turn: &str) -> String {
    format!("{turn}/worked")
}

/// Keeps a live writing's stream epoch across append-only updates and allocates a fresh one on any rewrite or new row.
pub fn writes_epoch(was: &[Row], key: &str, next: &str) -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    was.iter()
        .find_map(|row| match &row.line {
            Line::Writes(text, epoch) if row.key == key && next.starts_with(text.as_str()) => Some(*epoch),
            _ => None,
        })
        .unwrap_or_else(|| NEXT.fetch_add(1, Ordering::Relaxed))
}

/// The lines of a turn. One that is over shows its answer, and what came before in one line; `open` says which folded
/// lines the person opened.
pub fn turn_rows(turn: &Turn, open: impl Fn(&str) -> bool) -> Vec<Row> {
    let row = |key: String, line: Line| Row {
        key,
        is_inside: false,
        line,
    };
    let items = &turn.items;
    let after_steps = items
        .iter()
        .rposition(|item| matches!(item, Item::Step(step) if !step.is_own))
        .map_or(0, |step| step + 1);
    let last_words = items.iter().rposition(|item| matches!(item, Item::Text { .. }));
    // The answer is all it said after its last step, or its last words when a turn that came to its end has none there.
    let answer_from = match last_words {
        Some(at) if at < after_steps && turn.outcome == Outcome::Done => at,
        _ => after_steps,
    };
    let files = items.iter().rposition(|item| matches!(item, Item::Files { .. }));
    let steps = items.iter().filter_map(|item| match item {
        Item::Step(step) if !step.is_own => Some(step),
        _ => None,
    });
    let cards = steps.clone().filter_map(|step| step.card.as_ref());
    let answers: Vec<String> = cards.filter_map(Card::answer).collect();
    let steps = steps.count();
    let open_question = (turn.outcome == Outcome::Asked && after_steps > 0).then(|| after_steps - 1);
    let folds = |at: usize| match &items[at] {
        Item::Step(step) => !step.is_own && Some(at) != open_question,
        Item::Reasoning { .. } => true,
        Item::Text { .. } => at < answer_from,
        // The last picture belongs to the answer: it was made for it, or shows how things are now.
        Item::Files { .. } => Some(at) != files,
        Item::Message(_) | Item::Note { .. } => false,
    };
    let took = turn.ended_at.map(|ended_at| ended_at - turn.started_at);
    // Not every harness says when it did something, and "0s" says nothing.
    let took_words = took.filter(|took| *took >= 1000).map(duration);
    // Said once: in the line the turn folds into, or at its end when it has no steps.
    // The time alone is not called work, as the agent may have waited for the person.
    let word = match turn.outcome {
        Outcome::Done | Outcome::Continued | Outcome::Asked => None,
        Outcome::Failed => Some("Failed"),
        Outcome::Stopped => Some("Stopped"),
    };
    let went = match (word, took_words) {
        (Some(word), Some(took)) => Some(format!("{word} after {took}")),
        (Some(word), None) => Some(word.into()),
        (None, took) => took,
    };
    let folded_steps = steps - usize::from(open_question.is_some());
    let mut worked = took.filter(|_| folded_steps > 0).map(|_| {
        // What the person decided says more than how many steps there were.
        let what = match answers.is_empty() {
            true => count(folded_steps, "step", "steps"),
            false => answers.join(", "),
        };
        let title = match &went {
            Some(went) => format!("{went} · {what}"),
            None => what,
        };
        row(worked_key(&turn.id), Line::Worked(title))
    });
    let is_folded = worked.as_ref().is_some_and(|row| !open(&row.key));
    let mut rows = vec![];
    let mut at = 0;
    while at < items.len() {
        if folds(at) {
            if let Some(worked) = worked.take() {
                let within = (at..items.len()).filter(|at| folds(*at)).map(|at| &items[at]);
                let pictures = is_folded.then(|| pictures(&worked.key, within)).flatten();
                rows.extend([worked].into_iter().chain(pictures));
            }
            if is_folded {
                at += 1;
                continue;
            }
        }
        let looks = looks(&items[at..]);
        let together = &items[at..at + looks.max(1)];
        at += together.len();
        let mut is_shown = true;
        if looks > 0 {
            let key = group_key(&together[0]);
            is_shown = open(&key);
            let is_running = together
                .iter()
                .any(|item| matches!(item, Item::Step(step) if step.state == StepState::Running));
            let title = group_title(together);
            let pictures = (!is_shown).then(|| pictures(&key, together)).flatten();
            rows.push(row(key, Line::Group { title, is_running }));
            rows.extend(pictures);
        }
        if is_shown {
            rows.extend(together.iter().map(|item| Row {
                key: item.id().into(),
                is_inside: looks > 0,
                line: Line::Item(item.clone()),
            }));
        }
    }
    // What came after the turn, as that the conversation was compacted, stands below its end.
    let notes = rows
        .iter()
        .rev()
        .take_while(|row| matches!(row.line, Line::Item(Item::Note { .. })))
        .count();
    let notes = rows.split_off(rows.len() - notes);
    rows.extend(
        turn.error
            .clone()
            .map(|(id, why)| row(format!("{}/failed", turn.id), Line::Failed(id, why))),
    );
    rows.extend(took.and_then(|_| {
        let said = items[answer_from..].iter().filter_map(|item| match item {
            Item::Text { id, text } => Some((id.clone(), text.clone())),
            _ => None,
        });
        let answer = said.reduce(|(_, said), (id, more)| (id, format!("{said}\n\n{more}")));
        let took = went.filter(|_| steps == 0 && (word.is_some() || answer.is_some()));
        let result = turn.result;
        let is_empty = took.is_none() && answer.is_none() && result.files == 0 && result.failed == 0;
        let line = Line::Ended { took, result, answer };
        (!is_empty).then(|| row(format!("{}/end", turn.id), line))
    }));
    rows.extend(notes);
    rows
}

/// The line with the pictures of what is folded into another, in their order; None when it has none.
fn pictures<'a>(fold: &str, items: impl IntoIterator<Item = &'a Item>) -> Option<Row> {
    let (mut files, mut groups) = (vec![], vec![]);
    for item in items {
        let brought = match item {
            Item::Step(step) => &step.files,
            Item::Files { files, .. } => files,
            _ => continue,
        };
        let pictures = brought.iter().filter(|file| file.is_picture).cloned();
        files.extend(pictures);
        groups.push(group_key(item));
    }
    (!files.is_empty()).then(|| Row {
        key: format!("{fold}/pictures"),
        is_inside: false,
        line: Line::Pictures {
            fold: fold.into(),
            groups,
            files,
        },
    })
}

/// The key of the group that begins with this item.
fn group_key(first: &Item) -> String {
    format!("{}/group", first.id())
}

/// The step when it only looks at something; several of them are one line. One that failed keeps its own.
fn look(item: &Item) -> Option<&Step> {
    match item {
        Item::Step(step) if step.looks() && matches!(step.state, StepState::Done | StepState::Running) => Some(step),
        _ => None,
    }
}

/// How many items from the first one on make a group: two or more looks, and the reasoning between them. 0 for none.
fn looks(items: &[Item]) -> usize {
    let (mut looks, mut end) = (0, 0);
    for (at, item) in items.iter().enumerate() {
        match item {
            item if look(item).is_some() => (looks, end) = (looks + 1, at + 1),
            Item::Reasoning { .. } if at > 0 => {}
            _ => break,
        }
    }
    if looks > 1 { end } else { 0 }
}

/// "Read 4 files, searched 2 times, opened 1 page".
fn group_title(items: &[Item]) -> String {
    let (mut files, mut searches, mut pages) = (vec![], 0, 0);
    for step in items.iter().filter_map(look) {
        match step.kind {
            Kind::Read if !files.contains(&&step.title) => files.push(&step.title),
            Kind::Search => searches += 1,
            Kind::Web => pages += 1,
            _ => {}
        }
    }
    let parts = [
        ("read", files.len(), "file", "files"),
        ("searched", searches, "time", "times"),
        ("opened", pages, "page", "pages"),
    ];
    let parts = parts.into_iter().filter(|(_, many, ..)| *many > 0);
    let title: Vec<String> = parts
        .map(|(did, many, one, more)| format!("{did} {}", count(many, one, more)))
        .collect();
    let title = title.join(", ");
    title[..1].to_uppercase() + &title[1..]
}

/// The first line of a notice: a session goes by its title, without the id before it and the program after it.
pub fn notice_title(notice: &str) -> String {
    let first = notice.lines().next().unwrap_or_default();
    let named = first.find("ses_").and_then(|at| {
        let (_, rest) = first[at..].split_once(' ')?;
        let (title, rest) = in_brackets(rest)?;
        let rest = rest
            .strip_prefix(' ')
            .and_then(in_brackets)
            .map_or(rest, |(_, rest)| rest);
        Some(format!("{}{title}{rest}", &first[..at]))
    });
    named.unwrap_or_else(|| first.into())
}

/// What is in the brackets that the words begin with, and what follows them.
fn in_brackets(words: &str) -> Option<(&str, &str)> {
    let words = words.strip_prefix('(')?;
    let mut open = 1;
    let end = words.find(|letter: char| {
        open += match letter {
            '(' => 1,
            ')' => -1,
            _ => 0,
        };
        open == 0
    })?;
    Some((&words[..end], &words[end + 1..]))
}

pub fn count(many: usize, one: &str, more: &str) -> String {
    format!("{many} {}", if many == 1 { one } else { more })
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use vibest_api::types::VibestUiMessage;

    use super::*;
    use crate::turns::{Message, Sender, turns};

    /// The example of the design, as the scripts play it.
    fn example() -> Vec<Turn> {
        let fixture: Value = serde_json::from_str(include_str!("../../../crates/state/fixtures/chat.json")).unwrap();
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
        let data = json!({ "outcome": outcome, "allocatedAt": 0, "endedAt": ended_at, "files": [],
            "commands": { "total": 0, "failed": 0 } });
        json!({ "id": "idle:1", "role": "system", "metadata": { "harness": "claude", "time": ended_at, "executionId": 1 },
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
            turns.iter().flat_map(|turn| turn_rows(turn, |_| false)).collect()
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
            keys(&turn_rows(over, |_| false)),
            ["message-7", "turn-4/worked", "c41:612/4", "turn-4/end"]
        );
        let rows = turn_rows(over, |_| true);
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
        assert_eq!(keys(&turn_rows(on, |_| false)), ["message-8", "toolu_03"]);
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
            turns.iter().flat_map(|turn| turn_rows(turn, |_| false)).collect()
        };
        assert_eq!(keys(&shown(&[works.clone(), sent.clone()])), ["s1", "sent:1"]);
        let over = shown(&[works, end(20_000, "interrupted"), sent]);
        assert_eq!(keys(&over), ["turn-1/worked", "sent:1"]);
        assert_eq!(over[0].line, Line::Worked("Stopped after 20s · 1 step".into()));
    }

    #[test]
    fn steps_that_only_look_are_one_line_and_a_failed_one_is_not_among_them() {
        let done = "output-available";
        let parts = [
            tool("s1", "read", "a.rs", done),
            tool("s2", "search", "Pane", "input-available"),
            tool("s3", "read", "b.rs", "output-error"),
            tool("s4", "read", "c.rs", done),
            tool("s5", "edit", "c.rs", done),
        ];
        let turn = turn(&parts, None);
        let rows = turn_rows(&turn, |_| false);
        assert_eq!(keys(&rows), ["m", "s1/group", "s3", "s4", "s5", "a/5"]);
        let group = Line::Group {
            title: "Read 1 file, searched 1 time".into(),
            is_running: true,
        };
        assert_eq!(rows[1].line, group);
        let rows = turn_rows(&turn, |key| key == "s1/group");
        assert_eq!(keys(&rows)[1..4], ["s1/group", "s1", "s2"]);
        assert!(rows[3].is_inside && !rows[4].is_inside);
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
            let rows = turn_rows(&turn, |key| open.contains(&key));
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
        let folded = |turn: &Turn| turn_rows(turn, |_| false)[1].line.clone();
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
        let rows = turn_rows(&turn, |_| false);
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
        let rows = turn_rows(&turns[0], |_| false);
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
        let rows = turn_rows(&read(&[message, end])[0], |_| false);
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
            let rows = turns.iter().flat_map(|turn| turn_rows(turn, |_| false));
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
        assert_eq!(keys(&turn_rows(own, |_| false)), ["a", "s1"]);
        let Item::Message(message) = &asked.items[0] else {
            panic!("{:?}", asked.items[0])
        };
        assert_eq!(
            (message.text.as_str(), message.files[0].name.as_str()),
            ("", "shot.png")
        );
        assert_eq!(
            keys(&turn_rows(asked, |_| false)),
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
        assert_eq!(keys(&turn_rows(&read(&messages[..1])[0], |_| false)), ["a"]);
        let rows = |works| turn_rows(&of(&messages, works)[0], |_| false);
        assert_eq!(keys(&rows(false)), ["a", "a/worked"]);
        assert_eq!(keys(&rows(true)), ["a", "s"]);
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
        let lone_rows = turn_rows(&lone[0], |_| false);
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
        let earlier_rows = turn_rows(&with_earlier[0], |_| false);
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
}

//! From the first client's chat, apps/vibest-desktop/crates/state/src/chat.rs at 3b9d93d4b (desktop/chat-live); changed:
//! what the agent does now is a line of its own after the last turn.
//!
//! The lines of the page: what of a turn folds into one, and what a turn came to.

use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};

use vibest_api::types::SessionStepKind as Kind;
use vibest_state::chat::{Doing, Work, duration};

use crate::cards::Card;
use crate::turns::{File, Item, Outcome, Sender, Step, StepState, Turn, TurnResult};

#[cfg(test)]
mod tests;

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
    /// Steps folded into one line: consecutive steps while a turn runs, or consecutive looks in an opened turn.
    Group {
        title: String,
        is_looks: bool,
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
pub fn turn_rows(turn: &Turn, session_id: Option<&str>, open: impl Fn(&str) -> bool) -> Vec<Row> {
    let row = |key: String, line: Line| Row {
        key,
        is_inside: false,
        line,
    };
    let items = &turn.items;
    let sent = sent_pictures_in(items);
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
    let is_running = turn.ended_at.is_none();
    let mut rows = vec![];
    let mut at = 0;
    while at < items.len() {
        if is_running && matches!(items[at], Item::Reasoning { .. }) {
            at += 1;
            continue;
        }
        if folds(at) {
            if let Some(worked) = worked.take() {
                let within = (at..items.len()).filter(|at| folds(*at)).map(|at| &items[at]);
                let pictures = is_folded
                    .then(|| pictures(&worked.key, within, &sent, session_id))
                    .flatten();
                rows.extend([worked].into_iter().chain(pictures));
            }
            if is_folded {
                at += 1;
                continue;
            }
        }
        let grouped = if is_running {
            running_group(&items[at..])
        } else {
            looks(&items[at..])
        };
        let together = &items[at..at + grouped.max(1)];
        at += together.len();
        let mut is_shown = true;
        if grouped > 0 {
            let key = group_key(&together[0]);
            is_shown = open(&key);
            let title = if is_running {
                steps_title(together)
            } else {
                group_title(together)
            };
            let pictures = (!is_shown)
                .then(|| pictures(&key, together, &sent, session_id))
                .flatten();
            rows.push(row(
                key,
                Line::Group {
                    title,
                    is_looks: !is_running,
                },
            ));
            rows.extend(pictures);
        }
        if is_shown {
            rows.extend(
                together
                    .iter()
                    .filter(|item| !(is_running && matches!(item, Item::Reasoning { .. })))
                    .map(|item| Row {
                        key: item.id().into(),
                        is_inside: grouped > 0,
                        line: Line::Item(item.clone()),
                    }),
            );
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

/// The `<messageId>/<name>` of a picture sent with a message (`file:<messageId>/<name>`).
fn sent_ref(part: &str) -> Option<&str> {
    let rest = part.strip_prefix("file:")?;
    let (id, name) = rest.split_once('/')?;
    let valid_id = !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit());
    let valid_name = !name.is_empty() && !name.contains('/');
    (valid_id && valid_name).then_some(rest)
}

/// The `(session_id, "<messageId>/<name>")` when a read path targets a session's stored attachment.
fn sent_read(path: &str) -> Option<(String, String)> {
    let normalized = path.replace('\\', "/");
    let parts: Vec<&str> = normalized.split('/').collect();
    let &[.., projects, project, sessions, session, files, id, name] = parts.as_slice() else {
        return None;
    };
    let valid = projects == "projects"
        && !project.is_empty()
        && sessions == "sessions"
        && !session.is_empty()
        && files == "files"
        && !id.is_empty()
        && id.bytes().all(|byte| byte.is_ascii_digit())
        && !name.is_empty();
    valid.then(|| (session.to_string(), format!("{id}/{name}")))
}

fn sent_pictures_in(items: &[Item]) -> HashSet<&str> {
    items
        .iter()
        .filter_map(|item| match item {
            Item::Message(message) if message.from == Sender::Person => Some(&message.files),
            _ => None,
        })
        .flatten()
        .filter(|file| file.is_picture)
        .filter_map(|file| sent_ref(&file.part))
        .collect()
}

fn reads_sent_picture(item: &Item, sent: &HashSet<&str>, session_id: Option<&str>) -> bool {
    if sent.is_empty() {
        return false;
    }
    let Item::Step(step) = item else {
        return false;
    };
    if step.kind != Kind::Read {
        return false;
    }
    let Some((session, file)) = sent_read(&step.title) else {
        return false;
    };
    session_id.is_none_or(|id| id == session.as_str()) && sent.contains(file.as_str())
}

/// The line with the pictures of what is folded into another, in their order; None when it has none.
fn pictures<'a>(
    fold: &str,
    items: impl IntoIterator<Item = &'a Item>,
    sent: &HashSet<&str>,
    session_id: Option<&str>,
) -> Option<Row> {
    let (mut files, mut groups) = (vec![], vec![]);
    for item in items {
        let brought = match item {
            Item::Step(step) => &step.files,
            Item::Files { files, .. } => files,
            _ => continue,
        };
        if !reads_sent_picture(item, sent, session_id) {
            files.extend(brought.iter().filter(|file| file.is_picture).cloned());
        }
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

/// What the agent is at in a running turn: a running step by its title, thinking, or plain work.
pub fn running_work(turn: &Turn) -> Work {
    if turn.ended_at.is_some() {
        return Work::Any;
    }
    if let Some(step) = turn
        .items
        .iter()
        .rev()
        .filter_map(running_step)
        .find(|step| step.state == StepState::Running)
    {
        return match step.title.lines().map(str::trim).find(|line| !line.is_empty()) {
            Some(title) => Work::Step(title.into()),
            None => Work::Any,
        };
    }
    let last = turn
        .items
        .iter()
        .rev()
        .find(|item| !matches!(item, Item::Message(sent) if sent.is_on_its_way));
    match last {
        Some(Item::Reasoning { .. }) => Work::Thinking,
        _ => Work::Any,
    }
}

/// The key of the folded group that holds this step, if any.
pub fn group_of(turns: &[Turn], step_id: &str) -> Option<String> {
    for turn in turns {
        let items = &turn.items;
        let is_running = turn.ended_at.is_none();
        let mut at = 0;
        while at < items.len() {
            if is_running && matches!(items[at], Item::Reasoning { .. }) {
                at += 1;
                continue;
            }
            let grouped = if is_running {
                running_group(&items[at..])
            } else {
                looks(&items[at..])
            };
            let together = &items[at..at + grouped.max(1)];
            at += together.len();
            if grouped > 0 && together.iter().any(|item| item.id() == step_id) {
                return Some(group_key(&together[0]));
            }
        }
    }
    None
}

/// The key of the group that begins with this item.
fn group_key(first: &Item) -> String {
    format!("{}/group", first.id())
}

/// Whether this step is an open question or a plan that waits for the person.
fn waits(step: &Step) -> bool {
    matches!(
        (&step.card, step.state),
        (
            Some(Card::Questions { .. } | Card::Plan(_)),
            StepState::Running | StepState::Asked
        )
    )
}

/// A step that folds into the group while a turn runs.
fn running_step(item: &Item) -> Option<&Step> {
    match item {
        Item::Step(step) if !step.is_own && !waits(step) => Some(step),
        _ => None,
    }
}

/// How many items from the first one on fold into one line while a turn runs: one or more steps, and any reasoning
/// between them. 0 when the first item is not such a step.
fn running_group(items: &[Item]) -> usize {
    let mut end = 0;
    for (at, item) in items.iter().enumerate() {
        match item {
            item if running_step(item).is_some() => end = at + 1,
            Item::Reasoning { .. } if at > 0 => {}
            _ => break,
        }
    }
    end
}

/// "1 step", "6 steps", "6 steps, 1 failed".
fn steps_title(items: &[Item]) -> String {
    let (mut steps, mut failed) = (0, 0);
    for step in items.iter().filter_map(running_step) {
        steps += 1;
        failed += usize::from(step.state == StepState::Failed);
    }
    let words = count(steps, "step", "steps");
    match failed {
        0 => words,
        failed => format!("{words}, {failed} failed"),
    }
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

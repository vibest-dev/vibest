//! A session's conversation, and the lines the chat view draws for it. Neither knows a harness: what a message, a step or
//! a turn is, vibestd says.

use std::ops::Range;
use std::sync::Arc;

use serde::Deserialize;

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Chat {
    /// The first one first; the last one may still go on.
    pub turns: Vec<Turn>,
    /// Messages the agent gets when its turn is over, the next one first.
    pub waiting: Vec<Waiting>,
}

/// What follows from one message, or from several that went in together.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    #[serde(default)]
    pub outcome: Outcome,
    /// Why it failed.
    pub error: Option<String>,
    /// What the agent does now.
    pub doing: Option<String>,
    #[serde(default)]
    pub result: TurnResult,
    #[serde(default)]
    pub items: Vec<Arc<Item>>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    #[default]
    Done,
    Failed,
    Stopped,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TurnResult {
    pub files: usize,
    pub added: usize,
    pub removed: usize,
    pub commands: usize,
    pub failed: usize,
    /// Whether the tests that ran passed; None when none ran.
    pub tests: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Item {
    Message(Message),
    /// The agent's words, as Markdown.
    Text {
        id: String,
        text: Arc<str>,
    },
    Reasoning {
        id: String,
        /// None when the harness does not give it away.
        text: Option<Arc<str>>,
        /// None while it goes on.
        seconds: Option<i64>,
    },
    Step(Step),
    /// Something that happened to the conversation, such as a compaction.
    Note {
        id: String,
        text: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    #[serde(default)]
    pub from: Sender,
    pub text: Arc<str>,
    pub sent_at: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Sender {
    #[default]
    Person,
    /// Another agent.
    Session {
        environment_id: String,
        session_id: String,
        harness: String,
        title: String,
    },
    /// Vibest itself or a plugin, by name.
    System { name: String },
}

/// One tool call.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    #[serde(default)]
    pub state: StepState,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    /// What opens below it: a command's output, an edit's patch, the text that was read.
    pub detail: Option<Arc<str>>,
    #[serde(flatten)]
    pub kind: StepKind,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StepState {
    /// For the person's permission.
    Waiting,
    Running,
    #[default]
    Done,
    Failed,
    Stopped,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum StepKind {
    Command {
        command: String,
        folder: Option<String>,
        exit_code: Option<i32>,
    },
    Edit {
        path: String,
        #[serde(default)]
        added: usize,
        #[serde(default)]
        removed: usize,
    },
    Read {
        path: String,
        /// Such as "1–120".
        lines: Option<String>,
    },
    Search {
        pattern: String,
        folder: Option<String>,
        matches: Option<usize>,
    },
    Web {
        /// The address, or what was searched for.
        target: String,
    },
    Tasks {
        tasks: Vec<ChatTask>,
    },
    /// An agent it started.
    Agent {
        environment_id: String,
        session_id: String,
        title: String,
    },
    Other {
        title: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTask {
    pub text: String,
    #[serde(default)]
    pub state: TaskState,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskState {
    #[default]
    Open,
    Doing,
    Done,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    pub id: String,
    #[serde(default)]
    pub from: Sender,
    pub text: String,
}

impl Chat {
    /// Whether the agent has a turn now.
    pub fn working(&self) -> bool {
        self.turns.last().is_some_and(|turn| turn.ended_at.is_none())
    }

    /// The task list as the agent left it, while it works on it.
    pub fn tasks(&self) -> Option<&[ChatTask]> {
        let turn = self.turns.last().filter(|turn| turn.ended_at.is_none())?;
        turn.items.iter().rev().find_map(|item| match &**item {
            Item::Step(Step {
                kind: StepKind::Tasks { tasks },
                ..
            }) => Some(tasks.as_slice()),
            _ => None,
        })
    }

    /// What the person wrote, the last one first.
    pub fn sent(&self) -> impl Iterator<Item = &Arc<str>> {
        let items = self.turns.iter().rev().flat_map(|turn| turn.items.iter().rev());
        items.filter_map(|item| match &**item {
            Item::Message(message) if message.from == Sender::Person => Some(&message.text),
            _ => None,
        })
    }
}

impl Item {
    pub fn id(&self) -> &str {
        match self {
            Item::Message(Message { id, .. })
            | Item::Text { id, .. }
            | Item::Reasoning { id, .. }
            | Item::Step(Step { id, .. })
            | Item::Note { id, .. } => id,
        }
    }

    /// The step of a kind that only looks at something; several of them are one line.
    fn look(&self) -> Option<&StepKind> {
        match self {
            Item::Step(Step {
                kind: kind @ (StepKind::Read { .. } | StepKind::Search { .. } | StepKind::Web { .. }),
                state: StepState::Done | StepState::Running,
                ..
            }) => Some(kind),
            _ => None,
        }
    }
}

/// One line of the page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    /// Stays the same while the line changes.
    pub key: String,
    /// Belongs to the group above it.
    pub inside: bool,
    pub line: Line,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Line {
    Item(Arc<Item>),
    /// Steps that only look at something, in one line.
    Group {
        title: String,
        running: bool,
        open: bool,
    },
    /// What the agent did before its answer.
    Worked {
        title: String,
        open: bool,
    },
    /// Why the turn failed.
    Failed(String),
    Ended {
        milliseconds: i64,
        outcome: Outcome,
        result: TurnResult,
        answer: Option<Arc<Item>>,
    },
    Working {
        started_at: i64,
        doing: Option<String>,
    },
}

/// The key of the line a turn that is over folds into.
pub fn worked_key(turn: &str) -> String {
    format!("{turn}/worked")
}

/// The lines of a turn. A turn that is over shows its answer, and what came before in one line; `open` says which
/// folded lines the person opened.
pub fn turn_rows(turn: &Turn, open: impl Fn(&str) -> bool) -> Vec<Row> {
    let row = |key: String, line: Line| Row {
        key,
        inside: false,
        line,
    };
    let is_step = |item: &Arc<Item>| matches!(**item, Item::Step(_));
    let answer = turn.items.iter().rposition(|item| matches!(**item, Item::Text { .. }));
    let steps = turn.items.iter().filter(|item| is_step(item)).count();
    let folds = |at: usize| match &*turn.items[at] {
        Item::Step(_) | Item::Reasoning { .. } => true,
        Item::Text { .. } => Some(at) != answer,
        Item::Message(_) | Item::Note { .. } => false,
    };
    let took = turn.ended_at.map(|ended_at| ended_at - turn.started_at);
    let mut worked = took.filter(|_| steps > 0).map(|took| {
        let key = worked_key(&turn.id);
        let title = format!("Worked for {} · {}", duration(took), count(steps, "step", "steps"));
        let open = open(&key);
        row(key, Line::Worked { title, open })
    });
    let folded = worked
        .as_ref()
        .is_some_and(|row| matches!(row.line, Line::Worked { open: false, .. }));
    let mut rows = vec![];
    let mut at = 0;
    while at < turn.items.len() {
        if folds(at) {
            rows.extend(worked.take());
            if folded {
                at += 1;
                continue;
            }
        }
        let looks = looks(&turn.items[at..]);
        let items = &turn.items[at..at + looks.max(1)];
        at += items.len();
        let inside = looks > 0;
        let mut shown = true;
        if inside {
            let key = format!("{}/group", items[0].id());
            shown = open(&key);
            let running = items.iter().any(|item| is_running(item));
            let line = Line::Group {
                title: group_title(items),
                running,
                open: shown,
            };
            rows.push(row(key, line));
        }
        if shown {
            rows.extend(items.iter().map(|item| Row {
                key: item.id().to_string(),
                inside,
                line: Line::Item(item.clone()),
            }));
        }
    }
    if let Some(error) = &turn.error {
        rows.push(row(format!("{}/failed", turn.id), Line::Failed(error.clone())));
    }
    let waits = |item: &Arc<Item>| matches!(&**item, Item::Step(step) if step.state == StepState::Waiting);
    match took {
        Some(milliseconds) => rows.push(row(
            format!("{}/end", turn.id),
            Line::Ended {
                milliseconds,
                outcome: turn.outcome,
                result: turn.result.clone(),
                answer: answer.map(|at| turn.items[at].clone()),
            },
        )),
        None if !turn.items.iter().any(waits) => rows.push(row(
            format!("{}/working", turn.id),
            Line::Working {
                started_at: turn.started_at,
                doing: turn.doing.clone(),
            },
        )),
        None => {}
    }
    rows
}

fn is_running(item: &Item) -> bool {
    matches!(item, Item::Step(step) if step.state == StepState::Running)
}

/// How many items from the first one on make a group: two or more looks, and the reasoning between them. 0 for none.
fn looks(items: &[Arc<Item>]) -> usize {
    let (mut looks, mut end) = (0, 0);
    for (at, item) in items.iter().enumerate() {
        match &**item {
            item if item.look().is_some() => (looks, end) = (looks + 1, at + 1),
            Item::Reasoning { .. } if at > 0 => {}
            _ => break,
        }
    }
    if looks > 1 { end } else { 0 }
}

/// "Read 4 files, searched 2 times, opened 1 page".
fn group_title(items: &[Arc<Item>]) -> String {
    let (mut files, mut searches, mut pages) = (vec![], 0, 0);
    for look in items.iter().filter_map(|item| item.look()) {
        match look {
            StepKind::Read { path, .. } if !files.contains(&path) => files.push(path),
            StepKind::Search { .. } => searches += 1,
            StepKind::Web { .. } => pages += 1,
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
    capitalized(&title.join(", "))
}

fn capitalized(text: &str) -> String {
    let mut letters = text.chars();
    letters
        .next()
        .map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
}

pub fn count(many: usize, one: &str, more: &str) -> String {
    format!("{many} {}", if many == 1 { one } else { more })
}

/// "12s", "4m 12s", "1h 3m".
pub fn duration(milliseconds: i64) -> String {
    let seconds = milliseconds.max(0) / 1000;
    match (seconds / 3600, seconds / 60 % 60, seconds % 60) {
        (0, 0, seconds) => format!("{seconds}s"),
        (0, minutes, seconds) => format!("{minutes}m {seconds}s"),
        (hours, minutes, _) => format!("{hours}h {minutes}m"),
    }
}

/// "3 files +48 −6 · 5 commands, 1 failed · tests passed", in its parts.
pub fn result_parts(result: &TurnResult) -> Vec<String> {
    let mut parts = vec![];
    if result.commands > 0 {
        let commands = count(result.commands, "command", "commands");
        parts.push(match result.failed {
            0 => commands,
            failed => format!("{commands}, {failed} failed"),
        });
    }
    if let Some(passed) = result.tests {
        parts.push(if passed { "tests passed" } else { "tests failed" }.into());
    }
    parts
}

/// The lines of all turns, and how many each turn has.
#[derive(Debug, Default)]
pub struct Rows {
    rows: Vec<Row>,
    turns: Vec<usize>,
}

/// What a list has to do about new lines.
#[derive(Debug, PartialEq, Eq)]
pub struct Change {
    /// These lines are gone,
    pub gone: Range<usize>,
    /// and so many are in their place.
    pub new: usize,
    /// Lines that stayed and read differently, by their place now.
    pub changed: Vec<usize>,
}

impl Rows {
    pub fn all(&self) -> &[Row] {
        &self.rows
    }

    /// The place of the turn a line belongs to.
    pub fn turn_of(&self, row: usize) -> usize {
        let mut end = 0;
        let mut turns = self.turns.iter();
        let found = turns.position(|rows| {
            end += rows;
            row < end
        });
        found.unwrap_or_default()
    }

    /// Puts these lines in the place of a turn's; the turn after the last one is a new one.
    pub fn set(&mut self, turn: usize, rows: Vec<Row>) -> Change {
        if turn == self.turns.len() {
            self.turns.push(0);
        }
        let start: usize = self.turns[..turn].iter().sum();
        let old = &self.rows[start..start + self.turns[turn]];
        let same = |(old, new): &(&Row, &Row)| old.key == new.key;
        let head = old.iter().zip(&rows).take_while(same).count();
        let tail = old[head..].iter().rev().zip(rows[head..].iter().rev());
        let tail = tail.take_while(same).count();
        let stayed = (0..head).map(|at| (at, at));
        let stayed = stayed.chain((1..=tail).rev().map(|at| (old.len() - at, rows.len() - at)));
        let changed = stayed
            .filter(|(was, is)| old[*was] != rows[*is])
            .map(|(_, is)| start + is)
            .collect();
        let change = Change {
            gone: start + head..start + old.len() - tail,
            new: rows.len() - head - tail,
            changed,
        };
        let range = start..start + old.len();
        self.turns[turn] = rows.len();
        self.rows.splice(range, rows);
        change
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn turn(ended: bool, items: Value) -> Turn {
        let ended_at = ended.then_some(252_000);
        serde_json::from_value(json!({ "id": "t1", "startedAt": 0, "endedAt": ended_at, "items": items })).unwrap()
    }

    fn items() -> Value {
        json!([
            { "type": "message", "id": "m1", "text": "Split the tab", "sentAt": 0 },
            { "type": "text", "id": "x1", "text": "I'll look." },
            { "type": "step", "id": "s1", "kind": "read", "path": "a.rs" },
            { "type": "reasoning", "id": "r1", "seconds": 3 },
            { "type": "step", "id": "s2", "kind": "search", "pattern": "Pane" },
            { "type": "step", "id": "s3", "kind": "edit", "path": "a.rs", "added": 3 },
            { "type": "text", "id": "x2", "text": "Done." },
        ])
    }

    fn keys(rows: &[Row]) -> Vec<&str> {
        rows.iter().map(|row| row.key.as_str()).collect()
    }

    #[test]
    fn a_turn_that_goes_on_shows_its_steps_and_puts_looks_in_one_line() {
        let rows = turn_rows(&turn(false, items()), |_| false);
        assert_eq!(keys(&rows), ["m1", "x1", "s1/group", "s3", "x2", "t1/working"]);
        let Line::Group { title, .. } = &rows[2].line else {
            panic!("{:?}", rows[2])
        };
        assert_eq!(title, "Read 1 file, searched 1 time");
        let rows = turn_rows(&turn(false, items()), |key| key == "s1/group");
        assert_eq!(keys(&rows)[2..6], ["s1/group", "s1", "r1", "s2"]);
        assert!(rows[3].inside && !rows[6].inside);
    }

    #[test]
    fn a_turn_that_is_over_shows_its_answer_and_folds_the_rest() {
        let rows = turn_rows(&turn(true, items()), |_| false);
        assert_eq!(keys(&rows), ["m1", "t1/worked", "x2", "t1/end"]);
        let Line::Worked { title, .. } = &rows[1].line else {
            panic!("{:?}", rows[1])
        };
        assert_eq!(title, "Worked for 4m 12s · 3 steps");
        let rows = turn_rows(&turn(true, items()), |key| key == "t1/worked");
        assert_eq!(keys(&rows), ["m1", "t1/worked", "x1", "s1/group", "s3", "x2", "t1/end"]);
    }

    #[test]
    fn a_change_touches_only_the_lines_that_differ() {
        let mut rows = Rows::default();
        rows.set(0, turn_rows(&turn(true, items()), |_| false));
        let mut live = turn(false, items());
        live.id = "t2".into();
        assert_eq!(
            rows.set(1, turn_rows(&live, |_| false)),
            Change {
                gone: 4..4,
                new: 6,
                changed: vec![]
            }
        );
        live.items[6] = Arc::new(Item::Text {
            id: "x2".into(),
            text: "Done. The tab".into(),
        });
        assert_eq!(
            rows.set(1, turn_rows(&live, |_| false)),
            Change {
                gone: 10..10,
                new: 0,
                changed: vec![8]
            }
        );
        live.ended_at = Some(9000);
        assert_eq!(
            rows.set(1, turn_rows(&live, |_| false)),
            Change {
                gone: 5..10,
                new: 3,
                changed: vec![]
            }
        );
        assert_eq!(keys(&rows.all()[4..]), ["m1", "t2/worked", "x2", "t2/end"]);
    }
}

//! What the Overview and the page of a run say of a workflow.

use std::ops::Range;

use jiff::{Timestamp, tz::TimeZone};
use serde::Deserialize;
use serde_json::Value;
use vibest_api::types::SessionState;

use crate::model::{AgentStatus, Session, shown_status};

/// Steps that began within this of the first of a group ran together.
const TOGETHER_MS: f64 = 10_000.0;
/// A longer text is not repeated in the one line under a step: its name stands there alone.
const SHORT: usize = 40;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Running,
    Completed,
    Failed,
    Stopped,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub workflow_step_id: String,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    /// The first line of its task.
    #[serde(default)]
    pub task: Option<String>,
    pub status: Status,
    #[serde(default)]
    pub output: Option<Value>,
    #[serde(default)]
    pub error: Option<String>,
    pub created_at: f64,
    pub updated_at: f64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub workflow_run_id: String,
    pub creator_session_id: String,
    #[serde(default)]
    pub title: Option<String>,
    pub status: Status,
    #[serde(default)]
    pub output: Option<Value>,
    #[serde(default)]
    pub error: Option<String>,
    pub created_at: f64,
    pub updated_at: f64,
    pub steps: Vec<Step>,
}

impl Run {
    pub fn title(&self) -> &str {
        self.title.as_deref().unwrap_or("Workflow")
    }

    /// How long it took, or has taken until now.
    pub fn took(&self, now: i64) -> String {
        took(self.status, self.created_at, self.updated_at, now)
    }
}

impl Step {
    pub fn name(&self) -> &str {
        self.title.as_deref().or(self.task.as_deref()).unwrap_or("Agent")
    }

    pub fn took(&self, now: i64) -> String {
        took(self.status, self.created_at, self.updated_at, now)
    }

    /// Why it failed, without what only the programs need and without its own name in front.
    pub fn problem(&self) -> Option<String> {
        let error = plain_error(self.error.as_deref()?);
        let rest = error.strip_prefix(self.name()).map_or(error.as_str(), str::trim_start);
        let mut letters = rest.chars();
        let first = letters.next()?;
        Some(first.to_uppercase().chain(letters).collect())
    }

    /// The line under it once it is over or while it works.
    pub fn line(&self) -> Option<String> {
        let said = match self.status {
            Status::Failed => self.problem(),
            Status::Completed => self.output.as_ref().map(summary),
            _ => None,
        };
        said.filter(|said| !said.is_empty()).or_else(|| self.task.clone())
    }
}

fn took(status: Status, from: f64, to: f64, now: i64) -> String {
    let to = if status == Status::Running { now as f64 } else { to };
    let seconds = ((to - from).max(0.0) / 1000.0) as u64;
    match (seconds / 3600, seconds / 60 % 60, seconds % 60) {
        (0, 0, s) => format!("{s}s"),
        (0, m, s) => format!("{m}m {s}s"),
        (h, m, _) => format!("{h}h {m}m"),
    }
}

/// The time of day of a moment, here.
pub fn clock(millis: f64) -> String {
    Timestamp::from_millisecond(millis as i64)
        .map(|at| at.to_zoned_datetime(TimeZone::system()).strftime("%H:%M").to_string())
        .unwrap_or_default()
}

/// Running first, then the newest.
pub fn sort(runs: &mut [Run]) {
    runs.sort_by(|a, b| {
        let running = |run: &Run| run.status == Status::Running;
        let order = running(b).cmp(&running(a));
        order.then(b.created_at.total_cmp(&a.created_at))
    });
}

/// How a step stands, which for a running one its agent says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepState {
    Done,
    Failed,
    NeedsYou,
    Stopped,
    Working,
    /// Its turn has come and its agent is not there yet.
    Waiting,
}

/// The order in which they are counted.
const STATES: [StepState; 6] = [
    StepState::Done,
    StepState::Failed,
    StepState::NeedsYou,
    StepState::Stopped,
    StepState::Working,
    StepState::Waiting,
];

impl StepState {
    pub fn of(step: &Step, agent: Option<&Session>) -> Self {
        match step.status {
            Status::Completed => Self::Done,
            Status::Failed => Self::Failed,
            Status::Stopped => Self::Stopped,
            // An agent that is still queued has not begun.
            Status::Running => match agent.filter(|agent| agent.session.state != SessionState::Queued) {
                None => Self::Waiting,
                Some(agent) if shown_status(agent) == AgentStatus::Blocked => Self::NeedsYou,
                Some(_) => Self::Working,
            },
        }
    }

    pub fn word(self) -> &'static str {
        match self {
            Self::Done => "Done",
            Self::Failed => "Failed",
            Self::NeedsYou => "Needs you",
            Self::Stopped => "Stopped",
            Self::Working => "Working",
            Self::Waiting => "Waiting",
        }
    }
}

/// How many steps stand how, such as "1 done" and "3 working".
pub fn counts(states: &[StepState]) -> Vec<(StepState, String)> {
    let count = |state: StepState| states.iter().filter(|each| **each == state).count();
    let said = STATES.into_iter().filter_map(|state| {
        let count = count(state);
        let word = match state {
            StepState::NeedsYou if count > 1 => "need you".into(),
            _ => state.word().to_lowercase(),
        };
        (count > 0).then(|| (state, format!("{count} {word}")))
    });
    said.collect()
}

/// The steps that ran together. They are in the order in which they began.
pub fn groups(steps: &[Step]) -> Vec<Range<usize>> {
    let mut groups: Vec<Range<usize>> = vec![];
    for (at, step) in steps.iter().enumerate() {
        match groups.last_mut() {
            Some(group) if step.created_at - steps[group.start].created_at <= TOGETHER_MS => group.end = at + 1,
            _ => groups.push(at..at + 1),
        }
    }
    groups
}

/// An error without the ids of sessions and the place in the script.
pub fn plain_error(error: &str) -> String {
    let mut words = error.trim().to_string();
    while let Some(from) = words.find(" (ses_") {
        let Some(length) = words[from..].find(')') else { break };
        words.replace_range(from..=from + length, "");
    }
    if let Some(from) = words.rfind(" (line ")
        && words.ends_with(')')
    {
        words.truncate(from);
    }
    words
}

fn scalar(value: &Value) -> Option<String> {
    match value {
        Value::Null => Some("none".into()),
        Value::Bool(said) => Some(said.to_string()),
        Value::Number(said) => Some(said.to_string()),
        Value::String(said) => Some(said.clone()),
        Value::Array(rows) if rows.is_empty() => Some("none".into()),
        Value::Array(rows) if rows.iter().all(|each| !each.is_object() && !each.is_array()) => {
            Some(rows.iter().filter_map(scalar).collect::<Vec<_>>().join(", "))
        }
        _ => None,
    }
}

/// What a step handed in, in one line: its short values, how long its lists are, and the names of the rest.
pub fn summary(output: &Value) -> String {
    let short = |words: &str| !words.contains('\n') && words.chars().count() <= SHORT;
    match output {
        Value::Object(fields) => {
            let said = fields.iter().map(|(name, value)| match value {
                Value::Array(rows) if !rows.is_empty() => format!("{name}: {}", rows.len()),
                _ => match scalar(value) {
                    Some(words) if short(&words) => format!("{name}: {words}"),
                    _ => name.clone(),
                },
            });
            said.collect::<Vec<_>>().join(" · ")
        }
        Value::Array(rows) => format!("{} rows", rows.len()),
        Value::String(words) => words
            .lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default()
            .into(),
        other => scalar(other).unwrap_or_default(),
    }
}

/// A name and what it has, so far in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub depth: usize,
    pub name: String,
    pub value: String,
}

/// An output of fields as rows of names and values: one record, or one for each of a list.
pub fn records(output: &Value) -> Vec<Vec<Row>> {
    let record = |value: &Value| {
        let mut rows = vec![];
        add_rows(&mut rows, 0, value);
        rows
    };
    match output {
        Value::Array(each) if each.iter().any(Value::is_object) => each.iter().map(record).collect(),
        other => vec![record(other)],
    }
}

fn add_rows(rows: &mut Vec<Row>, depth: usize, value: &Value) {
    let Value::Object(fields) = value else {
        rows.push(Row {
            depth,
            name: String::new(),
            value: scalar(value).unwrap_or_else(|| value.to_string()),
        });
        return;
    };
    for (name, value) in fields {
        let row = |value: String| Row {
            depth,
            name: name.clone(),
            value,
        };
        match (scalar(value), value) {
            (Some(words), _) => rows.push(row(words)),
            (None, Value::Array(each)) => {
                rows.push(row(each.len().to_string()));
                each.iter().for_each(|each| add_rows(rows, depth + 1, each));
            }
            (None, nested) => {
                rows.push(row(String::new()));
                add_rows(rows, depth + 1, nested);
            }
        }
    }
}

/// A piece of Markdown: a table, which may have to be drawn another way, or all else.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Piece {
    Words(String),
    Table(String),
}

/// Takes the tables out of Markdown. A table is lines that start with `|`, the second of them its rule.
pub fn pieces(markdown: &str) -> Vec<Piece> {
    let lines: Vec<&str> = markdown.lines().collect();
    let is_row = |line: &str| line.trim_start().starts_with('|');
    let is_rule = |line: &str| is_row(line) && line.contains('-') && line.chars().all(|c| "|-: \t".contains(c));
    let (mut pieces, mut words, mut fenced, mut at) = (vec![], vec![], false, 0);
    let close = |pieces: &mut Vec<Piece>, words: &mut Vec<&str>| {
        if words.iter().any(|line: &&str| !line.trim().is_empty()) {
            pieces.push(Piece::Words(words.join("\n")));
        }
        words.clear();
    };
    while at < lines.len() {
        let line = lines[at];
        fenced ^= line.trim_start().starts_with("```");
        if !fenced && is_row(line) && lines.get(at + 1).is_some_and(|next| is_rule(next)) {
            close(&mut pieces, &mut words);
            let end = lines[at..].iter().position(|line| !is_row(line));
            let end = end.map_or(lines.len(), |length| at + length);
            pieces.push(Piece::Table(lines[at..end].join("\n")));
            at = end;
            continue;
        }
        words.push(line);
        at += 1;
    }
    close(&mut pieces, &mut words);
    pieces
}

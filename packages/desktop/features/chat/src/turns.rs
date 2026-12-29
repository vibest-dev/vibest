//! From the first client's chat, apps/vibest-desktop/crates/state/src/chat.rs and transcript.rs at 3b9d93d4b
//! (desktop/chat-live); changed: a message says itself whose words it brings, and a step only leads to what it did.
//!
//! The turns of a conversation as the page shows them. What a message, a step, its kind and a turn are, vibestd says;
//! this puts them in order.

use std::collections::HashMap;

use serde_json::Value;
use vibest_api::types::{
    SessionDeliveredMessageSender, SessionIdle, SessionIdleOutcome, SessionInboxItemSender, SessionMessagePart as Part,
    SessionStepKind, VibestUiMessage, VibestUiMessageRole as Role,
};
use vibest_state::chat::{SENT, ended};
use vibest_state::model::millis;

use crate::cards::{Card, Question, card};

/// How soon after an interrupted question Vibest starts the turn that delivers a custom answer.
const ANSWER_WINDOW: i64 = 5_000;

/// What follows from one message, or from several that went in together.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Turn {
    pub id: String,
    pub started_at: i64,
    /// None while it goes on.
    pub ended_at: Option<i64>,
    pub outcome: Outcome,
    /// Why it failed.
    pub error: Option<(i64, String)>,
    pub result: TurnResult,
    pub items: Vec<Item>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Outcome {
    #[default]
    Done,
    /// The person said something more, and it goes on below that.
    Continued,
    /// Interrupted by Vibest only to deliver the person's answer to its question.
    Asked,
    Failed,
    Stopped,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TurnResult {
    pub files: usize,
    /// 0 where the lines of one of the files are not known: the sum would be wrong.
    pub added: u64,
    pub removed: u64,
    /// So many of its commands.
    pub failed: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Item {
    Message(Message),
    /// The agent's words, as Markdown.
    Text {
        id: String,
        text: String,
    },
    /// That it thought.
    Reasoning {
        id: String,
    },
    Step(Step),
    /// Pictures and other files that a step brought.
    Files {
        id: String,
        files: Vec<File>,
    },
    /// Something that happened to the conversation, such as a compaction.
    Note {
        id: String,
        text: String,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Message {
    pub id: String,
    pub from: Sender,
    pub text: String,
    /// What was sent with it.
    pub files: Vec<File>,
    pub sent_at: Option<i64>,
    /// It was sent from here, and the agent has not taken it yet.
    pub is_on_its_way: bool,
}

/// A picture or another file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct File {
    /// Leads to what is in it.
    pub part: String,
    pub name: String,
    pub is_picture: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Sender {
    Person,
    /// Another agent.
    Session {
        environment_id: String,
        session_id: String,
        title: String,
    },
    /// Vibest itself or a plugin, by name.
    System(String),
}

/// One tool call.
#[derive(Clone, Debug, PartialEq)]
pub struct Step {
    pub id: String,
    /// Leads to what it says, where it opens.
    pub part: String,
    pub state: StepState,
    pub kind: SessionStepKind,
    /// The person ran it: it is no work of the agent.
    pub is_own: bool,
    /// What it did, or did it to; empty when it does not say.
    pub title: String,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub exit_code: Option<i64>,
    /// The lines an edit added and took away; none where that is not known.
    pub lines: (u64, u64),
    /// What it looked at, where that is a picture.
    pub files: Vec<File>,
    /// The agent it started: its machine and its session.
    pub agent: Option<(String, String)>,
    /// What it says to the person, where it is a question, a plan or a list of to-dos: only such a step opens.
    pub card: Option<Card>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepState {
    Running,
    Done,
    /// Its question was answered by the next message.
    Answered,
    Failed,
    /// Its turn was over first.
    Stopped,
}

impl Item {
    pub fn id(&self) -> &str {
        match self {
            Item::Message(Message { id, .. })
            | Item::Text { id, .. }
            | Item::Reasoning { id, .. }
            | Item::Step(Step { id, .. })
            | Item::Files { id, .. }
            | Item::Note { id, .. } => id,
        }
    }
}

/// The turns of a conversation, the first one first. A turn holds the messages of one execution; one that Vibest did not
/// start begins with a message of the person, and one that left no message has only its end. `works` says whether the
/// agent is at it now, and `has_waiting_steer` whether a steered reply from the person is already waiting to follow it.
pub fn turns(messages: &[VibestUiMessage], works: bool, has_waiting_steer: bool) -> Vec<Turn> {
    let ends = messages
        .iter()
        .filter_map(|message| message.metadata.execution_id.zip(ended(message)));
    let ends: HashMap<i64, &SessionIdle> = ends.collect();
    let mut turns: Vec<Turn> = vec![];
    let mut execution = None;
    for message in messages {
        let time = message.metadata.time.as_ref().map(|time| millis(time) as i64);
        let id = message.metadata.execution_id;
        let end = id.and_then(|id| ends.get(&id));
        let is_person = matches!(message.role, Role::User);
        let mut turn = match turns.pop() {
            Some(last) if id == execution && (id.is_some() || !is_person) => last,
            other => {
                turns.extend(other);
                let known = id.zip(end).map(|(id, end)| of(id, end));
                known.unwrap_or_else(|| Turn {
                    id: id.map_or_else(|| message.id.clone(), |id| format!("turn-{id}")),
                    started_at: time.unwrap_or_default(),
                    ended_at: Some(time.unwrap_or_default()),
                    ..Turn::default()
                })
            }
        };
        // Where nobody saw the end, it is over with its last message.
        if end.is_none_or(|end| end.ended_at.is_none()) {
            turn.ended_at = turn.ended_at.max(time);
        }
        execution = id;
        turns.push(with(turn, message, time));
    }
    for turn in turns.iter_mut().filter(|turn| turn.outcome == Outcome::Stopped) {
        // What the person stopped did not fail, though some harnesses end it with an error.
        let last = turn.items.iter_mut().rev().find_map(|item| match item {
            Item::Step(step) if !step.is_own => Some(step),
            _ => None,
        });
        if let Some(step) = last.filter(|step| step.state == StepState::Failed && step.exit_code.is_none()) {
            step.state = StepState::Stopped;
        }
    }
    // vibestd says when a turn is over that it knows; any other goes on as long as the agent works. What was sent from
    // here stands below the turn that goes on, and does not end it.
    let is_told = |id: &str| !id.starts_with(SENT);
    let last = messages.iter().rfind(|message| is_told(&message.id));
    let (last, goes_on) = match last.and_then(|message| message.metadata.execution_id) {
        Some(id) => (
            turns.iter_mut().rfind(|turn| is_told(&turn.id)),
            !ends.contains_key(&id),
        ),
        None => (turns.last_mut(), works),
    };
    if let Some(last) = last.filter(|_| goes_on) {
        last.ended_at = None;
        for item in &mut last.items {
            if let Item::Step(Step { state, .. }) = item
                && *state == StepState::Stopped
            {
                *state = StepState::Running;
            }
        }
    }
    mark_answered_questions(&mut turns, has_waiting_steer);
    turns.into_iter().flat_map(parts).collect()
}

fn mark_answered_questions(turns: &mut [Turn], has_waiting_steer: bool) {
    for at in 0..turns.len() {
        if turns[at].outcome != Outcome::Stopped {
            continue;
        }
        let Some(question_at) = unanswered_question_index(&turns[at]) else {
            continue;
        };
        let Item::Step(step) = &turns[at].items[question_at] else {
            continue;
        };
        let Some(Card::Questions { asked, .. }) = &step.card else {
            continue;
        };
        let answered = match turns.get(at + 1) {
            Some(next) => answers_question(&turns[at], next, asked),
            None => has_waiting_steer,
        };
        if !answered {
            continue;
        }
        turns[at].outcome = Outcome::Asked;
        if let Item::Step(step) = &mut turns[at].items[question_at] {
            step.state = StepState::Answered;
            if let Some(Card::Questions { asked, .. }) = &mut step.card {
                for question in asked {
                    if question.chosen.as_ref().is_some_and(Vec::is_empty) {
                        question.chosen = None;
                    }
                }
            }
        }
    }
}

fn unanswered_question_index(turn: &Turn) -> Option<usize> {
    let (at, item) = turn
        .items
        .iter()
        .enumerate()
        .rev()
        .find(|(_, item)| !matches!(item, Item::Note { .. }))?;
    let Item::Step(step) = item else {
        return None;
    };
    if step.is_own || step.exit_code.is_some() || !matches!(step.state, StepState::Stopped | StepState::Done) {
        return None;
    }
    match &step.card {
        Some(card @ Card::Questions { asked, response: None }) if !asked.is_empty() && card.answer().is_none() => {
            Some(at)
        }
        _ => None,
    }
}

fn answers_question(turn: &Turn, next: &Turn, asked: &[Question]) -> bool {
    let Some(Item::Message(message)) = next.items.first() else {
        return false;
    };
    if message.from != Sender::Person || !message.id.starts_with("message-") {
        return false;
    }
    if matches_question(&message.text, asked) {
        return true;
    }
    let Some(ended_at) = turn.ended_at else {
        return false;
    };
    let started_at = next.started_at.min(message.sent_at.unwrap_or(next.started_at));
    let delta = started_at - ended_at;
    (-1_000..=ANSWER_WINDOW).contains(&delta)
}

fn matches_question(text: &str, asked: &[Question]) -> bool {
    let text = text.trim();
    if text.is_empty() {
        return false;
    }
    match asked {
        [one] => text
            .split(", ")
            .all(|part| one.choices.iter().any(|choice| choice == part)),
        [first, ..] => text.starts_with(first.words.as_str()),
        [] => false,
    }
}

/// A message the person sent while the agent worked starts a part of its own, so that an answer stands under what it
/// answers. How the turn went is said below the last thing the agent did.
fn parts(turn: Turn) -> Vec<Turn> {
    let did = |part: &Turn| part.items.iter().any(|item| !matches!(item, Item::Message(_)));
    let mut parts = vec![];
    let mut part = Turn {
        id: turn.id.clone(),
        started_at: turn.started_at,
        ended_at: turn.ended_at,
        ..Turn::default()
    };
    for item in turn.items {
        if let Item::Message(Message {
            id,
            from: Sender::Person,
            sent_at,
            ..
        }) = &item
            && did(&part)
        {
            // Some harnesses say when it was sent, not that the agent took it only after its step.
            let steps = part.items.iter().filter_map(|item| match item {
                Item::Step(step) => step.ended_at,
                _ => None,
            });
            let next = Turn {
                id: format!("{}/{id}", turn.id),
                started_at: steps.max().max(*sent_at).unwrap_or(part.started_at),
                ended_at: turn.ended_at,
                ..Turn::default()
            };
            part.ended_at = Some(next.started_at);
            part.outcome = Outcome::Continued;
            parts.push(std::mem::replace(&mut part, next));
        }
        part.items.push(item);
    }
    parts.push(part);
    let last = match turn.ended_at {
        Some(_) => parts.iter().rposition(did).unwrap_or(0),
        None => parts.len() - 1,
    };
    let last = &mut parts[last];
    last.ended_at = turn.ended_at;
    (last.outcome, last.error, last.result) = (turn.outcome, turn.error, turn.result);
    parts
}

/// A turn that is over, as its end says it.
fn of(id: i64, end: &SessionIdle) -> Turn {
    let files = &end.files;
    Turn {
        id: format!("turn-{id}"),
        started_at: end.allocated_at,
        ended_at: end.ended_at.or(Some(end.allocated_at)),
        outcome: match end.outcome {
            SessionIdleOutcome::Completed => Outcome::Done,
            SessionIdleOutcome::Interrupted => Outcome::Stopped,
            _ => Outcome::Failed,
        },
        error: end.error.as_ref().map(|error| (id, error.message.clone())),
        result: TurnResult {
            files: files.len(),
            added: files.iter().map(|file| file.added).sum::<Option<i64>>().unwrap_or(0) as u64,
            removed: files.iter().map(|file| file.removed).sum::<Option<i64>>().unwrap_or(0) as u64,
            failed: end.commands.failed as usize,
        },
        items: vec![],
    }
}

/// The turn with one more message in it.
fn with(mut turn: Turn, message: &VibestUiMessage, time: Option<i64>) -> Turn {
    let is_person = matches!(message.role, Role::User);
    let delivered = &message.metadata.delivered;
    let text = match is_person && delivered.is_empty() {
        true => texts(&message.parts),
        false => String::new(),
    };
    let files: Vec<File> = match is_person && delivered.is_empty() {
        true => message.parts.iter().filter_map(file).collect(),
        false => vec![],
    };
    let is_own = !text.is_empty() || !files.is_empty();
    let own = is_own.then(|| (message.id.clone(), Sender::Person, text, files));
    // What Vibest gave the agent stands in its message with a wrapper; here it is without.
    let given = delivered.iter().map(|given| {
        let id = format!("message-{}", given.message_id);
        let files = given.files.iter().map(|file| {
            let part = &file.provider_metadata.vibest.ref_;
            File::new(part, &file.media_type, file.filename.as_deref())
        });
        let from = given.sender.as_ref().map_or(Sender::Person, Sender::from);
        (id, from, given.text.clone(), files.collect())
    });
    turn.items
        .extend(own.into_iter().chain(given).map(|(id, from, text, files)| {
            Item::Message(Message {
                is_on_its_way: id.starts_with(SENT),
                id,
                from,
                text,
                files,
                sent_at: time,
            })
        }));
    for (at, part) in message.parts.iter().enumerate() {
        if !(is_person && matches!(part, Part::Text(_) | Part::File(_))) {
            let id = format!("{}/{at}", message.id);
            add(&mut turn, id, part, &message.metadata.harness, is_person);
        }
    }
    turn
}

fn texts(parts: &[Part]) -> String {
    let texts = parts.iter().filter_map(|part| match part {
        Part::Text(text) => Some(text.text.as_str()),
        _ => None,
    });
    texts.collect::<Vec<_>>().join("\n\n")
}

impl Step {
    /// Whether it only looks at something.
    pub fn looks(&self) -> bool {
        use SessionStepKind::{Read, Search, Web};
        matches!(self.kind, Read | Search | Web)
    }

    /// Whether what it says is still to be read, with the whole message.
    pub fn is_unread(&self) -> bool {
        match &self.card {
            Some(Card::Plan(text)) => text.is_none(),
            Some(Card::Questions { asked, .. }) => {
                self.state == StepState::Done && asked.iter().any(|asked| asked.chosen.is_none())
            }
            _ => false,
        }
    }
}

impl File {
    fn new(part: &str, media_type: &str, name: Option<&str>) -> Self {
        let is_picture = media_type.starts_with("image/");
        Self {
            part: part.into(),
            name: name.unwrap_or(if is_picture { "Picture" } else { "File" }).into(),
            is_picture,
        }
    }
}

fn file(part: &Part) -> Option<File> {
    match part {
        Part::File(file) => {
            let part = &file.provider_metadata.vibest.ref_;
            Some(File::new(part, &file.media_type, file.filename.as_deref()))
        }
        _ => None,
    }
}

/// Who sent a message, which a message that waits says with one type and one in the conversation with another.
macro_rules! sender {
    ($of:ident) => {
        impl From<&$of> for Sender {
            fn from(sender: &$of) -> Self {
                match sender {
                    $of::User(_) => Self::Person,
                    $of::Session(session) => {
                        let title = session.title.clone().or_else(|| session.agent.clone());
                        Self::Session {
                            environment_id: session.environment_id.to_string(),
                            session_id: session.session_id.to_string(),
                            title: title.unwrap_or_default(),
                        }
                    }
                    $of::Plugin(plugin) => Self::System(plugin.plugin.to_string()),
                    $of::Vibest(_) => Self::System("Vibest".into()),
                    $of::Unresolved(agent) => {
                        let title = agent.title.clone().or_else(|| agent.agent.clone());
                        Self::System(title.unwrap_or_else(|| agent.session_id.clone()))
                    }
                }
            }
        }
    };
}

sender!(SessionDeliveredMessageSender);
sender!(SessionInboxItemSender);

/// The step of a tool part, whose three states are three types.
macro_rules! step {
    ($part:expr, $output:expr, $harness:expr, $is_own:expr, $state:expr) => {{
        let facts = &$part.call_provider_metadata.vibest;
        let card = card($harness, &$part.tool_name, &$part.input, $output);
        Item::Step(Step {
            id: $part.tool_call_id.clone(),
            part: facts.ref_.clone(),
            state: $state,
            kind: facts.kind.unwrap_or(SessionStepKind::Other),
            is_own: $is_own,
            title: card.as_ref().map_or_else(|| facts.title.clone(), Card::title),
            started_at: facts.started_at,
            ended_at: facts.ended_at,
            exit_code: facts.exit_code,
            lines: (0, 0),
            files: vec![],
            agent: None,
            card,
        })
    }};
}

/// Adds a part of a message to its turn. The facts that follow a step go into that step. A step in a message of the
/// person is a command they ran themselves.
fn add(turn: &mut Turn, id: String, part: &Part, harness: &str, is_own: bool) {
    let item = match part {
        Part::Text(text) => Item::Text {
            id,
            text: text.text.clone(),
        },
        Part::Reasoning(_) => Item::Reasoning { id },
        Part::DataVibestNotice(notice) => Item::Note {
            id,
            text: notice.data.text.clone(),
        },
        // The turn has it already.
        Part::DataVibestIdle(_) => return,
        Part::DynamicTool(step) => step!(
            step,
            &Value::Null,
            harness,
            is_own,
            match turn.ended_at {
                None => StepState::Running,
                Some(_) => StepState::Stopped,
            }
        ),
        Part::DynamicTool3(step) => step!(step, &step.output, harness, is_own, StepState::Done),
        Part::DynamicTool4(step) => step!(step, &Value::Null, harness, is_own, StepState::Failed),
        Part::File(_) => {
            let files = file(part).into_iter().collect::<Vec<_>>();
            match turn.items.last_mut() {
                Some(Item::Step(step)) if step.looks() => return step.files.extend(files),
                Some(Item::Files { files: last, .. }) => return last.extend(files),
                _ => Item::Files { id, files },
            }
        }
        Part::DataVibestEdit(edit) => {
            let data = &edit.data;
            if let Some(step) = step_of(turn, data.tool_call_id.as_deref()) {
                step.lines.0 += data.added.unwrap_or(0) as u64;
                step.lines.1 += data.removed.unwrap_or(0) as u64;
            }
            return;
        }
        Part::DataVibestSession(session) => {
            let data = &session.data;
            if let Some(step) = step_of(turn, None) {
                step.kind = SessionStepKind::Agent;
                step.agent = Some((data.environment_id.clone().unwrap_or_default(), data.session_id.clone()));
                step.title = data.title.clone().unwrap_or_else(|| step.title.clone());
            }
            return;
        }
    };
    turn.items.push(item);
}

/// The step with this id, or the last one.
fn step_of<'t>(turn: &'t mut Turn, id: Option<&str>) -> Option<&'t mut Step> {
    turn.items.iter_mut().rev().find_map(|item| match item {
        Item::Step(step) if id.is_none_or(|id| step.id == id) => Some(step),
        _ => None,
    })
}

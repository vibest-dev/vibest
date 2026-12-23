//! A conversation in the form vibestd answers it (`experimental.session.transcript` and `.queue`), and the chat the view
//! draws from it. vibestd says what a turn, a step and its kind are; this only puts them in the view's order.

use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::chat::{
    Chat, ChatTask, Item, Message, Outcome, Sender, Step, StepKind, StepState, TaskState, Turn, TurnResult, Waiting,
};

// ponytail: the fields the view reads, written out here until feat/desktop-app has the generated types of #1443.

/// The start of the ids of what the agent is writing.
const LIVE: &str = "live/";

/// A page of `experimental.session.transcript`.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Transcript {
    pub messages: Vec<UiMessage>,
    pub turns: Vec<TurnFacts>,
}

#[derive(Debug, Deserialize)]
pub struct UiMessage {
    pub id: String,
    pub role: Role,
    #[serde(default)]
    pub metadata: Metadata,
    #[serde(default)]
    pub parts: Vec<Part>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Metadata {
    pub time: Option<i64>,
    pub execution_id: Option<u64>,
    pub sender: Option<Actor>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Actor {
    Session {
        environment_id: String,
        session_id: String,
        agent: Option<String>,
        title: Option<String>,
    },
    Plugin {
        plugin: String,
    },
    Vibest,
    /// An agent vibest could not find.
    Unresolved {
        session_id: String,
        agent: Option<String>,
        title: Option<String>,
    },
    /// The person, also from another app.
    #[serde(other)]
    Person,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type")]
pub enum Part {
    #[serde(rename = "text")]
    Text { text: String },
    #[serde(rename = "reasoning")]
    Reasoning { text: String },
    #[serde(rename = "dynamic-tool", rename_all = "camelCase")]
    Tool {
        tool_call_id: String,
        #[serde(default)]
        input: Value,
        state: ToolState,
        output: Option<Value>,
        error_text: Option<String>,
        call_provider_metadata: ToolMetadata,
    },
    #[serde(rename = "data-vibest-edit")]
    Edit { data: EditData },
    #[serde(rename = "data-vibest-session")]
    Session { data: SessionData },
    #[serde(rename = "data-vibest-todos")]
    Todos { data: TodosData },
    #[serde(rename = "data-vibest-notice")]
    Notice { data: NoticeData },
    /// A background task ended.
    #[serde(rename = "data-vibest-background")]
    Background { data: NoticeData },
    #[serde(other)]
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ToolState {
    InputAvailable,
    OutputAvailable,
    OutputError,
}

#[derive(Debug, Deserialize)]
pub struct ToolMetadata {
    pub vibest: ToolFacts,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolFacts {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub kind: ToolKind,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub exit_code: Option<i32>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolKind {
    Command,
    Edit,
    Read,
    Search,
    Web,
    Agent,
    #[default]
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditData {
    /// Absent only from a machine with an older vibest; then it belongs to the step before it.
    pub tool_call_id: Option<String>,
    pub added: usize,
    pub removed: usize,
    #[serde(default)]
    pub removed_unknown: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionData {
    pub tool_call_id: Option<String>,
    pub session_id: String,
    pub environment_id: Option<String>,
    pub title: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodosData {
    pub tool_call_id: String,
    pub items: Vec<Todo>,
}

#[derive(Debug, Deserialize)]
pub struct Todo {
    pub text: String,
    pub status: TodoStatus,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TodoStatus {
    Pending,
    InProgress,
    Completed,
    Cancelled,
}

#[derive(Debug, Deserialize)]
pub struct NoticeData {
    pub text: String,
}

/// A turn as vibestd counts it: one execution of the session.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnFacts {
    pub execution_id: u64,
    pub allocated_at: i64,
    pub ended_at: Option<i64>,
    pub outcome: Option<TurnOutcome>,
    pub failure: Option<String>,
    #[serde(default)]
    pub files: Vec<FileFacts>,
    #[serde(default)]
    pub commands: CommandFacts,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnOutcome {
    Completed,
    Failed,
    Interrupted,
    Lost,
    NotStarted,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileFacts {
    pub added: usize,
    pub removed: usize,
    #[serde(default)]
    pub removed_unknown: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct CommandFacts {
    pub total: usize,
    pub failed: usize,
}

/// The answer of `experimental.session.queue`, in the order of delivery. Its cursor is not read: the queue is short.
#[derive(Debug, Default, Deserialize)]
pub struct Queue {
    pub data: Vec<Queued>,
}

/// A message of `experimental.session.queue`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Queued {
    pub message_id: u64,
    pub text: String,
    pub sender: Option<Actor>,
}

/// An item of `experimental.session.live`: what the agent is writing that the transcript does not have yet.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Live {
    pub parts: Vec<LivePart>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LivePart {
    Text { text: String },
    Reasoning { text: String },
}

/// The answer of `experimental.session.requests`: what the agent asks and waits for, the first one first.
#[derive(Debug, Default, Deserialize)]
pub struct Requests {
    pub data: Vec<Request>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub request_id: String,
    pub asked: Asked,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Asked {
    /// Whether a tool may run. The detail is what a yes allows: the command, the patch of an edit, or the tool's whole
    /// input as JSON. The facts are what else a yes allows, each a sentence.
    Permission {
        kind: ToolKind,
        title: String,
        detail: String,
        #[serde(default)]
        facts: Vec<String>,
        options: Vec<Offer>,
    },
    Question {
        questions: Vec<Question>,
    },
    /// A plan in Markdown, to go on with or not. The facts are the permissions a yes also gives, each a sentence.
    Plan {
        plan: String,
        #[serde(default)]
        facts: Vec<String>,
        options: Vec<Offer>,
    },
}

/// An answer the harness offers, in its words.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub option_id: String,
    pub label: String,
    pub effect: Effect,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Effect {
    Allow,
    AllowAlways,
    /// Takes the person's words with it; without them the agent stops.
    Deny,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Question {
    pub question: String,
    pub header: Option<String>,
    pub options: Vec<Choice>,
    pub multiple: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Choice {
    pub label: String,
    pub description: Option<String>,
}

/// What `experimental.session.answer` takes.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Answer {
    /// One of the offers, and with a no what the agent should do instead.
    #[serde(rename = "option")]
    Offer { option_id: String, text: Option<String> },
    /// For each question the chosen labels, or the person's own words.
    Choices { choices: Vec<Vec<String>> },
}

/// Puts what the agent is writing at the end of its turn, in the place of what was there before. No parts take it away
/// once the transcript has it.
pub fn set_live(chat: &mut Chat, parts: &[LivePart]) {
    let Some(turn) = chat.turns.last_mut().filter(|turn| turn.ended_at.is_none()) else {
        return;
    };
    turn.items.retain(|item| !item.id().starts_with(LIVE));
    turn.items.extend(parts.iter().enumerate().map(|(at, part)| {
        let id = format!("{LIVE}{at}");
        Arc::new(match part {
            LivePart::Text { text } => Item::Text {
                id,
                text: text.as_str().into(),
            },
            LivePart::Reasoning { text } => Item::Reasoning {
                id,
                text: Some(text.as_str().into()),
            },
        })
    }));
}

/// The lines that went, unless the harness did not say what was there.
fn removed(removed: usize, unknown: bool) -> Option<usize> {
    (!unknown).then_some(removed)
}

/// The chat of a transcript and its queue. A turn holds the messages of one execution; a message vibest did not see
/// starts a turn when the person wrote it.
pub fn chat(transcript: &Transcript, queue: &[Queued]) -> Chat {
    let facts: HashMap<u64, &TurnFacts> = transcript.turns.iter().map(|turn| (turn.execution_id, turn)).collect();
    let mut turns: Vec<Turn> = vec![];
    let mut execution = None;
    for message in &transcript.messages {
        let (time, id) = (message.metadata.time.unwrap_or_default(), message.metadata.execution_id);
        let starts = match id {
            Some(_) => turns.is_empty() || id != execution,
            None => turns.is_empty() || message.role == Role::User,
        };
        if starts {
            turns.push(match id.and_then(|id| facts.get(&id)) {
                Some(facts) => turn_of(facts),
                None => Turn {
                    id: format!("turn-{}", message.id),
                    started_at: time,
                    ended_at: Some(time),
                    outcome: Outcome::Done,
                    error: None,
                    result: TurnResult::default(),
                    items: vec![],
                },
            });
        }
        execution = id;
        let turn = turns.last_mut().expect("a turn was started");
        if id.is_none() {
            turn.ended_at = turn.ended_at.max(Some(time));
        }
        match message.role {
            Role::User => turn.items.push(Arc::new(Item::Message(Message {
                id: message.id.clone(),
                from: sender(message.metadata.sender.as_ref()),
                text: texts(&message.parts).into(),
                sent_at: time,
            }))),
            Role::Assistant => add_parts(turn, &message.id, &message.parts),
        }
    }
    let waiting = queue.iter().map(|queued| Waiting {
        id: queued.message_id.to_string(),
        from: sender(queued.sender.as_ref()),
        text: queued.text.clone(),
    });
    Chat {
        turns,
        waiting: waiting.collect(),
        ..Chat::default()
    }
}

fn turn_of(facts: &TurnFacts) -> Turn {
    let outcome = match facts.outcome {
        None | Some(TurnOutcome::Completed) => Outcome::Done,
        Some(TurnOutcome::Interrupted) => Outcome::Stopped,
        Some(TurnOutcome::Failed | TurnOutcome::Lost | TurnOutcome::NotStarted) => Outcome::Failed,
    };
    Turn {
        id: format!("turn-{}", facts.execution_id),
        started_at: facts.allocated_at,
        ended_at: facts.ended_at,
        outcome,
        error: facts.failure.clone(),
        result: TurnResult {
            files: facts.files.len(),
            added: facts.files.iter().map(|file| file.added).sum(),
            removed: facts
                .files
                .iter()
                .map(|file| removed(file.removed, file.removed_unknown))
                .sum(),
            commands: facts.commands.total,
            failed: facts.commands.failed,
        },
        items: vec![],
    }
}

fn sender(actor: Option<&Actor>) -> Sender {
    match actor {
        None | Some(Actor::Person) => Sender::Person,
        Some(Actor::Session {
            environment_id,
            session_id,
            agent,
            title,
        }) => Sender::Session {
            environment_id: environment_id.clone(),
            session_id: session_id.clone(),
            title: title.clone().or_else(|| agent.clone()).unwrap_or_default(),
        },
        Some(Actor::Plugin { plugin }) => Sender::System { name: plugin.clone() },
        Some(Actor::Vibest) => Sender::System { name: "Vibest".into() },
        Some(Actor::Unresolved {
            session_id,
            agent,
            title,
        }) => Sender::System {
            name: title
                .clone()
                .or_else(|| agent.clone())
                .unwrap_or_else(|| session_id.clone()),
        },
    }
}

fn texts(parts: &[Part]) -> String {
    let texts = parts.iter().filter_map(|part| match part {
        Part::Text { text } => Some(text.as_str()),
        _ => None,
    });
    texts.collect::<Vec<_>>().join("\n\n")
}

/// The parts of an answer, as items of its turn. The facts that follow a step go into that step.
fn add_parts(turn: &mut Turn, message: &str, parts: &[Part]) {
    let running = turn.ended_at.is_none();
    for (at, part) in parts.iter().enumerate() {
        let id = format!("{message}/{at}");
        let item = match part {
            Part::Text { text } => Item::Text {
                id,
                text: text.as_str().into(),
            },
            Part::Reasoning { text } => Item::Reasoning {
                id,
                text: (!text.is_empty()).then(|| text.as_str().into()),
            },
            Part::Notice { data } | Part::Background { data } => Item::Note {
                id,
                text: data.text.clone(),
            },
            Part::Tool {
                tool_call_id,
                input,
                state,
                output,
                error_text,
                call_provider_metadata: ToolMetadata { vibest },
            } => Item::Step(Step {
                id: tool_call_id.clone(),
                state: match state {
                    ToolState::InputAvailable if running => StepState::Running,
                    ToolState::InputAvailable => StepState::Stopped,
                    ToolState::OutputAvailable => StepState::Done,
                    ToolState::OutputError => StepState::Failed,
                },
                started_at: vibest.started_at,
                ended_at: vibest.ended_at,
                detail: match (output, error_text) {
                    (_, Some(error)) => Some(error.as_str().into()),
                    (Some(Value::String(output)), _) => Some(output.as_str().into()),
                    (Some(Value::Null) | None, _) => None,
                    (Some(output), _) => Some(output.to_string().into()),
                },
                kind: step_kind(vibest, input),
            }),
            Part::Edit { data } => {
                change_step(turn, data.tool_call_id.as_deref(), |kind| {
                    if let StepKind::Edit {
                        added, removed: before, ..
                    } = kind
                    {
                        *added += data.added;
                        *before = before
                            .zip(removed(data.removed, data.removed_unknown))
                            .map(|(a, b)| a + b);
                    }
                });
                continue;
            }
            Part::Session { data } => {
                change_step(turn, data.tool_call_id.as_deref(), |kind| {
                    *kind = StepKind::Agent {
                        environment_id: data.environment_id.clone().unwrap_or_default(),
                        session_id: data.session_id.clone(),
                        title: data.title.clone().unwrap_or_default(),
                    }
                });
                continue;
            }
            Part::Todos { data } => {
                let tasks = data.items.iter().map(|todo| ChatTask {
                    text: todo.text.clone(),
                    state: match todo.status {
                        TodoStatus::Pending => TaskState::Open,
                        TodoStatus::InProgress => TaskState::Doing,
                        TodoStatus::Completed => TaskState::Done,
                        TodoStatus::Cancelled => TaskState::Dropped,
                    },
                });
                let tasks = tasks.collect();
                change_step(turn, Some(&data.tool_call_id), |kind| *kind = StepKind::Tasks { tasks });
                continue;
            }
            Part::Other => continue,
        };
        turn.items.push(Arc::new(item));
    }
}

fn step_kind(facts: &ToolFacts, input: &Value) -> StepKind {
    let title = facts.title.clone();
    match facts.kind {
        ToolKind::Command => StepKind::Command {
            command: input["command"].as_str().map_or(title, str::to_string),
            folder: input["folder"].as_str().map(str::to_string),
            exit_code: facts.exit_code,
        },
        ToolKind::Edit => StepKind::Edit {
            path: title,
            added: 0,
            removed: Some(0),
        },
        ToolKind::Read => StepKind::Read { path: title },
        ToolKind::Search => StepKind::Search { pattern: title },
        ToolKind::Web => StepKind::Web { target: title },
        ToolKind::Agent | ToolKind::Other => StepKind::Other { title },
    }
}

/// Changes the step with this id, or the last step.
fn change_step(turn: &mut Turn, id: Option<&str>, change: impl FnOnce(&mut StepKind)) {
    let mut steps = turn
        .items
        .iter_mut()
        .rev()
        .filter(|item| matches!(***item, Item::Step(_)));
    let item = steps.find(|item| id.is_none_or(|id| item.id() == id));
    if let Some(Item::Step(step)) = item.map(Arc::make_mut) {
        change(&mut step.kind);
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_transcript_makes_turns_whose_steps_carry_the_facts_after_them() {
        let tool = |id: &str, kind: &str, state: &str| {
            json!({ "type": "dynamic-tool", "toolCallId": id, "state": state, "errorText": "exit 1",
                "callProviderMetadata": { "vibest": { "title": "a.rs", "kind": kind, "exitCode": 1 } } })
        };
        let transcript = json!({
            "messages": [
                { "id": "m0", "role": "user", "metadata": { "time": 5 }, "parts": [{ "type": "text", "text": "Before" }] },
                { "id": "m1", "role": "user", "metadata": { "executionId": 1, "sender": { "type": "vibest" } },
                  "parts": [{ "type": "text", "text": "Go" }] },
                { "id": "a1", "role": "assistant", "metadata": { "executionId": 1 }, "parts": [
                    tool("s1", "edit", "output-available"),
                    { "type": "data-vibest-edit", "data": { "toolCallId": "s1", "path": "a.rs", "added": 3, "removed": 1 } },
                    tool("s2", "command", "output-error"),
                    { "type": "data-vibest-future" },
                ] },
            ],
            "turns": [{ "executionId": 1, "allocatedAt": 10, "endedAt": null, "outcome": null, "failure": null,
                "files": [{ "path": "a.rs", "added": 3, "removed": 1 }, { "path": "b.rs", "added": 9, "removed": 0, "removedUnknown": true }],
                "commands": { "total": 1, "failed": 1 } }],
        });
        let queue = json!({ "data": [{ "messageId": 7, "text": "Next", "files": [], "delivery": "queue" }] });
        let chat = chat(
            &serde_json::from_value(transcript).unwrap(),
            &serde_json::from_value::<Queue>(queue).unwrap().data,
        );
        assert_eq!(chat.turns.len(), 2);
        assert_eq!(chat.turns[0].ended_at, Some(5));
        let turn = &chat.turns[1];
        assert!(chat.working() && turn.result.files == 2 && turn.result.failed == 1);
        assert_eq!(turn.result.removed, None, "a file whose earlier lines nobody knows");
        assert!(matches!(
            &*turn.items[0],
            Item::Message(Message {
                from: Sender::System { .. },
                ..
            })
        ));
        assert!(matches!(
            &*turn.items[1],
            Item::Step(Step {
                kind: StepKind::Edit {
                    added: 3,
                    removed: Some(1),
                    ..
                },
                ..
            })
        ));
        let Item::Step(failed) = &*turn.items[2] else {
            panic!("{:?}", turn.items[2])
        };
        assert_eq!(
            (failed.state, failed.detail.as_deref()),
            (StepState::Failed, Some("exit 1"))
        );
        assert!(matches!(failed.kind, StepKind::Command { exit_code: Some(1), .. }));
        assert_eq!(turn.items.len(), 3);
        assert_eq!(chat.waiting[0].id, "7");
    }

    #[test]
    fn live_text_takes_the_place_of_the_last_until_the_transcript_has_it() {
        let transcript = json!({
            "messages": [{ "id": "m1", "role": "user", "metadata": { "executionId": 1 }, "parts": [] }],
            "turns": [{ "executionId": 1, "allocatedAt": 10, "endedAt": null }],
        });
        let mut chat = chat(&serde_json::from_value(transcript).unwrap(), &[]);
        let live = |value| serde_json::from_value::<Live>(value).unwrap().parts;
        let keys = |chat: &Chat| -> Vec<String> { chat.turns[0].items.iter().map(|item| item.id().into()).collect() };
        set_live(
            &mut chat,
            &live(json!({ "parts": [{ "type": "reasoning", "text": "Hm" }] })),
        );
        set_live(
            &mut chat,
            &live(json!({ "parts": [{ "type": "reasoning", "text": "Hmm" }, { "type": "text", "text": "Do" }] })),
        );
        assert_eq!(keys(&chat), ["m1", "live/0", "live/1"]);
        set_live(&mut chat, &[]);
        assert_eq!(keys(&chat), ["m1"]);
    }
}

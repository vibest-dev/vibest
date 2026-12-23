//! A conversation in the form vibestd answers it (`experimental.session.transcript`), and the chat the view draws from it.
//! vibestd says what a turn, a step and its kind are; this only puts them in the view's order.

use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use vibest_api::types::{
    SessionQueuedMessage, SessionQueuedMessageSender as QueuedSender, SessionTranscript,
    SessionTranscriptLivePartsItem, SessionTranscriptLivePartsItemType as LiveKind, SessionTranscriptPart as Part,
    SessionTranscriptPartDataVibestNoticeDataKind as NoticeKind,
    SessionTranscriptPartDataVibestTodosDataItemsItemStatus as TodoStatus, SessionTranscriptTurn,
    SessionTranscriptTurnEndedAt, SessionTranscriptTurnOutcome as TurnOutcome, VibestUiMessage,
    VibestUiMessageMetadataSender as MessageSender, VibestUiMessageRole as Role,
};

use crate::chat::{
    Chat, ChatTask, Item, Message, Outcome, Sender, Step, StepKind, StepState, TaskState, Turn, TurnResult, Waiting,
};
use crate::model::millis;

/// The start of the ids of what the agent is writing.
const LIVE: &str = "live/";
/// What stands between the paragraphs of a message, and between the messages that went in together.
const PARAGRAPH: &str = "\n\n";

// ponytail: the requests are written out here until the client reads them from vibestd (the next step of I-592); then
// the generated types take their place.

/// What a step does, as vibestd tells it.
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
pub fn set_live(chat: &mut Chat, parts: &[SessionTranscriptLivePartsItem]) {
    let Some(turn) = chat.turns.last_mut().filter(|turn| turn.ended_at.is_none()) else {
        return;
    };
    turn.items.retain(|item| !item.id().starts_with(LIVE));
    turn.items.extend(parts.iter().enumerate().map(|(at, part)| {
        let id = format!("{LIVE}{at}");
        let text = part.text.as_str().into();
        Arc::new(match part.type_ {
            LiveKind::Text => Item::Text { id, text },
            LiveKind::Reasoning => Item::Reasoning { id, text: Some(text) },
        })
    }));
}

/// Whether vibestd cannot read the conversation: then its one message has one notice that says so.
pub fn unsupported(page: &SessionTranscript) -> bool {
    let [message] = page.messages.as_slice() else {
        return false;
    };
    matches!(message.parts.as_slice(), [Part::DataVibestNotice(notice)] if matches!(notice.data.kind, NoticeKind::Unsupported))
}

/// The lines that went, unless the harness did not say what was there.
fn removed(removed: i64, unknown: Option<bool>) -> Option<usize> {
    (unknown != Some(true)).then_some(removed as usize)
}

/// A time vibestd sends, in milliseconds.
fn at(time: &impl Serialize) -> i64 {
    millis(time) as i64
}

/// The text of a literal vibestd sends, such as a step's kind.
fn literal(value: &impl Serialize) -> String {
    let value = serde_json::to_value(value).unwrap_or_default();
    value.as_str().unwrap_or_default().to_string()
}

/// The chat of a conversation and its queue. A turn holds the messages of one execution; a message vibest did not see
/// starts a turn when the person wrote it.
pub fn chat(messages: &[VibestUiMessage], turns: &[SessionTranscriptTurn], queue: &[SessionQueuedMessage]) -> Chat {
    let facts: HashMap<i64, &SessionTranscriptTurn> = turns.iter().map(|turn| (turn.execution_id, turn)).collect();
    let mut turns: Vec<Turn> = vec![];
    let mut execution = None;
    for message in messages {
        let metadata = &message.metadata;
        let (time, id) = (metadata.time.as_ref().map_or(0, at), metadata.execution_id);
        let starts = match id {
            Some(_) => turns.is_empty() || id != execution,
            None => turns.is_empty() || matches!(message.role, Role::User),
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
                from: sender(metadata.sender.as_ref()),
                text: texts(&message.parts).into(),
                sent_at: time,
                sending: false,
            }))),
            Role::Assistant => add_parts(turn, &message.id, &message.parts),
        }
    }
    let waiting = queue.iter().map(|queued| Waiting {
        id: queued.message_id.to_string(),
        from: queued_sender(queued.sender.as_ref()),
        text: match queued.text.is_empty() {
            true => queued.files.join(", "),
            false => queued.text.clone(),
        },
    });
    Chat {
        turns,
        waiting: waiting.collect(),
        ..Chat::default()
    }
}

fn turn_of(facts: &SessionTranscriptTurn) -> Turn {
    let outcome = match facts.outcome {
        None | Some(TurnOutcome::Completed) => Outcome::Done,
        Some(TurnOutcome::Interrupted) => Outcome::Stopped,
        Some(TurnOutcome::Failed | TurnOutcome::Lost | TurnOutcome::NotStarted) => Outcome::Failed,
    };
    let files = &facts.files;
    Turn {
        id: format!("turn-{}", facts.execution_id),
        started_at: at(&facts.allocated_at),
        ended_at: match &facts.ended_at {
            SessionTranscriptTurnEndedAt::Null => None,
            ended_at => Some(at(ended_at)),
        },
        outcome,
        error: facts.failure.clone(),
        result: TurnResult {
            files: files.len(),
            added: files.iter().map(|file| file.added as usize).sum(),
            removed: files
                .iter()
                .map(|file| removed(file.removed, file.removed_unknown))
                .sum(),
            commands: facts.commands.total as usize,
            failed: facts.commands.failed as usize,
        },
        items: vec![],
    }
}

/// Who sent a message: vibestd says it the same way in the transcript and in the queue.
macro_rules! sender {
    ($name:ident, $sender:ident) => {
        fn $name(sender: Option<&$sender>) -> Sender {
            match sender {
                None | Some($sender::User(_)) => Sender::Person,
                Some($sender::Session(session)) => Sender::Session {
                    environment_id: session.environment_id.to_string(),
                    session_id: session.session_id.to_string(),
                    title: session
                        .title
                        .clone()
                        .or_else(|| session.agent.clone())
                        .unwrap_or_default(),
                },
                Some($sender::Plugin(plugin)) => Sender::System {
                    name: plugin.plugin.to_string(),
                },
                Some($sender::Vibest(_)) => Sender::System {
                    name: "Vibest".into(),
                },
                Some($sender::Unresolved(agent)) => Sender::System {
                    name: (agent.title.clone().or_else(|| agent.agent.clone()))
                        .unwrap_or_else(|| agent.session_id.clone()),
                },
            }
        }
    };
}

sender!(sender, MessageSender);
sender!(queued_sender, QueuedSender);

/// Drops the texts sent from here that arrived in these messages. A message of the person holds the paragraphs of one
/// in order, perhaps with more around them: the paths of its files, or the messages it went in with.
pub fn drop_arrived<'a, T>(
    sent: &mut Vec<T>,
    text: impl Fn(&T) -> &str,
    arrived: impl IntoIterator<Item = &'a VibestUiMessage>,
) {
    let said = arrived.into_iter().filter(|message| matches!(message.role, Role::User));
    let mut said: Vec<Vec<Option<&str>>> = said
        .map(|message| texts(&message.parts).split(PARAGRAPH).map(Some).collect())
        .collect();
    sent.retain(|sent| {
        let wanted: Vec<_> = text(sent).split(PARAGRAPH).map(Some).collect();
        for paragraphs in &mut said {
            let found = paragraphs
                .windows(wanted.len())
                .position(|run| run == wanted.as_slice());
            if let Some(at) = found {
                paragraphs[at..at + wanted.len()].fill(None);
                return false;
            }
        }
        true
    });
}

fn texts(parts: &[Part]) -> String {
    let texts = parts.iter().filter_map(|part| match part {
        Part::Text(text) => Some(text.text.as_str()),
        _ => None,
    });
    texts.collect::<Vec<_>>().join(PARAGRAPH)
}

/// The step of a tool part, whose three states are three types.
macro_rules! step {
    ($part:expr, $state:expr, $detail:expr) => {{
        let facts = &$part.call_provider_metadata.vibest;
        Item::Step(Step {
            id: $part.tool_call_id.clone(),
            state: $state,
            started_at: facts.started_at.as_ref().map(at),
            ended_at: facts.ended_at.as_ref().map(at),
            detail: $detail,
            kind: step_kind(&literal(&facts.kind), &facts.title, facts.exit_code, &$part.input),
        })
    }};
}

/// The parts of an answer, as items of its turn. The facts that follow a step go into that step.
fn add_parts(turn: &mut Turn, message: &str, parts: &[Part]) {
    let running = turn.ended_at.is_none();
    for (at, part) in parts.iter().enumerate() {
        let id = format!("{message}/{at}");
        let item = match part {
            Part::Text(text) => Item::Text {
                id,
                text: text.text.as_str().into(),
            },
            Part::Reasoning(reasoning) => Item::Reasoning {
                id,
                text: (!reasoning.text.is_empty()).then(|| reasoning.text.as_str().into()),
            },
            Part::DataVibestNotice(notice) => Item::Note {
                id,
                text: notice.data.text.clone(),
            },
            Part::DataVibestBackground(ended) => Item::Note {
                id,
                text: ended.data.text.clone(),
            },
            Part::DynamicTool(step) => step!(
                step,
                if running {
                    StepState::Running
                } else {
                    StepState::Stopped
                },
                None
            ),
            Part::DynamicTool3(step) => step!(
                step,
                StepState::Done,
                match &step.output {
                    Value::String(output) => Some(output.as_str().into()),
                    Value::Null => None,
                    output => Some(output.to_string().into()),
                }
            ),
            Part::DynamicTool4(step) => step!(step, StepState::Failed, Some(step.error_text.as_str().into())),
            Part::DataVibestEdit(edit) => {
                let data = &edit.data;
                change_step(turn, data.tool_call_id.as_deref(), |kind| {
                    if let StepKind::Edit {
                        added, removed: before, ..
                    } = kind
                    {
                        *added += data.added as usize;
                        *before = before
                            .zip(removed(data.removed, data.removed_unknown))
                            .map(|(a, b)| a + b);
                    }
                });
                continue;
            }
            Part::DataVibestSession(session) => {
                let data = &session.data;
                change_step(turn, data.tool_call_id.as_deref(), |kind| {
                    *kind = StepKind::Agent {
                        environment_id: data.environment_id.clone().unwrap_or_default(),
                        session_id: data.session_id.clone(),
                        title: data.title.clone().unwrap_or_default(),
                    }
                });
                continue;
            }
            Part::DataVibestTodos(todos) => {
                let tasks = todos.data.items.iter().map(|todo| ChatTask {
                    text: todo.text.clone(),
                    state: match todo.status {
                        TodoStatus::Pending => TaskState::Open,
                        TodoStatus::InProgress => TaskState::Doing,
                        TodoStatus::Completed => TaskState::Done,
                        TodoStatus::Cancelled => TaskState::Dropped,
                    },
                });
                let tasks = tasks.collect();
                change_step(turn, Some(&todos.data.tool_call_id), |kind| {
                    *kind = StepKind::Tasks { tasks }
                });
                continue;
            }
            Part::File(_) => continue,
        };
        turn.items.push(Arc::new(item));
    }
}

fn step_kind(kind: &str, title: &str, exit_code: Option<i64>, input: &Value) -> StepKind {
    let title = title.to_string();
    match kind {
        "command" => StepKind::Command {
            command: input["command"].as_str().map_or(title, str::to_string),
            folder: input["folder"].as_str().map(str::to_string),
            exit_code: exit_code.map(|code| code as i32),
        },
        "edit" => StepKind::Edit {
            path: title,
            added: 0,
            removed: Some(0),
        },
        "read" => StepKind::Read { path: title },
        "search" => StepKind::Search { pattern: title },
        "web" => StepKind::Web { target: title },
        _ => StepKind::Other { title },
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

/// Parts and pages written as vibestd answers them, for tests.
#[cfg(test)]
pub(crate) mod sample {
    use serde_json::{Value, json};
    use vibest_api::types::SessionTranscript;

    /// A step in this state: `input-available`, `output-available` or `output-error`.
    pub fn tool(id: &str, kind: &str, title: &str, state: &str) -> Value {
        let mut tool = json!({ "type": "dynamic-tool", "toolName": "tool", "toolCallId": id, "state": state, "input": {},
            "callProviderMetadata": { "vibest": { "ref": id, "size": 1, "title": title, "kind": kind, "exitCode": 1 } } });
        match state {
            "output-available" => tool["output"] = json!(""),
            "output-error" => tool["errorText"] = json!("exit 1"),
            _ => {}
        }
        tool
    }

    pub fn reasoning(text: &str) -> Value {
        json!({ "type": "reasoning", "text": text, "providerMetadata": { "vibest": { "ref": "r", "size": 1 } } })
    }

    pub fn message(id: &str, role: &str, metadata: Value, parts: Value) -> Value {
        let mut metadata = metadata;
        metadata["harness"] = json!("claude");
        json!({ "id": id, "role": role, "metadata": metadata, "parts": parts })
    }

    /// A turn of vibest's, with no files and no commands unless they are added.
    pub fn turn(execution: i64, allocated: i64, ended: Option<i64>) -> Value {
        json!({ "executionId": execution, "allocatedAt": allocated, "endedAt": ended, "outcome": null, "failure": null,
            "files": [], "commands": { "total": 0, "failed": 0 } })
    }

    pub fn page(messages: Value, turns: Value) -> SessionTranscript {
        let page = json!({ "messages": messages, "turns": turns, "cursor": { "before": null, "after": null }, "replaced": false });
        serde_json::from_value(page).unwrap()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use vibest_api::types::{SessionQueue, SessionTranscriptLive};

    use super::sample::{message, page, tool, turn};
    use super::*;

    #[test]
    fn a_transcript_makes_turns_whose_steps_carry_the_facts_after_them() {
        let mut facts = turn(1, 10, None);
        facts["files"] = json!([{ "path": "a.rs", "added": 3, "removed": 1 }, { "path": "b.rs", "added": 9, "removed": 0, "removedUnknown": true }]);
        facts["commands"] = json!({ "total": 1, "failed": 1 });
        let transcript = page(
            json!([
                message(
                    "m0",
                    "user",
                    json!({ "time": 5 }),
                    json!([{ "type": "text", "text": "Before" }])
                ),
                message(
                    "m1",
                    "user",
                    json!({ "executionId": 1, "sender": { "type": "vibest" } }),
                    json!([{ "type": "text", "text": "Go" }])
                ),
                message(
                    "a1",
                    "assistant",
                    json!({ "executionId": 1 }),
                    json!([
                        tool("s1", "edit", "a.rs", "output-available"),
                        { "type": "data-vibest-edit", "data": { "toolCallId": "s1", "path": "a.rs", "added": 3, "removed": 1 } },
                        tool("s2", "command", "cargo test", "output-error"),
                    ])
                ),
            ]),
            json!([facts]),
        );
        let queue = json!({ "data": [{ "messageId": 7, "text": "Next", "files": [], "delivery": "queue" }], "cursor": { "next": null } });
        let queue = serde_json::from_value::<SessionQueue>(queue).unwrap();
        let chat = chat(&transcript.messages, &transcript.turns, &queue.data);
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
    fn a_conversation_vibestd_cannot_read_says_so_in_its_one_notice() {
        let notice = |kind: &str| {
            let notice = json!([{ "type": "data-vibest-notice", "data": { "kind": kind, "text": "No" } }]);
            page(
                json!([message("unsupported", "assistant", json!({}), notice)]),
                json!([]),
            )
        };
        assert!(unsupported(&notice("unsupported")));
        assert!(!unsupported(&notice("compacted")));
    }

    #[test]
    fn live_text_takes_the_place_of_the_last_until_the_transcript_has_it() {
        let transcript = page(
            json!([message("m1", "user", json!({ "executionId": 1 }), json!([]))]),
            json!([turn(1, 10, None)]),
        );
        let mut chat = chat(&transcript.messages, &transcript.turns, &[]);
        let live = |value| serde_json::from_value::<SessionTranscriptLive>(value).unwrap().parts;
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

    #[test]
    fn a_text_sent_from_here_goes_when_a_message_of_the_person_holds_it() {
        let parts = json!([{ "type": "text", "text": "Run it\n\nThen tell me\n\nfiles/shot.png" }]);
        let together = message("m1", "user", json!({}), parts);
        let arrived: Vec<VibestUiMessage> = serde_json::from_value(json!([together])).unwrap();
        let mut sent = vec!["Then tell me", "Run it", "Not yet"];
        drop_arrived(&mut sent, |text| *text, &arrived);
        assert_eq!(sent, ["Not yet"]);
    }
}

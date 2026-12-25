//! The conversation of a session as it was read from vibestd (`experimental.session.transcript`), and how each page of it
//! goes into what is there. What a message, a step and a turn are, vibestd says. What is decided here: where a message
//! shows that was sent just now, what the line of work says, and which sessions show their conversation.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use vibest_api::TranscriptQuery;
use vibest_api::types::{
    SessionInboxMessage, SessionInboxMessageFilesItem, SessionInboxMessageFilesItemProviderMetadata,
    SessionInboxMessageFilesItemProviderMetadataVibest, SessionInboxMessageFilesItemType, SessionRequest,
    SessionTranscript, SessionTranscriptPart as Part, SessionTranscriptPartDataVibestNoticeDataKind,
    SessionTranscriptPartFile, SessionTranscriptPartFileProviderMetadata,
    SessionTranscriptPartFileProviderMetadataVibest, SessionTranscriptPartFileType, SessionTranscriptPartText,
    SessionTranscriptPartTextType, SessionTranscriptTurn, VibestUiMessage, VibestUiMessageMetadata,
    VibestUiMessageRole as Role,
};

use crate::composer::{Attached, Letter};
use crate::model::{AgentStatus, millis};

/// So many sessions keep that they show their conversation.
const VIEWS: usize = 200;
/// The ids of messages that no page has yet begin with this.
pub const SENT: &str = "sent:";

/// The sessions that show their conversation, by the key of a pane, the last chosen one last. All others show their
/// terminal.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Views(Vec<String>);

impl Views {
    pub fn is_chat(&self, pane: &str) -> bool {
        self.0.iter().any(|each| each == pane)
    }

    pub fn show(&mut self, pane: &str, is_chat: bool) {
        self.0.retain(|each| each != pane);
        if is_chat {
            self.0.push(pane.into());
        }
        self.0.drain(..self.0.len().saturating_sub(VIEWS));
    }
}

/// What the line at the end of a conversation says of the agent.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Doing {
    /// Since this time, when it is known.
    Works { since: Option<i64> },
    /// It asked something that can be answered here.
    Asks,
    /// It asked something that only its terminal shows.
    WaitsInTerminal,
}

impl Doing {
    /// `agent` is the name of its harness.
    pub fn words(self, agent: &str, now: i64) -> String {
        match self {
            Self::Works { since: Some(since) } => format!("Working · {}", duration(now - since)),
            Self::Works { since: None } => "Working".into(),
            Self::Asks => "Waits for your answer".into(),
            Self::WaitsInTerminal => format!("{agent} waits for you in its terminal"),
        }
    }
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

/// A message that was sent from here, until a page has it.
#[derive(Clone, Debug, PartialEq)]
struct Sent {
    /// Below zero, unlike the numbers that vibestd gives.
    id: i64,
    letter: Letter,
    at: i64,
    /// The agent rested: it shows in the conversation, for nothing is before it.
    is_said: bool,
    way: Way,
}

/// Names a file of a message that was sent from here, for who draws it.
fn file_ref(message_id: i64, at: usize) -> String {
    format!("{SENT}{}:{at}", -message_id)
}

fn media_type(file: &Attached) -> String {
    file.picture().unwrap_or("application/octet-stream").into()
}

/// How far a message is.
#[derive(Clone, Debug, PartialEq)]
enum Way {
    /// On its way to vibestd.
    Sending,
    /// vibestd has it.
    There,
    /// vibestd had it when the page was asked for that comes next.
    Asked,
    /// vibestd did not take it, and says why.
    Failed(String),
}

impl Sent {
    fn message(&self) -> VibestUiMessage {
        let words = Some(&self.letter.text).filter(|text| !text.is_empty()).map(|text| {
            Part::Text(SessionTranscriptPartText {
                text: text.clone(),
                type_: SessionTranscriptPartTextType::Text,
            })
        });
        let files = self.letter.files.iter().enumerate().map(|(at, file)| {
            let vibest = SessionTranscriptPartFileProviderMetadataVibest {
                ref_: file_ref(self.id, at),
                size: file.bytes.len() as i64,
            };
            Part::File(SessionTranscriptPartFile {
                filename: Some(file.name.clone()),
                media_type: media_type(file),
                provider_metadata: SessionTranscriptPartFileProviderMetadata { vibest },
                type_: SessionTranscriptPartFileType::File,
                url: String::new(),
            })
        });
        VibestUiMessage {
            id: format!("{SENT}{}", -self.id),
            role: Role::User,
            metadata: VibestUiMessageMetadata {
                harness: String::new(),
                time: Some((self.at as f64).into()),
                execution_id: None,
                delivered: vec![],
            },
            parts: words.into_iter().chain(files).collect(),
        }
    }

    fn waiting(&self) -> SessionInboxMessage {
        let files = self.letter.files.iter().enumerate().map(|(at, file)| {
            let vibest = SessionInboxMessageFilesItemProviderMetadataVibest {
                ref_: file_ref(self.id, at),
                size: file.bytes.len() as i64,
            };
            SessionInboxMessageFilesItem {
                filename: Some(file.name.clone()),
                media_type: media_type(file),
                provider_metadata: SessionInboxMessageFilesItemProviderMetadata { vibest },
                type_: SessionInboxMessageFilesItemType::File,
                url: String::new(),
            }
        });
        SessionInboxMessage {
            message_id: self.id,
            text: self.letter.text.clone(),
            files: files.collect(),
            delivery: None,
            sender: None,
            failed: match &self.way {
                Way::Failed(why) => Some(why.clone()),
                _ => None,
            },
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Chat {
    /// The oldest first, what was sent just now at the end.
    pub messages: Vec<VibestUiMessage>,
    /// The turns of these messages, as far as vibestd knows them.
    pub turns: Vec<SessionTranscriptTurn>,
    /// What the agent has not taken yet, the next one first.
    pub waiting: Vec<SessionInboxMessage>,
    /// What the agent asks now, the oldest first.
    pub requests: Vec<SessionRequest>,
    /// Why the conversation cannot be read.
    pub unread: Option<String>,
    /// Goes up when the messages and turns may be other ones.
    version: u64,
    /// Where the older messages end; None when there are none.
    before: Option<String>,
    /// Where the newer messages begin; None before the first page.
    after: Option<String>,
    /// What waits as the last page says; None from a vibestd that does not say it.
    queued: Option<Vec<SessionInboxMessage>>,
    sent: Vec<Sent>,
    /// How many were sent, for their numbers.
    count: i64,
    /// The messages that vibestd has and that go back into the field.
    taken_back: Vec<i64>,
    /// Whether vibestd was heard on what the agent asks.
    knows_requests: bool,
}

impl Chat {
    /// Stays the same as long as the messages and turns do.
    pub fn version(&self) -> u64 {
        self.version
    }

    pub fn has_older(&self) -> bool {
        self.before.is_some()
    }

    /// What to ask for the messages that came or changed since the last page.
    pub fn newer(&self) -> TranscriptQuery {
        match &self.after {
            Some(after) => TranscriptQuery::After(after.clone()),
            None => TranscriptQuery::First,
        }
    }

    /// What to ask for the page before the first message.
    pub fn older(&self) -> Option<TranscriptQuery> {
        self.before.clone().map(TranscriptQuery::Before)
    }

    /// A step by its `ref`.
    pub fn step(&self, part: &str) -> Option<&Part> {
        let mut parts = self.messages.iter().rev().flat_map(|message| &message.parts);
        parts.find(|each| step_ref(each) == Some(part))
    }

    /// A file of a message that was sent from here and that vibestd does not show yet, by its `ref`.
    pub fn sent_file(&self, part: &str) -> Option<&Arc<[u8]>> {
        self.sent.iter().find_map(|sent| {
            let mut files = sent.letter.files.iter().enumerate();
            files.find_map(|(at, file)| (file_ref(sent.id, at) == part).then_some(&file.bytes))
        })
    }

    /// What the agent does, for the line at the end.
    pub fn doing(&self, status: AgentStatus) -> Option<Doing> {
        match status {
            AgentStatus::Working => Some(Doing::Works { since: self.began() }),
            AgentStatus::Blocked if !self.requests.is_empty() => Some(Doing::Asks),
            AgentStatus::Blocked if self.knows_requests => Some(Doing::WaitsInTerminal),
            _ => None,
        }
    }

    /// When the turn began that goes on: vibestd says it, else the last message of the person does.
    fn began(&self) -> Option<i64> {
        let turn = self.turns.last().filter(|turn| turn.ended_at.is_none());
        let asked = || {
            let mut messages = self.messages.iter().rev();
            messages
                .find(|message| message.role == Role::User)?
                .metadata
                .time
                .as_ref()
                .map(|time| millis(time) as i64)
        };
        turn.map(|turn| turn.allocated_at).or_else(asked)
    }

    /// Keeps what the agent asks; None when vibestd cannot say it.
    pub fn take_requests(&mut self, requests: Option<Vec<SessionRequest>>) {
        self.knows_requests = true;
        self.requests = requests.unwrap_or_default();
    }

    /// Shows a message that is sent now, and gives its number: in the conversation when the agent rests, else with what
    /// waits.
    pub fn send(&mut self, letter: Letter, now: i64, rests: bool) -> i64 {
        self.count += 1;
        self.sent.push(Sent {
            id: -self.count,
            letter,
            at: now,
            is_said: rests,
            way: Way::Sending,
        });
        self.arrange();
        -self.count
    }

    /// vibestd took the message with this number, or says why not.
    pub fn sent(&mut self, id: i64, answer: Result<(), String>) {
        if let Some(sent) = self.sent.iter_mut().find(|sent| sent.id == id) {
            sent.way = answer.map_or_else(Way::Failed, |()| Way::There);
        }
        self.arrange();
    }

    /// A page is asked for now: it has every message that vibestd took by then.
    pub fn ask(&mut self) {
        for sent in self.sent.iter_mut().filter(|sent| sent.way == Way::There) {
            sent.way = Way::Asked;
        }
    }

    /// The agent has nothing left to do. A vibestd that does not say what waits has nothing more to say of what was sent.
    pub fn rest(&mut self) {
        if self.queued.is_none() {
            self.sent.retain(|sent| sent.way != Way::Asked);
            self.arrange();
        }
    }

    /// Takes a message that vibestd did not take back, for the field; None for one that vibestd has.
    pub fn take_back(&mut self, message_id: i64) -> Option<Letter> {
        let at = self.sent.iter().position(|sent| sent.id == message_id)?;
        let sent = self.sent.remove(at);
        self.arrange();
        Some(sent.letter)
    }

    /// Shows a message that waits no more, also while a page still has it, or shows it again.
    pub fn hide(&mut self, message_id: i64, is_hidden: bool) {
        self.taken_back.retain(|id| *id != message_id);
        if is_hidden {
            self.taken_back.push(message_id);
        }
        self.arrange();
    }

    /// Puts the page that vibestd answered to `query` in its place.
    pub fn take(&mut self, query: &TranscriptQuery, page: SessionTranscript) {
        if matches!(query, TranscriptQuery::Before(_)) {
            return self.add_older(page);
        }
        self.messages.retain(|message| !message.id.starts_with(SENT));
        let known = |new: &VibestUiMessage| self.messages.iter().any(|message| message.id == new.id);
        let said: Vec<String> = page
            .messages
            .iter()
            .filter(|new| !known(new))
            .filter_map(said)
            .collect();
        self.queued.clone_from(&page.waiting);
        self.settle(&said);
        if matches!(query, TranscriptQuery::After(_)) && !page.replaced {
            self.add_newer(page);
        } else {
            self.unread = unsupported(&page);
            self.messages = if self.unread.is_some() { vec![] } else { page.messages };
            self.turns = page.turns;
            self.before = page.cursor.before;
            self.after = page.cursor.after;
        }
        self.arrange();
    }

    /// Lets go of what was sent from here and the page has.
    fn settle(&mut self, said: &[String]) {
        let queued = self.queued.as_ref();
        self.sent.retain(|sent| match queued {
            _ if sent.way != Way::Asked => true,
            // What the agent takes next stays where it was said.
            Some(queued) => {
                sent.is_said
                    && queued
                        .iter()
                        .any(|each| each.failed.is_none() && each.text == sent.letter.text)
            }
            None => !said.iter().any(|said| said.contains(sent.letter.text.trim())),
        });
    }

    /// Shows what was sent from here at the end of the conversation, or with what waits.
    fn arrange(&mut self) {
        self.version += 1;
        self.messages.retain(|message| !message.id.starts_with(SENT));
        let mut waiting = self.queued.clone().unwrap_or_default();
        waiting.retain(|each| !self.taken_back.contains(&each.message_id));
        for sent in &self.sent {
            if sent.is_said && !matches!(sent.way, Way::Failed(_)) {
                waiting.retain(|each| each.failed.is_some() || each.text != sent.letter.text);
                self.messages.push(sent.message());
            } else {
                waiting.push(sent.waiting());
            }
        }
        self.waiting = waiting;
    }

    /// Nothing is told of what waits: that is said with the newest messages only.
    fn add_older(&mut self, page: SessionTranscript) {
        self.version += 1;
        self.messages.splice(0..0, page.messages);
        let known = |turn: &SessionTranscriptTurn| self.turns.iter().any(|t| t.execution_id == turn.execution_id);
        let turns: Vec<_> = page.turns.into_iter().filter(|turn| !known(turn)).collect();
        self.turns.splice(0..0, turns);
        self.before = page.cursor.before;
    }

    /// The page begins with a message that is there, and has all from it on as it is now.
    fn add_newer(&mut self, page: SessionTranscript) {
        let first = page.messages.first();
        let from = first.and_then(|first| self.messages.iter().position(|message| message.id == first.id));
        if let Some(from) = from {
            self.messages.truncate(from);
        }
        self.messages.extend(page.messages);
        let is_new = |turn: &SessionTranscriptTurn| page.turns.iter().any(|t| t.execution_id == turn.execution_id);
        self.turns.retain(|turn| !is_new(turn));
        self.turns.extend(page.turns);
        self.after = page.cursor.after.or(self.after.take());
    }
}

/// What names a step, to read the whole of it.
pub fn step_ref(part: &Part) -> Option<&str> {
    match part {
        Part::DynamicTool(step) => Some(&step.call_provider_metadata.vibest.ref_),
        Part::DynamicTool3(step) => Some(&step.call_provider_metadata.vibest.ref_),
        Part::DynamicTool4(step) => Some(&step.call_provider_metadata.vibest.ref_),
        _ => None,
    }
}

/// The text of a message to the agent.
fn said(message: &VibestUiMessage) -> Option<String> {
    let texts = message.parts.iter().filter_map(|part| match part {
        Part::Text(text) => Some(text.text.as_str()),
        _ => None,
    });
    (message.role == Role::User).then(|| texts.collect::<Vec<_>>().join("\n\n"))
}

/// Why vibestd cannot read a conversation at all: then its one message has one notice that says so.
fn unsupported(page: &SessionTranscript) -> Option<String> {
    let [message] = page.messages.as_slice() else {
        return None;
    };
    match message.parts.as_slice() {
        [Part::DataVibestNotice(notice)]
            if notice.data.kind == SessionTranscriptPartDataVibestNoticeDataKind::Unsupported =>
        {
            Some(notice.data.text.clone())
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// The example of the design, as the scripts play it.
    fn example() -> Value {
        let fixture: Value = serde_json::from_str(include_str!("../fixtures/chat.json")).unwrap();
        fixture["answers"]["GET /api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd/transcript"].clone()
    }

    fn page(value: Value) -> SessionTranscript {
        serde_json::from_value(value).unwrap()
    }

    /// A page with a message for each id, which says it, and a turn for each number.
    fn pages(ids: &[&str], turns: &[i64], before: Option<&str>, after: Option<&str>) -> SessionTranscript {
        let messages = ids.iter().map(|id| {
            json!({ "id": id, "role": "user", "metadata": { "harness": "claude" }, "parts": [{ "type": "text", "text": id }] })
        });
        let turns = turns.iter().map(|id| {
            json!({ "executionId": id, "allocatedAt": 1, "endedAt": null, "outcome": null, "failure": null,
                "files": [], "commands": { "total": 0, "failed": 0 } })
        });
        page(json!({
            "messages": messages.collect::<Value>(), "turns": turns.collect::<Value>(),
            "cursor": { "before": before, "after": after }, "replaced": false,
        }))
    }

    fn ids(chat: &Chat) -> Vec<&str> {
        chat.messages.iter().map(|message| message.id.as_str()).collect()
    }

    fn numbers(chat: &Chat) -> Vec<i64> {
        chat.turns.iter().map(|turn| turn.execution_id).collect()
    }

    #[test]
    fn the_first_page_has_messages_turns_and_what_waits() {
        let mut chat = Chat::default();
        assert_eq!(chat.newer(), TranscriptQuery::First);
        chat.take(&TranscriptQuery::First, page(example()));
        assert_eq!(ids(&chat), ["c41:0", "c41:612", "c41:4096", "c41:5020"]);
        assert_eq!(numbers(&chat), [4, 5]);
        assert_eq!(chat.waiting[0].text, "Then open a pull request.");
        assert_eq!(chat.messages[0].metadata.delivered[0].message_id, 7);
        let Part::DynamicTool4(failed) = &chat.messages[1].parts[1] else {
            panic!("{:?}", chat.messages[1].parts[1])
        };
        assert_eq!(failed.call_provider_metadata.vibest.exit_code, Some(1));
        assert!(!chat.has_older());
        assert_eq!(chat.newer(), TranscriptQuery::After("c41:4096".into()));
    }

    #[test]
    fn a_newer_page_takes_the_place_of_all_from_its_first_message_on() {
        let mut chat = Chat::default();
        chat.take(
            &TranscriptQuery::First,
            pages(&["a", "b", "c"], &[1, 2], Some("a"), Some("b")),
        );
        chat.take(&chat.newer(), pages(&["b", "d"], &[2, 3], None, Some("d")));
        assert_eq!(ids(&chat), ["a", "b", "d"]);
        assert_eq!(numbers(&chat), [1, 2, 3]);
        assert!(chat.has_older(), "a newer page says nothing of the older ones");
        assert_eq!(chat.newer(), TranscriptQuery::After("d".into()));
    }

    #[test]
    fn an_older_page_goes_before_the_first_message() {
        let mut chat = Chat::default();
        chat.take(&TranscriptQuery::First, page(example()));
        assert_eq!(chat.older(), None);
        chat.take(&TranscriptQuery::First, pages(&["c", "d"], &[2], Some("c"), Some("d")));
        chat.take(&chat.older().unwrap(), pages(&["a", "b"], &[1, 2], None, Some("b")));
        assert_eq!(ids(&chat), ["a", "b", "c", "d"]);
        assert_eq!(numbers(&chat), [1, 2]);
        assert!(!chat.has_older());
        assert_eq!(chat.newer(), TranscriptQuery::After("d".into()));
    }

    #[test]
    fn a_page_that_starts_over_leaves_nothing_of_before() {
        let mut chat = Chat::default();
        chat.take(&TranscriptQuery::First, page(example()));
        let mut over = pages(&["z"], &[], None, Some("z"));
        over.replaced = true;
        chat.take(&chat.newer(), over);
        assert_eq!((ids(&chat), chat.turns.len(), chat.waiting.len()), (vec!["z"], 0, 0));
    }

    #[test]
    fn a_conversation_that_vibestd_cannot_read_says_why() {
        let notice = json!({ "type": "data-vibest-notice", "data": { "kind": "unsupported", "text": "Not for Pi." } });
        let mut cannot = pages(&["m"], &[], None, None);
        cannot.messages[0].parts = serde_json::from_value(json!([notice])).unwrap();
        let mut chat = Chat::default();
        chat.take(&TranscriptQuery::First, cannot);
        assert_eq!((chat.unread.as_deref(), chat.messages.len()), (Some("Not for Pi."), 0));
    }

    /// A page of a vibestd that says what waits.
    fn with_waiting(mut page: SessionTranscript, texts: &[&str]) -> SessionTranscript {
        let waiting = texts
            .iter()
            .enumerate()
            .map(|(at, text)| json!({ "messageId": at + 1, "text": text }));
        page.waiting = serde_json::from_value(waiting.collect()).unwrap();
        page
    }

    fn waiting(chat: &Chat) -> Vec<&str> {
        chat.waiting.iter().map(|each| each.text.as_str()).collect()
    }

    fn letter(text: &str) -> Letter {
        Letter {
            text: text.into(),
            files: vec![],
        }
    }

    /// Reads the newer messages, which are these.
    fn read(chat: &mut Chat, page: SessionTranscript) {
        chat.ask();
        chat.take(&chat.newer(), page);
    }

    #[test]
    fn a_message_to_an_agent_that_rests_is_said_at_once_and_stays_there_until_the_agent_took_it() {
        let mut chat = Chat::default();
        read(&mut chat, with_waiting(pages(&["a"], &[1], None, Some("a")), &[]));
        let id = chat.send(letter("Go on"), 9, true);
        assert_eq!(ids(&chat), ["a", "sent:1"]);
        chat.sent(id, Ok(()));
        read(
            &mut chat,
            with_waiting(pages(&["a"], &[1], None, Some("a")), &["Go on"]),
        );
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "sent:1"], vec![]));
        read(
            &mut chat,
            with_waiting(pages(&["a", "Go on"], &[2], None, Some("b")), &[]),
        );
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "Go on"], vec![]));
    }

    #[test]
    fn a_message_to_an_agent_that_works_waits_until_the_agent_took_it() {
        let mut chat = Chat::default();
        read(
            &mut chat,
            with_waiting(pages(&["a"], &[1], None, Some("a")), &["First"]),
        );
        let id = chat.send(letter("Then this"), 9, false);
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a"], vec!["First", "Then this"]));
        chat.sent(id, Ok(()));
        read(
            &mut chat,
            with_waiting(pages(&["a"], &[1], None, Some("a")), &["First", "Then this"]),
        );
        assert_eq!(waiting(&chat), ["First", "Then this"]);
        read(
            &mut chat,
            with_waiting(pages(&["a", "First"], &[1], None, Some("b")), &["Then this"]),
        );
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "First"], vec!["Then this"]));
    }

    #[test]
    fn a_vibestd_that_does_not_say_what_waits_keeps_a_message_waiting_until_it_is_said() {
        let mut chat = Chat::default();
        read(&mut chat, pages(&["a"], &[], None, Some("a")));
        for text in ["b", "c"] {
            let id = chat.send(letter(text), 9, false);
            chat.sent(id, Ok(()));
        }
        read(&mut chat, pages(&["a", "b"], &[], None, Some("b")));
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "b"], vec!["c"]));
        chat.rest();
        assert!(chat.waiting.is_empty(), "the agent has nothing left to do");
    }

    #[test]
    fn a_message_that_was_not_taken_says_why_and_goes_back_into_the_field() {
        let mut chat = Chat::default();
        let picture = Attached {
            name: "a.png".into(),
            bytes: Arc::default(),
        };
        let with_picture = Letter {
            files: vec![picture],
            ..letter("Go on")
        };
        let id = chat.send(with_picture.clone(), 9, true);
        assert_eq!(chat.messages[0].parts.len(), 2);
        assert!(chat.sent_file("sent:1:0").is_some());
        chat.sent(id, Err("The session has ended".into()));
        read(&mut chat, pages(&["a"], &[], None, Some("a")));
        assert_eq!(ids(&chat), ["a"]);
        assert_eq!(chat.waiting[0].failed.as_deref(), Some("The session has ended"));
        assert_eq!(chat.waiting[0].files[0].filename.as_deref(), Some("a.png"));
        assert_eq!(chat.take_back(id), Some(with_picture));
        assert!(chat.waiting.is_empty() && chat.sent_file("sent:1:0").is_none());

        let mut failed = with_waiting(pages(&["a"], &[], None, Some("a")), &["Lost"]);
        failed.waiting.as_mut().unwrap()[0].failed = Some("Its terminal is gone".into());
        read(&mut chat, failed.clone());
        assert_eq!(chat.take_back(1), None, "vibestd has it");
        chat.hide(1, true);
        read(&mut chat, failed);
        assert!(chat.waiting.is_empty(), "the page still has it");
        chat.hide(1, false);
        assert_eq!(waiting(&chat), ["Lost"]);
    }

    #[test]
    fn the_line_of_work_says_how_long_and_where_to_answer() {
        let mut chat = Chat::default();
        read(&mut chat, page(example()));
        let words = |chat: &Chat, status| Some(chat.doing(status)?.words("Claude", 1_800_000_000_000));
        assert_eq!(words(&chat, AgentStatus::Working).as_deref(), Some("Working · 1m 12s"));
        assert_eq!(words(&chat, AgentStatus::Idle), None);
        assert_eq!(
            words(&chat, AgentStatus::Blocked),
            None,
            "what it asks is still to be read"
        );
        chat.take_requests(None);
        let there = words(&chat, AgentStatus::Blocked);
        assert_eq!(there.as_deref(), Some("Claude waits for you in its terminal"));
        let asked = json!({ "type": "question", "questions": [] });
        let request = json!({ "requestId": "req_2ab7c0315001Zx3CvB6nMqWeRt", "asked": asked });
        chat.take_requests(Some(vec![serde_json::from_value(request).unwrap()]));
        assert_eq!(
            words(&chat, AgentStatus::Blocked).as_deref(),
            Some("Waits for your answer")
        );
        let works = words(&chat, AgentStatus::Working);
        assert_eq!(works.as_deref(), Some("Working · 1m 12s"), "a helper asks");
        // An older vibestd has no turns: the message that began it says when.
        chat.turns.clear();
        assert_eq!(words(&chat, AgentStatus::Working).as_deref(), Some("Working · 1m 12s"));
        assert_eq!(duration(3_780_000), "1h 3m");
    }

    #[test]
    fn a_session_shows_its_terminal_until_the_person_switches() {
        let mut views = Views::default();
        assert!(!views.is_chat("session:e:a"));
        views.show("session:e:a", true);
        let kept: Views = serde_json::from_str(&serde_json::to_string(&views).unwrap()).unwrap();
        assert!(kept.is_chat("session:e:a") && !kept.is_chat("session:e:b"));
        views.show("session:e:a", false);
        assert_eq!(views, Views::default());
    }
}

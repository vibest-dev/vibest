//! The conversation of a session as it was read from vibestd (`experimental.session.message.list`), and how each page of
//! it goes into what is there. What a message, a step and the end of a turn are, vibestd says. What is decided here: where
//! a message shows that was sent just now, what the line of work says, and which sessions show their conversation.

use crate::identity::RowId;
use std::hash::{BuildHasher as _, Hasher as _, RandomState};
use std::ops::Range;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use vibest_api::types::{
    SessionIdle, SessionInboxItem, SessionMessagePage, SessionMessagePart as Part,
    SessionMessagePartDataVibestNoticeDataKind, VibestUiMessage, VibestUiMessageRole as Role,
};

use self::sent::{Sent, Way, file_ref};
use crate::asked::Ask;
use crate::composer::Letter;
use crate::model::{AgentStatus, millis};

mod sent;

/// So many sessions keep that they show their conversation.
const VIEWS: usize = 200;
/// The ids of messages that no page has yet begin with this.
pub const SENT: &str = "sent:";

/// The sessions that show their conversation, by the key of a pane, the last chosen one last. All others show their
/// terminal.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Views(Vec<RowId>);

impl Views {
    pub fn is_chat(&self, pane: &RowId) -> bool {
        self.0.iter().any(|each| each == pane)
    }

    pub fn show(&mut self, pane: &RowId, is_chat: bool) {
        self.0.retain(|each| each != pane);
        if is_chat {
            self.0.push(pane.clone());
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

/// Which page of a conversation is read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Which {
    Newest,
    /// What came or changed since the page that gave this cursor.
    Since(String),
    /// What stands before the page that gave this cursor.
    Before(String),
}

impl Which {
    pub fn cursor(&self) -> Option<&str> {
        match self {
            Self::Newest => None,
            Self::Since(cursor) | Self::Before(cursor) => Some(cursor),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Chat {
    /// The oldest first, what was sent just now at the end. That a turn ended is a message of its own.
    pub messages: Vec<VibestUiMessage>,
    /// What the agent has not taken yet, the next one first.
    pub waiting: Vec<SessionInboxItem>,
    /// Why the conversation cannot be read.
    pub unread: Option<String>,
    /// Goes up when the messages are other ones.
    version: u64,
    /// Leads to the messages before the first one; None when there are none.
    older: Option<String>,
    /// Leads to what comes from now on; None before the first page.
    newer: Option<String>,
    /// What waits as vibestd says.
    inbox: Vec<SessionInboxItem>,
    sent: Vec<Sent>,
    /// How many were sent, for their numbers.
    count: i64,
    /// The last one that went back into the field because vibestd did not say that it has it, and its request.
    again: Option<(Letter, String)>,
    /// The messages that vibestd has and that go back into the field.
    taken_back: Vec<i64>,
}

impl Chat {
    /// Stays the same as long as the messages do.
    pub fn version(&self) -> u64 {
        self.version
    }

    pub fn has_older(&self) -> bool {
        self.older.is_some()
    }

    /// The page with the messages that came or changed since the last one.
    pub fn newer(&self) -> Which {
        self.newer.clone().map_or(Which::Newest, Which::Since)
    }

    /// The page before the first message.
    pub fn older(&self) -> Option<Which> {
        self.older.clone().map(Which::Before)
    }

    /// The id of the message that has a file with this `ref`.
    pub fn message_with_file(&self, part: &str) -> Option<&str> {
        let message = self.messages.iter().rev().find(|message| has_file(message, part))?;
        Some(&message.id)
    }

    /// The id of the message that has a step with this `ref`.
    pub fn message_with_step(&self, part: &str) -> Option<&str> {
        let message = self
            .messages
            .iter()
            .rev()
            .find(|message| step(message, part).is_some())?;
        Some(&message.id)
    }

    /// A step by its `ref`.
    pub fn step(&self, part: &str) -> Option<&Part> {
        self.messages.iter().rev().find_map(|message| step(message, part))
    }

    /// A file of a message that was sent from here and that vibestd does not show yet, by its `ref`.
    pub fn sent_file(&self, part: &str) -> Option<&Arc<[u8]>> {
        self.sent.iter().find_map(|sent| {
            let mut files = sent.letter.files.iter().enumerate();
            files.find_map(|(at, file)| (file_ref(sent.id, at) == part).then_some(&file.bytes))
        })
    }

    /// What the agent does, for the line at the end. `asks` is what it asks; None as long as vibestd was not heard on it.
    pub fn doing(&self, status: AgentStatus, asks: Option<&[Ask]>) -> Option<Doing> {
        match (status, asks) {
            (AgentStatus::Working, _) => Some(Doing::Works { since: self.began() }),
            (AgentStatus::Blocked, Some([])) => Some(Doing::WaitsInTerminal),
            (AgentStatus::Blocked, Some(_)) => Some(Doing::Asks),
            _ => None,
        }
    }

    /// Whether a message of the person has no end yet: its turn goes on, or is still to begin.
    pub fn is_owed(&self) -> bool {
        let mut since = self
            .messages
            .iter()
            .rev()
            .take_while(|message| ended(message).is_none());
        since.any(|message| message.role == Role::User)
    }

    /// When the turn began that goes on: with its first message, or with the last one of the person where Vibest did not
    /// see it begin. None as long as no page has it: a message that was sent from here may still wait.
    fn began(&self) -> Option<i64> {
        let (told, sent) = self.messages.split_at(self.told());
        let last = told.last().filter(|last| ended(last).is_none())?;
        let first = match last.metadata.execution_id {
            Some(turn) => told.iter().find(|each| each.metadata.execution_id == Some(turn)),
            None if sent.is_empty() => told.iter().rfind(|each| each.role == Role::User),
            None => None,
        };
        first?.metadata.time.as_ref().map(|time| millis(time) as i64)
    }

    /// Whether a message waits, or was sent from here and no page has it yet.
    pub fn has_waiting(&self) -> bool {
        !(self.inbox.is_empty() && self.sent.is_empty())
    }

    /// Whether a message from here is only here: vibestd does not have it yet, or did not take it.
    pub fn has_unsent(&self) -> bool {
        let is_unsent = |sent: &Sent| matches!(sent.way, Way::Sending | Way::Failed(_));
        self.sent.iter().any(is_unsent)
    }

    /// Whether the message with this id was sent from here and is still on its way to vibestd.
    pub fn is_sending(&self, id: &str) -> bool {
        let number = id.strip_prefix(SENT).and_then(|number| number.parse::<i64>().ok());
        let is_it = |sent: &Sent| Some(-sent.id) == number && sent.way == Way::Sending;
        self.sent.iter().any(is_it)
    }

    /// Shows a message that is sent now, and gives its number and its request: in the conversation when the agent rests,
    /// else with what waits. The same message, sent next, goes with the same request again: vibestd may have it already.
    pub fn send(&mut self, letter: Letter, now: i64, rests: bool) -> (i64, String) {
        self.count += 1;
        let again = self.again.take().filter(|(was, _)| *was == letter);
        let is_again = again.is_some();
        let request = again.map_or_else(|| new_request(now), |(_, request)| request);
        self.sent.push(Sent {
            id: -self.count,
            request: request.clone(),
            number: None,
            letter,
            at: now,
            is_said: rests,
            is_again,
            way: Way::Sending,
        });
        self.arrange();
        (-self.count, request)
    }

    /// vibestd took the message with this number, or says why not. True when no event may tell of it: vibestd can have it
    /// from the first time it was sent.
    pub fn sent(&mut self, id: i64, answer: Result<(), String>) -> bool {
        let Some(sent) = self.sent.iter_mut().find(|sent| sent.id == id) else {
            return false;
        };
        sent.way = match answer {
            Err(why) if sent.number.is_none() => Way::Failed(why),
            // Where only the answer got lost, vibestd has it.
            _ => Way::There,
        };
        let is_untold = sent.is_again && sent.number.is_none();
        self.arrange();
        is_untold
    }

    /// vibestd has the message of this request, under this number. False when it was not sent from here.
    pub fn queued(&mut self, request: &str, number: i64) -> bool {
        let Some(sent) = self.sent.iter_mut().find(|sent| sent.request == request) else {
            return false;
        };
        sent.number = Some(number);
        if matches!(sent.way, Way::Failed(_)) {
            sent.way = Way::There;
        }
        self.arrange();
        true
    }

    /// What waits is asked for now, and a page: they have every message that vibestd took by then.
    pub fn ask(&mut self) {
        for sent in self.sent.iter_mut().filter(|sent| sent.way == Way::There) {
            sent.way = Way::Asked;
        }
    }

    /// Takes a message that vibestd did not take back, for the field; None for one that vibestd has.
    pub fn take_back(&mut self, message_id: i64) -> Option<Letter> {
        let at = self.sent.iter().position(|sent| sent.id == message_id)?;
        let sent = self.sent.remove(at);
        self.again = Some((sent.letter.clone(), sent.request));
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

    /// Puts a page, whose newest message is its first one, in its place.
    pub fn take(&mut self, which: &Which, page: SessionMessagePage) {
        let mut messages = page.data;
        messages.reverse();
        let told = self.told();
        match which {
            Which::Before(_) => {
                self.put(0..0, messages);
                self.older = page.cursor.next;
            }
            Which::Newest => {
                self.unread = unsupported(&messages);
                if self.unread.is_some() {
                    messages.clear();
                }
                // It is read again in a turn that is longer than a page: what is before it stays. Another record has
                // none of these messages.
                let from = self.place_of(messages.first());
                if from.is_none() {
                    self.older = page.cursor.next;
                }
                self.put(from.unwrap_or(0)..told, messages);
                self.newer = page.cursor.previous;
            }
            Which::Since(_) => {
                // The page has all from its first message on as it is now.
                let from = self.place_of(messages.first());
                self.put(from.unwrap_or(told)..told, messages);
                self.newer = page.cursor.previous.or(self.newer.take());
            }
        }
        self.arrange();
    }

    /// Keeps what waits, and lets go of what was sent from here and the agent has.
    pub fn take_inbox(&mut self, inbox: Vec<SessionInboxItem>) {
        let waits = |sent: &Sent| {
            inbox
                .iter()
                .any(|each| each.failed.is_none() && Some(each.id) == sent.number)
        };
        // What the agent takes next stays where it was said.
        self.sent
            .retain(|sent| sent.way != Way::Asked || sent.is_said && waits(sent));
        self.inbox = inbox;
        self.arrange();
    }

    /// Shows what was sent from here at the end of the conversation, or with what waits.
    fn arrange(&mut self) {
        // What a page has waits no more, also when the agent begins another record.
        let delivered = self.messages.iter().flat_map(|message| &message.metadata.delivered);
        let delivered: Vec<i64> = delivered.map(|each| each.message_id).collect();
        self.inbox.retain(|each| !delivered.contains(&each.id));
        self.sent
            .retain(|sent| sent.number.is_none_or(|number| !delivered.contains(&number)));
        let stays = |id: i64| !self.taken_back.contains(&id);
        let mut waiting = self.inbox.clone();
        waiting.retain(|each| stays(each.id));
        let mut said = vec![];
        for sent in self.sent.iter().filter(|sent| sent.number.is_none_or(stays)) {
            let is_there = |each: &SessionInboxItem| Some(each.id) == sent.number;
            if sent.is_said && !matches!(sent.way, Way::Failed(_)) {
                waiting.retain(|each| each.failed.is_some() || !is_there(each));
                said.push(sent.message());
            } else if !self.inbox.iter().any(is_there) {
                waiting.push(sent.waiting());
            }
        }
        self.waiting = waiting;
        self.put(self.told()..self.messages.len(), said);
    }

    /// Where this message is, if it is there.
    fn place_of(&self, message: Option<&VibestUiMessage>) -> Option<usize> {
        self.messages
            .iter()
            .position(|each| Some(&each.id) == message.map(|message| &message.id))
    }

    /// So many of the messages are out of pages; the others were sent from here.
    fn told(&self) -> usize {
        let sent = self.messages.iter().position(|message| message.id.starts_with(SENT));
        sent.unwrap_or(self.messages.len())
    }

    /// Puts messages in the place of others, unless they are the same.
    fn put(&mut self, at: Range<usize>, messages: Vec<VibestUiMessage>) {
        if self.messages[at.clone()] != messages {
            self.version += 1;
            self.messages.splice(at, messages);
        }
    }
}

/// What no other message is sent with, from here or from another machine.
fn new_request(now: i64) -> String {
    format!("desktop-{now}-{:x}", RandomState::new().build_hasher().finish())
}

/// How a turn ended, which vibestd says in a message of its own.
pub fn ended(message: &VibestUiMessage) -> Option<&SessionIdle> {
    message.parts.iter().find_map(|part| match part {
        Part::DataVibestIdle(idle) => Some(&idle.data),
        _ => None,
    })
}

/// A step of a message, by its `ref`.
pub fn step<'a>(message: &'a VibestUiMessage, part: &str) -> Option<&'a Part> {
    message.parts.iter().find(|each| step_ref(each) == Some(part))
}

/// The files that a message shows or was sent with: the `ref` of each, and its content as a `data:` URL, which is empty in
/// a page.
pub fn files(message: &VibestUiMessage) -> impl Iterator<Item = (&str, &str)> {
    let shown = message.parts.iter().filter_map(|each| match each {
        Part::File(file) => Some((&file.provider_metadata.vibest.ref_, &file.url)),
        _ => None,
    });
    let sent = message.metadata.delivered.iter().flat_map(|each| &each.files);
    let sent = sent.map(|file| (&file.provider_metadata.vibest.ref_, &file.url));
    shown.chain(sent).map(|(part, url)| (part.as_str(), url.as_str()))
}

fn has_file(message: &VibestUiMessage, part: &str) -> bool {
    files(message).any(|(each, _)| each == part)
}

/// What names a step, to read the whole of it.
fn step_ref(part: &Part) -> Option<&str> {
    match part {
        Part::DynamicTool(step) => Some(&step.call_provider_metadata.vibest.ref_),
        Part::DynamicTool3(step) => Some(&step.call_provider_metadata.vibest.ref_),
        Part::DynamicTool4(step) => Some(&step.call_provider_metadata.vibest.ref_),
        _ => None,
    }
}

/// Why vibestd cannot read a conversation at all: then its one message has one notice that says so.
fn unsupported(messages: &[VibestUiMessage]) -> Option<String> {
    let [message] = messages else {
        return None;
    };
    match message.parts.as_slice() {
        [Part::DataVibestNotice(notice)]
            if notice.data.kind == SessionMessagePartDataVibestNoticeDataKind::Unsupported =>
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
    use crate::composer::Attached;

    /// What the example of the design answers, as the scripts play it.
    fn example<T: serde::de::DeserializeOwned>(call: &str) -> T {
        let fixture: Value = serde_json::from_str(include_str!("../fixtures/chat.json")).unwrap();
        let path = format!("GET /api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd/{call}");
        serde_json::from_value(fixture["answers"][path].clone()).unwrap()
    }

    /// The example, read.
    fn shown() -> Chat {
        let mut chat = Chat::default();
        chat.take_inbox(example::<Rows<SessionInboxItem>>("inbox").data);
        chat.take(&Which::Newest, example("message"));
        chat
    }

    #[derive(Deserialize)]
    struct Rows<T> {
        data: Vec<T>,
    }

    /// A page with a message for each id, the oldest first, which says it.
    fn page(ids: &[&str], older: Option<&str>, newer: Option<&str>) -> SessionMessagePage {
        let messages = ids.iter().rev().map(|id| {
            json!({ "id": id, "role": "user", "metadata": { "harness": "claude" }, "parts": [{ "type": "text", "text": id }] })
        });
        let cursor = json!({ "previous": newer, "next": older });
        serde_json::from_value(json!({ "data": messages.collect::<Value>(), "cursor": cursor })).unwrap()
    }

    fn inbox(texts: &[&str]) -> Vec<SessionInboxItem> {
        let items = texts.iter().zip(1..).map(|(text, id)| {
            json!({ "id": id, "type": "user", "payload": { "text": text, "files": [] }, "delivery": "queue",
                "sender": { "type": "user" }, "time": { "created": 1 } })
        });
        serde_json::from_value(items.collect()).unwrap()
    }

    fn ids(chat: &Chat) -> Vec<&str> {
        chat.messages.iter().map(|message| message.id.as_str()).collect()
    }

    fn waiting(chat: &Chat) -> Vec<&str> {
        chat.waiting.iter().map(|each| each.payload.text.as_str()).collect()
    }

    #[test]
    fn the_first_page_has_the_messages_and_how_a_turn_ended() {
        let chat = shown();
        assert_eq!(ids(&chat), ["c41:0", "c41:612", "idle:4", "c41:4096", "c41:5020"]);
        let over: Vec<_> = chat
            .messages
            .iter()
            .filter_map(ended)
            .map(|idle| idle.commands.failed)
            .collect();
        assert_eq!(over, [1]);
        assert_eq!(waiting(&chat), ["Then open a pull request."]);
        assert_eq!(chat.messages[0].metadata.delivered[0].message_id, 7);
        let Part::DynamicTool4(failed) = &chat.messages[1].parts[1] else {
            panic!("{:?}", chat.messages[1].parts[1])
        };
        assert_eq!(failed.call_provider_metadata.vibest.exit_code, Some(1));
        assert_eq!(chat.message_with_step("c41:1040"), Some("c41:612"));
        assert!(!chat.has_older());
        assert_eq!(chat.newer(), Which::Since("newer:c41:4096".into()));
    }

    #[test]
    fn a_newer_page_takes_the_place_of_all_from_its_first_message_on() {
        let mut chat = Chat::default();
        assert_eq!(chat.newer(), Which::Newest);
        chat.take(&Which::Newest, page(&["a", "b", "c"], Some("a"), Some("b")));
        chat.take(&chat.newer(), page(&["b", "d"], None, Some("d")));
        assert_eq!(ids(&chat), ["a", "b", "d"]);
        assert!(chat.has_older(), "a newer page says nothing of the older ones");
        assert_eq!(chat.newer(), Which::Since("d".into()));
        chat.take(&chat.newer(), page(&[], None, Some("d")));
        assert_eq!(ids(&chat), ["a", "b", "d"], "nothing changed since");
    }

    #[test]
    fn an_older_page_goes_before_the_first_message() {
        let mut chat = Chat::default();
        chat.take(&Which::Newest, page(&["c", "d"], Some("c"), Some("d")));
        chat.take(&chat.older().unwrap(), page(&["a", "b"], None, None));
        assert_eq!(ids(&chat), ["a", "b", "c", "d"]);
        assert_eq!((chat.older(), chat.newer()), (None, Which::Since("d".into())));
    }

    #[test]
    fn a_turn_that_is_longer_than_a_page_keeps_what_is_before_the_page() {
        let mut chat = Chat::default();
        chat.take(&Which::Newest, page(&["c", "d"], Some("c"), Some("c")));
        chat.take(&chat.older().unwrap(), page(&["a", "b"], Some("a"), None));
        // vibestd refuses the page since "c", which would be too long, and the newest one is read.
        chat.take(&Which::Newest, page(&["d", "e"], Some("d"), Some("c")));
        assert_eq!(ids(&chat), ["a", "b", "c", "d", "e"]);
        assert_eq!(chat.older(), Some(Which::Before("a".into())));
        assert_eq!(chat.newer(), Which::Since("c".into()));
    }

    #[test]
    fn a_conversation_that_starts_over_leaves_nothing_of_before() {
        let mut chat = shown();
        chat.take_inbox(vec![]);
        chat.take(&Which::Newest, page(&["z"], None, Some("z")));
        assert_eq!((ids(&chat), chat.waiting.len()), (vec!["z"], 0));
    }

    #[test]
    fn a_conversation_that_vibestd_cannot_read_says_why() {
        let notice = json!({ "type": "data-vibest-notice", "data": { "kind": "unsupported", "text": "Not for Pi." } });
        let mut cannot = page(&["unsupported"], None, None);
        cannot.data[0].parts = serde_json::from_value(json!([notice])).unwrap();
        let mut chat = Chat::default();
        chat.take(&Which::Newest, cannot);
        assert_eq!((chat.unread.as_deref(), chat.messages.len()), (Some("Not for Pi."), 0));
    }

    #[test]
    fn a_message_that_the_agent_has_waits_no_more() {
        let mut chat = shown();
        let mut newer: SessionMessagePage = example("message");
        newer.data.truncate(2);
        newer.data[1].metadata.delivered[0].message_id = 9;
        chat.take(&chat.newer(), newer);
        assert!(chat.waiting.is_empty(), "the inbox was read before it");
    }

    fn letter(text: &str) -> Letter {
        Letter {
            text: text.into(),
            files: vec![],
        }
    }

    /// Reads what waits and the newer messages, which are these.
    fn read(chat: &mut Chat, inbox: Vec<SessionInboxItem>, page: SessionMessagePage) {
        chat.ask();
        chat.take_inbox(inbox);
        chat.take(&chat.newer(), page);
    }

    #[test]
    fn a_message_to_an_agent_that_rests_is_said_at_once_and_stays_there_until_the_agent_took_it() {
        let mut chat = Chat::default();
        read(&mut chat, vec![], page(&["a"], None, Some("a")));
        let (id, request) = chat.send(letter("Go on"), 9, true);
        assert_eq!(ids(&chat), ["a", "sent:1"]);
        chat.queued(&request, 1);
        chat.sent(id, Ok(()));
        read(&mut chat, inbox(&["Go on"]), page(&["a"], None, Some("a")));
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "sent:1"], vec![]));
        read(&mut chat, vec![], page(&["a", "Go on"], None, Some("b")));
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "Go on"], vec![]));
    }

    #[test]
    fn a_message_to_an_agent_that_works_waits_until_the_agent_took_it() {
        let mut chat = Chat::default();
        read(&mut chat, inbox(&["First"]), page(&["a"], None, Some("a")));
        let (id, request) = chat.send(letter("Then this"), 9, false);
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a"], vec!["First", "Then this"]));
        assert!(chat.queued(&request, 2) && !chat.queued("from a phone", 3));
        chat.hide(2, true);
        assert_eq!(waiting(&chat), ["First"], "it goes back into the field");
        chat.hide(2, false);
        chat.sent(id, Ok(()));
        read(&mut chat, inbox(&["First", "Then this"]), page(&["a"], None, Some("a")));
        assert_eq!(waiting(&chat), ["First", "Then this"]);
        read(&mut chat, inbox(&["Then this"]), page(&["a", "First"], None, Some("b")));
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["a", "First"], vec!["Then this"]));
    }

    #[test]
    fn a_message_is_known_by_its_number_and_not_by_its_words() {
        let mut chat = Chat::default();
        read(&mut chat, inbox(&["continue"]), page(&["a"], None, Some("a")));
        let (id, request) = chat.send(letter("continue"), 9, true);
        chat.queued(&request, 2);
        chat.sent(id, Ok(()));
        read(
            &mut chat,
            inbox(&["continue", "continue"]),
            page(&["a"], None, Some("a")),
        );
        let both = (vec!["a", "sent:1"], vec!["continue"]);
        assert_eq!((ids(&chat), waiting(&chat)), both, "the other one still waits");

        let mut chat = Chat::default();
        let (_, request) = chat.send(letter("The wait is too short."), 9, true);
        chat.take(&Which::Newest, example("message"));
        chat.queued(&request, 7);
        assert_eq!(ids(&chat), ids(&shown()), "the page that was under way has it");
    }

    #[test]
    fn a_message_whose_answer_got_lost_is_not_sent_twice() {
        let mut chat = Chat::default();
        let (id, request) = chat.send(letter("Go on"), 9, true);
        chat.sent(id, Err("The connection was lost".into()));
        chat.queued(&request, 1);
        assert_eq!((ids(&chat), waiting(&chat)), (vec!["sent:1"], vec![]), "vibestd has it");

        let (id, request) = chat.send(letter("Next"), 10, true);
        assert!(!chat.sent(id, Err("The connection was lost".into())));
        chat.take_back(id);
        let (id, again) = chat.send(letter("Next"), 11, true);
        assert_eq!(again, request);
        let is_untold = chat.sent(id, Err("The connection was lost".into()));
        assert!(is_untold, "vibestd may have it from before");
        chat.take_back(id);
        let (_, other) = chat.send(letter("Next, please"), 12, true);
        assert_ne!(other, request, "these are other words");
        let (_, later) = chat.send(letter("Next"), 13, true);
        assert_ne!(later, request, "this is a new message with the words of the old one");
    }

    #[test]
    fn the_version_goes_up_only_with_other_messages() {
        let mut chat = shown();
        let version = chat.version();
        read(&mut chat, inbox(&["Later"]), example("message"));
        assert_eq!((waiting(&chat), chat.version()), (vec!["Later"], version));
        chat.send(letter("Go on"), 9, true);
        assert_ne!(chat.version(), version);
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
        let (id, _) = chat.send(with_picture.clone(), 9, true);
        assert_eq!(chat.messages[0].parts.len(), 2);
        assert!(chat.sent_file("sent:1:0").is_some());
        chat.sent(id, Err("The session has ended".into()));
        read(&mut chat, vec![], page(&["a"], None, Some("a")));
        assert_eq!(ids(&chat), ["a"]);
        assert_eq!(chat.waiting[0].failed.as_deref(), Some("The session has ended"));
        assert_eq!(chat.waiting[0].payload.files[0].name, "a.png");
        assert!(chat.has_unsent());
        assert_eq!(chat.take_back(id), Some(with_picture));
        assert!(!chat.has_unsent());
        assert!(chat.waiting.is_empty() && chat.sent_file("sent:1:0").is_none());

        let mut failed = inbox(&["Lost"]);
        failed[0].failed = Some("Its terminal is gone".into());
        chat.take_inbox(failed.clone());
        assert_eq!(chat.take_back(1), None, "vibestd has it");
        chat.hide(1, true);
        chat.take_inbox(failed);
        assert!(chat.waiting.is_empty(), "vibestd still lists it");
        chat.hide(1, false);
        assert_eq!(waiting(&chat), ["Lost"]);
    }

    #[test]
    fn the_line_of_work_says_how_long_and_where_to_answer() {
        let mut chat = shown();
        let words = |chat: &Chat, status, asks: Option<&[Ask]>| {
            let doing = chat.doing(status, asks)?;
            Some(doing.words("Claude", 1_800_000_000_000))
        };
        let works = words(&chat, AgentStatus::Working, None);
        assert_eq!(works.as_deref(), Some("Working · 1m 12s"));
        assert_eq!(words(&chat, AgentStatus::Idle, None), None);
        let unread = words(&chat, AgentStatus::Blocked, None);
        assert_eq!(unread, None, "what it asks is still to be read");
        let there = words(&chat, AgentStatus::Blocked, Some(&[]));
        assert_eq!(there.as_deref(), Some("Claude waits for you in its terminal"));
        let form = json!({ "id": "req_2ab7c0315001Zx3CvB6nMqWeRt", "title": "Questions",
            "metadata": { "kind": "question" }, "facts": [], "fields": [] });
        let asks = [Ask::Form(serde_json::from_value(form).unwrap())];
        let here = words(&chat, AgentStatus::Blocked, Some(&asks));
        assert_eq!(here.as_deref(), Some("Waits for your answer"));
        let works = words(&chat, AgentStatus::Working, Some(&asks));
        assert_eq!(works.as_deref(), Some("Working · 1m 12s"), "a helper asks");
        // A turn that Vibest did not see has no number: the message that began it says when.
        for message in &mut chat.messages {
            message.metadata.execution_id = None;
        }
        let works = words(&chat, AgentStatus::Working, None);
        assert_eq!(works.as_deref(), Some("Working · 1m 12s"));
        assert_eq!(duration(3_780_000), "1h 3m");
    }

    #[test]
    fn the_time_counts_from_the_turn_that_runs_and_not_from_a_message_on_its_way() {
        let says = |page: SessionMessagePage| {
            let mut chat = Chat::default();
            chat.take(&Which::Newest, page);
            chat.send(letter("Go on"), 1_799_999_998_000, true);
            chat.doing(AgentStatus::Working, None)
                .map(|doing| doing.words("Antigravity", 1_800_000_000_000))
        };
        let mut page: SessionMessagePage = example("message");
        assert_eq!(says(page.clone()).as_deref(), Some("Working · 1m 12s"));
        // The newest are first: without them the last turn is over.
        page.data.drain(..2);
        assert_eq!(says(page).as_deref(), Some("Working"));
    }

    #[test]
    fn a_session_shows_its_terminal_until_the_person_switches() {
        let mut views = Views::default();
        let a = RowId::session("e", "a");
        assert!(!views.is_chat(&a));
        views.show(&a, true);
        let kept: Views = serde_json::from_str(&serde_json::to_string(&views).unwrap()).unwrap();
        assert!(kept.is_chat(&a) && !kept.is_chat(&RowId::session("e", "b")));
        views.show(&a, false);
        assert_eq!(views, Views::default());
    }
}

//! The conversation of a session as it was read from vibestd (`experimental.session.message.list`), and how each page of
//! it goes into what is there. What a message, a step and the end of a turn are, vibestd says. What is decided here: where
//! a message shows that was sent just now, what the line of work says, and which sessions show their conversation.

use crate::identity::RowId;
use std::hash::{BuildHasher as _, Hasher as _, RandomState};
use std::ops::Range;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use vibest_api::types::{
    SessionDeliveredMessageSender, SessionIdle, SessionInboxItem, SessionMessagePage, SessionMessagePart as Part,
    SessionMessagePartDataVibestNoticeDataKind, VibestUiMessage, VibestUiMessageRole as Role,
};

use self::sent::{Sent, Way, file_ref};
use crate::asked::Ask;
use crate::composer::Letter;
use crate::model::{AgentStatus, millis};

mod sent;
#[cfg(test)]
mod tests;

/// So many sessions keep that they show their conversation.
const VIEWS: usize = 200;
/// So many delivered inbox numbers are kept until the conversation shows them.
const DELIVERED: usize = 64;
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

/// What the agent is at while a turn runs.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Work {
    /// Between steps or writing.
    #[default]
    Any,
    /// Reasoning.
    Thinking,
    /// Running a step, by its trimmed first non-empty line.
    Step(String),
}

impl Work {
    /// A running step by its first non-empty trimmed line, or `Work::Any` when blank.
    pub fn step(title: &str) -> Self {
        match title.lines().map(str::trim).find(|line| !line.is_empty()) {
            Some(line) => Self::Step(line.into()),
            None => Self::Any,
        }
    }

    /// The running step's title, if any.
    pub fn step_title(&self) -> Option<&str> {
        match self {
            Self::Step(title) => Some(title.as_str()),
            Self::Any | Self::Thinking => None,
        }
    }
}

/// What the line at the end of a conversation says of the agent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Doing {
    /// Since this time, when it is known, and what it is at.
    Works { since: Option<i64>, at: Work },
    /// It asked something that can be answered here.
    Asks,
    /// It asked something that only its terminal shows.
    WaitsInTerminal,
}

impl Doing {
    /// Replaces what the agent is at while it works.
    pub fn with_work(self, at: Work) -> Self {
        match self {
            Self::Works { since, .. } => Self::Works { since, at },
            other => other,
        }
    }

    /// `agent` is the name of its harness.
    pub fn words(&self, agent: &str, now: i64) -> String {
        match self {
            Self::Works { since, at } => {
                let verb = match at {
                    Work::Thinking => "Thinking",
                    Work::Any | Work::Step(_) => "Working",
                };
                let mut words = verb.to_owned();
                if let Some(since) = since {
                    words.push_str(" · ");
                    words.push_str(&duration(now - since));
                }
                if let Some(title) = at.step_title() {
                    words.push_str(" · ");
                    words.push_str(title);
                }
                words
            }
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

/// A message of the person that the agent can go back to before.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rewordable {
    pub message_id: String,
    pub text: String,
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
    taken_back: Vec<(i64, Hidden)>,
    /// The messages that vibestd already handed to the agent, until they stand in the conversation.
    delivered: Vec<i64>,
}

/// How long a message that is being taken back stays out of `waiting`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Hidden {
    /// Taking it back is under way, or succeeded.
    Held,
    /// vibestd refused to take it back: the next queue read decides whether it stays.
    Refused,
    /// That queue read is under way now.
    Asked,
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

    /// What changes an item of the conversation, by its id: none for the first message, before the last compaction, and
    /// where the agent cannot go back to before it.
    pub fn rewordable(&self, item: &str) -> Option<Rewordable> {
        let compacted = self.messages.iter().rposition(compacts);
        let first = match self.older {
            Some(_) => None,
            None => self.messages.iter().position(|each| each.role == Role::User),
        };
        self.messages
            .iter()
            .enumerate()
            .skip(compacted.map_or(0, |at| at + 1))
            .filter(|(at, each)| Some(*at) != first && each.metadata.editable == Some(true))
            .find_map(|(_, each)| own_words(each, item))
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
            (AgentStatus::Working, _) => Some(Doing::Works {
                since: self.began(),
                at: Work::Any,
            }),
            (AgentStatus::Blocked, Some([])) => Some(Doing::WaitsInTerminal),
            (AgentStatus::Blocked, Some(_)) => Some(Doing::Asks),
            _ => None,
        }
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
        for (_, hidden) in &mut self.taken_back {
            if *hidden == Hidden::Refused {
                *hidden = Hidden::Asked;
            }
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
        self.taken_back.retain(|(id, _)| *id != message_id);
        if is_hidden {
            self.taken_back.push((message_id, Hidden::Held));
        }
        self.arrange();
    }

    /// Lets the next queue read decide whether a hidden message still waits.
    pub fn show_if_waiting(&mut self, message_id: i64) {
        for (id, hidden) in &mut self.taken_back {
            if *id == message_id {
                *hidden = Hidden::Refused;
            }
        }
    }

    /// Marks a message as already handed to the agent, until the conversation has it.
    pub fn mark_delivered(&mut self, message_id: i64) {
        let already_shown = self
            .messages
            .iter()
            .flat_map(|message| &message.metadata.delivered)
            .any(|each| each.message_id == message_id);
        if already_shown || self.delivered.contains(&message_id) {
            return;
        }
        self.delivered.push(message_id);
        self.delivered.drain(..self.delivered.len().saturating_sub(DELIVERED));
    }

    /// Whether vibestd has already handed this message to the agent.
    pub fn is_delivered(&self, message_id: i64) -> bool {
        self.delivered.contains(&message_id)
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
        self.taken_back.retain(|(_, hidden)| *hidden != Hidden::Asked);
        self.inbox = inbox;
        self.arrange();
    }

    /// Shows what was sent from here at the end of the conversation, or with what waits.
    fn arrange(&mut self) {
        // What a page has waits no more, also when the agent begins another record.
        let delivered = self.messages.iter().flat_map(|message| &message.metadata.delivered);
        let delivered: Vec<i64> = delivered.map(|each| each.message_id).collect();
        self.inbox.retain(|each| !delivered.contains(&each.id));
        self.delivered.retain(|id| !delivered.contains(id));
        self.taken_back.retain(|(id, _)| !delivered.contains(id));
        self.sent
            .retain(|sent| sent.number.is_none_or(|number| !delivered.contains(&number)));
        let stays = |id: i64| !self.taken_back.iter().any(|(hidden, _)| *hidden == id);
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
pub fn new_request(now: i64) -> String {
    format!("desktop-{now}-{:x}", RandomState::new().build_hasher().finish())
}

fn compacts(message: &VibestUiMessage) -> bool {
    message.parts.iter().any(|part| {
        matches!(part, Part::DataVibestNotice(notice)
            if notice.data.kind == SessionMessagePartDataVibestNoticeDataKind::Compacted)
    })
}

/// The words of the person in this item, where they are the whole of its message: a resend takes back all of it.
fn own_words(message: &VibestUiMessage, item: &str) -> Option<Rewordable> {
    let text = match message.metadata.delivered.as_slice() {
        [] if message.id == item && files(message).next().is_none() => {
            let texts = message.parts.iter().filter_map(|part| match part {
                Part::Text(text) => Some(text.text.as_str()),
                _ => None,
            });
            texts.collect::<Vec<_>>().join("\n\n")
        }
        [only]
            if format!("message-{}", only.message_id) == item
                && only.files.is_empty()
                && matches!(only.sender, None | Some(SessionDeliveredMessageSender::User(_))) =>
        {
            only.text.clone()
        }
        _ => return None,
    };
    let message_id = message.id.clone();
    (!text.is_empty()).then_some(Rewordable { message_id, text })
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
        Part::DynamicTool5(step) => Some(&step.call_provider_metadata.vibest.ref_),
        _ => None,
    }
}

/// Last non-empty assistant text in `messages` (oldest first), skipping empty or tool-only messages.
pub fn last_assistant_text(messages: &[VibestUiMessage]) -> Option<String> {
    messages.iter().rev().find_map(assistant_text)
}

/// Last non-empty assistant text in a newest-first `SessionMessagePage`.
pub fn page_last_assistant_text(page: &SessionMessagePage) -> Option<String> {
    if unsupported(&page.data).is_some() {
        return None;
    }
    page.data.iter().find_map(assistant_text)
}

fn assistant_text(message: &VibestUiMessage) -> Option<String> {
    if message.role != Role::Assistant {
        return None;
    }
    let joined = message
        .parts
        .iter()
        .filter_map(|part| match part {
            Part::Text(part) => Some(part.text.trim()),
            _ => None,
        })
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    (!joined.is_empty()).then_some(joined)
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

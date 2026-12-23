//! The conversation of a session, for every view that shows it: the pages vibestd answers of its transcript, read again
//! when the session says that it changed and when its machine connects again, and older pages when the person scrolls
//! up (packages/app-api/src/transcript.ts keeps the same rules).

use std::collections::HashMap;
use std::sync::Arc;

use gpui_kit::{Context, EventEmitter, Task};
use serde::Deserialize;
use serde_json::Value;
use vibest_api::types::{
    SessionTranscript, SessionTranscriptAnswer, SessionTranscriptLivePartsItem, SessionTranscriptTurn, VibestUiMessage,
};
use vibest_api::{Client, Error, Target, TranscriptQuery};
use vibest_state::chat::{Chat, Item, Message, Outcome, Sender, Turn, TurnResult, Waiting};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::transcript::{Answer, Queue, Requests, chat, set_live, unsupported};

use crate::live::{Snapshot, now};

pub struct Conversation {
    client: Client,
    environment_id: String,
    session_id: String,
    /// What was read, the oldest first.
    messages: Vec<VibestUiMessage>,
    turns: Vec<SessionTranscriptTurn>,
    /// Where the older messages end; None when there are none.
    before: Option<String>,
    /// Where the next read of newer messages starts; None before the first page.
    after: Option<String>,
    /// How often the session's conversation changed and its machine connected, as the last snapshot said.
    heard: (u64, u64),
    /// Newer messages are wanted.
    stale: bool,
    /// Older messages are wanted.
    older: bool,
    reading: bool,
    /// Whether vibestd can read the conversation; None until it answered.
    readable: Option<bool>,
    /// What the agent is writing that the transcript does not have yet.
    live: Vec<SessionTranscriptLivePartsItem>,
    /// The transcript has what the agent wrote: the newer messages take its place.
    live_ends: bool,
    /// Follows what the agent is writing while the conversation is on screen.
    following: Option<Task<()>>,
    seed: Seed,
    chat: Chat,
    /// How many messages were sent from here, for their ids.
    sent: usize,
}

/// What a fixture says of a conversation that the client does not read from vibestd yet.
// ponytail: what waits and what is asked come from vibestd in the next steps of I-592.
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Seed {
    queue: Queue,
    requests: Requests,
}

/// The turns of the conversation that changed.
pub enum Changed {
    /// The turn at this place is new or another one.
    Turn(usize),
    /// So many older turns came in before the first one.
    Older(usize),
    /// Every turn may be another one.
    All,
}

impl EventEmitter<Changed> for Conversation {}

/// Whether vibestd can read the conversation; a session whose conversation it cannot read shows its terminal.
pub struct Readable(pub bool);

impl EventEmitter<Readable> for Conversation {}

impl Conversation {
    /// Reads the first page at once.
    pub fn new(
        client: Client,
        environment_id: &str,
        session_id: &str,
        snapshot: &Snapshot,
        seed: Seed,
        cx: &mut Context<Self>,
    ) -> Self {
        let mut conversation = Self {
            client,
            environment_id: environment_id.into(),
            session_id: session_id.into(),
            messages: vec![],
            turns: vec![],
            before: None,
            after: None,
            heard: (0, 0),
            stale: true,
            older: false,
            reading: false,
            readable: None,
            live: vec![],
            live_ends: false,
            following: None,
            seed,
            chat: Chat::default(),
            sent: 0,
        };
        conversation.heard = conversation.heard_in(snapshot);
        conversation.read(cx);
        conversation
    }

    fn heard_in(&self, snapshot: &Snapshot) -> (u64, u64) {
        let key = session_tab_key(&self.environment_id, &self.session_id);
        let changed = snapshot.transcripts.get(&key).copied().unwrap_or_default();
        let connected = snapshot
            .connections
            .get(&self.environment_id)
            .copied()
            .unwrap_or_default();
        (changed, connected)
    }

    /// Reads the newer messages when the snapshot says that there are some, or may be. A machine that connected again
    /// is followed again.
    pub fn hear(&mut self, snapshot: &Snapshot, cx: &mut Context<Self>) {
        let heard = self.heard_in(snapshot);
        if heard == self.heard {
            return;
        }
        let connected = heard.1 != self.heard.1;
        self.heard = heard;
        self.stale = true;
        self.read(cx);
        if connected && self.following.is_some() {
            self.follow(cx);
        }
    }

    /// Follows what the agent is writing while the conversation is on screen, and drops it when not.
    pub fn follow_live(&mut self, on: bool, cx: &mut Context<Self>) {
        if on == self.following.is_some() {
            return;
        }
        match on {
            true => self.follow(cx),
            false => {
                self.following = None;
                self.live.clear();
                self.show(cx);
            }
        }
    }

    /// What was written meanwhile is in the transcript: it is read once.
    fn follow(&mut self, cx: &mut Context<Self>) {
        self.live.clear();
        self.live_ends = false;
        if self.readable.is_some() {
            self.stale = true;
            self.read(cx);
        }
        let (client, target) = (self.client.clone(), Target::environment(&self.environment_id));
        let session_id = self.session_id.clone();
        self.following = Some(cx.spawn(async move |this, cx| {
            let Ok(mut live) = client.session_live(&target, &session_id).await else {
                return;
            };
            while let Some(Ok(item)) = live.next().await {
                if this.update(cx, |this, cx| this.take_live(item.parts, cx)).is_err() {
                    return;
                }
            }
        }));
    }

    fn take_live(&mut self, parts: Vec<SessionTranscriptLivePartsItem>, cx: &mut Context<Self>) {
        if parts.is_empty() {
            self.live_ends = true;
            self.stale = true;
            self.read(cx);
            return;
        }
        self.live_ends = false;
        self.live = parts;
        self.show(cx);
    }

    /// Reads the page before the first one, if there is one.
    pub fn read_older(&mut self, cx: &mut Context<Self>) {
        if self.before.is_some() {
            self.older = true;
            self.read(cx);
        }
    }

    /// Reads one page at a time: the newer messages first, then the older ones.
    fn read(&mut self, cx: &mut Context<Self>) {
        if self.reading {
            return;
        }
        let query = if self.stale {
            self.stale = false;
            match &self.after {
                Some(after) => TranscriptQuery::After(after.clone()),
                None => TranscriptQuery::First,
            }
        } else if self.older
            && let Some(before) = &self.before
        {
            TranscriptQuery::Before(before.clone())
        } else {
            return;
        };
        self.reading = true;
        let (client, target) = (self.client.clone(), Target::environment(&self.environment_id));
        let session_id = self.session_id.clone();
        cx.spawn(async move |this, cx| {
            let answer = client.session_transcript(&target, &session_id, &query).await;
            let _ = this.update(cx, |this, cx| {
                this.reading = false;
                this.take(&query, answer, cx);
                this.read(cx);
            });
        })
        .detach();
    }

    fn take(
        &mut self,
        query: &TranscriptQuery,
        answer: Result<SessionTranscriptAnswer, Error>,
        cx: &mut Context<Self>,
    ) {
        let first = *query == TranscriptQuery::First;
        let page = match answer {
            Ok(SessionTranscriptAnswer::Variant0(page)) => page,
            Ok(_) => return,
            Err(_) => {
                if first {
                    self.set_readable(false, cx);
                }
                return;
            }
        };
        if !matches!(query, TranscriptQuery::Before(_)) && self.live_ends {
            self.live_ends = false;
            self.live.clear();
        }
        match query {
            TranscriptQuery::Before(_) => self.add_older(page),
            _ if first || page.replaced => {
                self.set_readable(!unsupported(&page), cx);
                self.messages = page.messages;
                self.turns = page.turns;
                self.before = page.cursor.before;
                self.after = page.cursor.after;
            }
            _ => self.add_newer(page),
        }
        self.show(cx);
    }

    fn add_older(&mut self, page: SessionTranscript) {
        self.older = false;
        let messages = page.messages.into_iter();
        let messages: Vec<_> = messages
            .filter(|m| !self.messages.iter().any(|known| known.id == m.id))
            .collect();
        self.messages.splice(0..0, messages);
        let turns = page.turns.into_iter();
        let turns: Vec<_> = turns
            .filter(|turn| !self.turns.iter().any(|known| known.execution_id == turn.execution_id))
            .collect();
        self.turns.splice(0..0, turns);
        self.before = page.cursor.before;
    }

    /// The newer page has the last turn again, as it is now.
    fn add_newer(&mut self, page: SessionTranscript) {
        self.messages
            .retain(|m| !page.messages.iter().any(|new| new.id == m.id));
        self.messages.extend(page.messages);
        self.turns
            .retain(|turn| !page.turns.iter().any(|new| new.execution_id == turn.execution_id));
        self.turns.extend(page.turns);
        self.after = page.cursor.after.or(self.after.take());
    }

    fn set_readable(&mut self, readable: bool, cx: &mut Context<Self>) {
        if self.readable != Some(readable) {
            self.readable = Some(readable);
            cx.emit(Readable(readable));
        }
    }

    /// Draws the chat again from what was read, and tells the views which turns changed.
    fn show(&mut self, cx: &mut Context<Self>) {
        let mut chat = Chat {
            requests: self.seed.requests.data.clone(),
            ..chat(&self.messages, &self.turns, &self.seed.queue.data)
        };
        set_live(&mut chat, &self.live);
        let old = std::mem::replace(&mut self.chat, chat);
        let new = &self.chat.turns;
        let older = match old.turns.first() {
            Some(first) => new.iter().position(|turn| turn.id == first.id),
            None => Some(0),
        };
        match older.filter(|older| new.len() >= older + old.turns.len()) {
            Some(older) => {
                if older > 0 {
                    cx.emit(Changed::Older(older));
                }
                for (at, turn) in new.iter().enumerate().skip(older) {
                    if old.turns.get(at - older) != Some(turn) {
                        cx.emit(Changed::Turn(at));
                    }
                }
            }
            None => cx.emit(Changed::All),
        }
        cx.notify();
    }

    pub fn chat(&self) -> &Chat {
        &self.chat
    }

    /// Whether its first page came in.
    pub fn was_read(&self) -> bool {
        self.readable == Some(true)
    }

    /// Gives the agent a message. While it works the message waits for the end of the turn, unless it goes in at once.
    pub fn send(&mut self, text: String, at_once: bool, cx: &mut Context<Self>) {
        self.sent += 1;
        let id = format!("sent-{}", self.sent);
        if self.chat.working() && !at_once {
            self.chat.waiting.push(Waiting {
                id,
                from: Sender::Person,
                text,
            });
        } else {
            self.hand_over(id, Sender::Person, text, cx);
        }
        cx.notify();
    }

    fn hand_over(&mut self, id: String, from: Sender, text: String, cx: &mut Context<Self>) {
        if !self.chat.working() {
            self.chat.turns.push(Turn {
                id: format!("turn-{id}"),
                started_at: now(),
                ended_at: None,
                outcome: Outcome::Done,
                error: None,
                result: TurnResult::default(),
                items: vec![],
            });
        }
        let last = self.chat.turns.len() - 1;
        self.chat.turns[last].items.push(Arc::new(Item::Message(Message {
            id,
            from,
            text: text.into(),
            sent_at: now(),
        })));
        cx.emit(Changed::Turn(last));
    }

    pub fn stop(&mut self, cx: &mut Context<Self>) {
        let Some(last) = self.chat.turns.len().checked_sub(1).filter(|_| self.chat.working()) else {
            return;
        };
        let turn = &mut self.chat.turns[last];
        turn.ended_at = Some(now());
        turn.outcome = Outcome::Stopped;
        cx.emit(Changed::Turn(last));
        cx.notify();
    }

    /// Takes a waiting message back.
    pub fn take_back(&mut self, id: &str, cx: &mut Context<Self>) -> Option<Waiting> {
        let at = self.chat.waiting.iter().position(|waiting| waiting.id == id)?;
        cx.notify();
        Some(self.chat.waiting.remove(at))
    }

    /// Answers what the agent asks.
    // ponytail: the fixture drops the answer; vibestd gets it once the client talks to it.
    pub fn answer(&mut self, request_id: &str, _: Answer, cx: &mut Context<Self>) {
        self.chat.requests.retain(|request| request.request_id != request_id);
        cx.notify();
    }

    /// Gives the agent a waiting message at once.
    pub fn send_now(&mut self, id: &str, cx: &mut Context<Self>) {
        if let Some(Waiting { id, from, text }) = self.take_back(id, cx) {
            self.hand_over(id, from, text, cx);
        }
    }
}

/// What the conversations of a fixture have that the client does not read from vibestd yet, by the key of their
/// session's tab.
pub fn seeds_in_fixture(fixture: &Value) -> HashMap<String, Seed> {
    let chats = fixture["chats"].as_object().into_iter().flatten();
    let of_environment = chats.flat_map(|(environment_id, chats)| {
        let chats = chats.as_object().into_iter().flatten();
        chats.map(move |(session_id, value)| {
            let seed = Seed::deserialize(value).unwrap_or_else(|e| panic!("the chat of {session_id}: {e}"));
            (session_tab_key(environment_id, session_id), seed)
        })
    });
    of_environment.collect()
}

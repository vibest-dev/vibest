//! The conversation of a session, for every view that shows it. Until vibestd has one for all harnesses it comes from a
//! fixture (fixtures/chat.json), and what the person does changes it only here.

use std::collections::HashMap;
use std::sync::Arc;

use gpui_kit::{Context, EventEmitter};
use serde::Deserialize as _;
use serde_json::Value;
use vibest_state::chat::{Chat, Item, Message, Outcome, Sender, Turn, TurnResult, Waiting};
use vibest_state::project_tabs::session_tab_key;

use crate::live::now;

pub struct Conversation {
    chat: Chat,
    /// How many messages were sent from here, for their ids.
    sent: usize,
}

/// The turn at this place is new or another one.
pub struct TurnChanged(pub usize);

impl EventEmitter<TurnChanged> for Conversation {}

impl Conversation {
    pub fn new(chat: Chat) -> Self {
        Self { chat, sent: 0 }
    }

    pub fn chat(&self) -> &Chat {
        &self.chat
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
                doing: None,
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
        cx.emit(TurnChanged(last));
    }

    pub fn stop(&mut self, cx: &mut Context<Self>) {
        let Some(last) = self.chat.turns.len().checked_sub(1).filter(|_| self.chat.working()) else {
            return;
        };
        let turn = &mut self.chat.turns[last];
        turn.ended_at = Some(now());
        turn.outcome = Outcome::Stopped;
        cx.emit(TurnChanged(last));
        cx.notify();
    }

    /// Takes a waiting message back.
    pub fn take_back(&mut self, id: &str, cx: &mut Context<Self>) -> Option<Waiting> {
        let at = self.chat.waiting.iter().position(|waiting| waiting.id == id)?;
        cx.notify();
        Some(self.chat.waiting.remove(at))
    }

    /// Gives the agent a waiting message at once.
    pub fn send_now(&mut self, id: &str, cx: &mut Context<Self>) {
        if let Some(Waiting { id, from, text }) = self.take_back(id, cx) {
            self.hand_over(id, from, text, cx);
        }
    }

    pub fn change(&mut self, id: &str, text: String, cx: &mut Context<Self>) {
        if let Some(waiting) = self.chat.waiting.iter_mut().find(|waiting| waiting.id == id) {
            waiting.text = text;
            cx.notify();
        }
    }

    /// Moves a waiting message to this place in the queue.
    pub fn move_to(&mut self, id: &str, at: usize, cx: &mut Context<Self>) {
        if let Some(waiting) = self.take_back(id, cx) {
            let at = at.min(self.chat.waiting.len());
            self.chat.waiting.insert(at, waiting);
        }
    }
}

/// The conversations a fixture has, by the key of their session's tab.
pub fn in_fixture(fixture: &Value) -> HashMap<String, Chat> {
    let chats = fixture["chats"].as_object().into_iter().flatten();
    let of_environment = chats.flat_map(|(environment_id, chats)| {
        let chats = chats.as_object().into_iter().flatten();
        chats.map(move |(session_id, chat)| {
            let chat = Chat::deserialize(chat).unwrap_or_else(|e| panic!("the chat of {session_id}: {e}"));
            (session_tab_key(environment_id, session_id), chat)
        })
    });
    of_environment.collect()
}

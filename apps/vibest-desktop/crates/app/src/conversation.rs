//! The conversation of a session, for every view that shows it: the pages vibestd answers of its transcript, read again
//! when the session says that it changed and when its machine connects again, and older pages when the person scrolls
//! up (packages/app-api/src/transcript.ts keeps the same rules).

use std::sync::Arc;

use gpui_kit::{Context, EventEmitter, Task};
use vibest_api::types::{
    HarnessModel, SessionAck, SessionChat, SessionChatAsked, SessionChatControl, SessionQueuedMessage, SessionRequest,
    SessionRequestAnswer, SessionSendInput, SessionSendInputDelivery, SessionSendInputFilesItem, SessionTranscript,
    SessionTranscriptAnswer, SessionTranscriptLivePartsItem, SessionTranscriptTurn, VibestUiMessage,
};
use vibest_api::{Client, Error, Target, TranscriptQuery};
use vibest_state::chat::{Chat, Item, Message, Outcome, Sender, Turn, TurnResult};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::transcript::{chat, drop_arrived, set_live, unsupported};

use crate::live::{Heard, Snapshot, now};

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
    /// What changed of the session and how often its machine connected, as the last snapshot said.
    heard: (Heard, u64),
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
    /// It was not followed for a while: the transcript may have what the agent wrote meanwhile.
    unfollowed: bool,
    /// What waits for the session, the next one first.
    queue: Vec<SessionQueuedMessage>,
    /// The texts sent from here that neither the conversation nor the queue has yet.
    echoes: Vec<Echo>,
    /// How many messages were sent from here, for their ids.
    sent: usize,
    /// What the agent asks and waits for, the first one first.
    requests: Vec<SessionRequest>,
    /// The session's harness and provider, whose models the agent can change to.
    harness: String,
    provider: Option<String>,
    /// What the agent runs with and what the chat can change of it; None until it was read.
    agent: Option<SessionChat>,
    models: Vec<HarnessModel>,
    chat: Chat,
}

/// A text sent from here that the conversation does not have yet.
struct Echo {
    id: usize,
    text: String,
    at: i64,
}

/// A message taken back: its text and files.
pub type Draft = (String, Vec<SessionSendInputFilesItem>);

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
        cx: &mut Context<Self>,
    ) -> Self {
        let mut sessions = snapshot.state.sessions.iter();
        let session = sessions.find(|s| s.environment_id() == environment_id && s.id() == session_id);
        let (harness, provider) = session.map_or((String::new(), None), |s| {
            (s.session.harness.clone(), s.session.provider.clone())
        });
        let mut conversation = Self {
            client,
            environment_id: environment_id.into(),
            session_id: session_id.into(),
            messages: vec![],
            turns: vec![],
            before: None,
            after: None,
            heard: Default::default(),
            stale: true,
            older: false,
            reading: false,
            readable: None,
            live: vec![],
            live_ends: false,
            following: None,
            unfollowed: false,
            queue: vec![],
            echoes: vec![],
            sent: 0,
            requests: vec![],
            harness,
            provider,
            agent: None,
            models: vec![],
            chat: Chat::default(),
        };
        conversation.heard = conversation.heard_in(snapshot);
        conversation.read(cx);
        conversation
    }

    fn heard_in(&self, snapshot: &Snapshot) -> (Heard, u64) {
        let key = session_tab_key(&self.environment_id, &self.session_id);
        let changed = snapshot.heard.get(&key).copied().unwrap_or_default();
        let connected = snapshot
            .connections
            .get(&self.environment_id)
            .copied()
            .unwrap_or_default();
        (changed, connected)
    }

    /// Reads the newer messages and the queue when the snapshot says that they changed, or may have: a machine that
    /// connected again may have missed saying so, and is followed again.
    pub fn hear(&mut self, snapshot: &Snapshot, cx: &mut Context<Self>) {
        let (heard, connections) = self.heard_in(snapshot);
        let (was, connected) = std::mem::replace(&mut self.heard, (heard, connections));
        let again = connections != connected;
        if again || heard.transcript != was.transcript {
            self.stale = true;
            self.read(cx);
        }
        if !self.was_read() {
            return;
        }
        if again || heard.queue != was.queue {
            self.read_queue(cx);
        }
        if again || heard.requests != was.requests {
            self.read_requests(cx);
        }
        if again || heard.chat != was.chat {
            self.read_agent(cx);
        }
        if again && self.following.is_some() {
            self.follow(cx);
        }
    }

    /// Reads what the agent asks: one answered in its terminal is gone.
    fn read_requests(&mut self, cx: &mut Context<Self>) {
        let (client, target, session_id) = self.target();
        cx.spawn(async move |this, cx| {
            let Ok(requests) = client.session_requests(&target, &session_id).await else {
                return;
            };
            let _ = this.update(cx, |this, cx| {
                this.requests = requests.data;
                cx.notify();
            });
        })
        .detach();
    }

    /// Reads what the agent runs with, and the models it can change to once vibestd says that it can.
    fn read_agent(&mut self, cx: &mut Context<Self>) {
        let (client, target, session_id) = self.target();
        let harness = self
            .models
            .is_empty()
            .then(|| (self.harness.clone(), self.provider.clone()));
        cx.spawn(async move |this, cx| {
            let Ok(agent) = client.session_chat(&target, &session_id).await else {
                return;
            };
            let models = match (harness, &agent.changes) {
                (Some((harness, provider)), Some(_)) => {
                    let models = client.harness_models(&target, &harness, provider.as_deref()).await;
                    models.ok()
                }
                _ => None,
            };
            let _ = this.update(cx, |this, cx| {
                this.agent = Some(agent);
                if let Some(models) = models {
                    this.models = models;
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Reads what waits for the session. A text sent from here that waits is shown there.
    fn read_queue(&mut self, cx: &mut Context<Self>) {
        let (client, target, session_id) = self.target();
        cx.spawn(async move |this, cx| {
            let Ok(queue) = client.session_queue(&target, &session_id).await else {
                return;
            };
            let _ = this.update(cx, |this, cx| {
                let waits = |echo: &Echo| queue.data.iter().any(|queued| queued.text == echo.text);
                this.echoes.retain(|echo| !waits(echo));
                this.queue = queue.data;
                this.show(cx);
            });
        })
        .detach();
    }

    /// Follows what the agent is writing while the conversation is on screen, and drops it when not.
    pub fn follow_live(&mut self, on: bool, cx: &mut Context<Self>) {
        if on == self.following.is_some() {
            return;
        }
        match on {
            true => {
                if std::mem::take(&mut self.unfollowed) {
                    self.stale = true;
                    self.read(cx);
                }
                self.follow(cx);
            }
            false => {
                self.following = None;
                self.unfollowed = true;
                self.live.clear();
                self.show(cx);
            }
        }
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        self.live.clear();
        self.live_ends = false;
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
                drop_arrived(&mut self.echoes, |echo| echo.text.as_str(), &page.messages);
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
        let known = &self.messages;
        let arrived = page
            .messages
            .iter()
            .filter(|m| !known.iter().any(|known| known.id == m.id));
        drop_arrived(&mut self.echoes, |echo| echo.text.as_str(), arrived);
        self.messages
            .retain(|m| !page.messages.iter().any(|new| new.id == m.id));
        self.messages.extend(page.messages);
        self.turns
            .retain(|turn| !page.turns.iter().any(|new| new.execution_id == turn.execution_id));
        self.turns.extend(page.turns);
        self.after = page.cursor.after.or(self.after.take());
    }

    /// Once vibestd could read the conversation, what waits and what the agent asks are read too.
    fn set_readable(&mut self, readable: bool, cx: &mut Context<Self>) {
        if self.readable == Some(readable) {
            return;
        }
        self.readable = Some(readable);
        cx.emit(Readable(readable));
        if readable {
            self.read_queue(cx);
            self.read_requests(cx);
            self.read_agent(cx);
        }
    }

    /// Draws the chat again from what was read, and tells the views which turns changed.
    fn show(&mut self, cx: &mut Context<Self>) {
        let mut chat = chat(&self.messages, &self.turns, &self.queue);
        set_live(&mut chat, &self.live);
        for echo in &self.echoes {
            if !chat.working() {
                chat.turns.push(Turn {
                    id: format!("turn-echo-{}", echo.id),
                    started_at: echo.at,
                    ended_at: None,
                    outcome: Outcome::Done,
                    error: None,
                    result: TurnResult::default(),
                    items: vec![],
                });
            }
            let turn = chat.turns.last_mut().expect("a turn goes on");
            turn.items.push(Arc::new(Item::Message(Message {
                id: format!("echo-{}", echo.id),
                from: Sender::Person,
                text: echo.text.as_str().into(),
                sent_at: echo.at,
                sending: true,
            })));
        }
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

    pub fn requests(&self) -> &[SessionRequest] {
        &self.requests
    }

    pub fn agent(&self) -> Option<&SessionChat> {
        self.agent.as_ref()
    }

    pub fn models(&self) -> &[HarnessModel] {
        &self.models
    }

    pub fn harness(&self) -> &str {
        &self.harness
    }

    /// Whether it shows the session as it is now: its first page came in and nothing that changed waits to be read.
    pub fn is_current(&self) -> bool {
        self.was_read() && !self.stale && !self.reading
    }

    /// Whether its first page came in.
    pub fn was_read(&self) -> bool {
        self.readable == Some(true)
    }

    fn target(&self) -> (Client, Target, String) {
        let target = Target::environment(&self.environment_id);
        (self.client.clone(), target, self.session_id.clone())
    }

    /// Gives the agent a message. While it works the message waits for the end of the turn, unless it goes in at once.
    /// Its text shows until the conversation or the queue has it, or vibestd does not take it.
    pub fn send(
        &mut self,
        text: String,
        files: Vec<SessionSendInputFilesItem>,
        at_once: bool,
        cx: &mut Context<Self>,
    ) -> Task<Result<SessionAck, Error>> {
        self.sent += 1;
        let id = self.sent;
        if !text.is_empty() && self.was_read() {
            let echo = Echo {
                id,
                text: text.clone(),
                at: now(),
            };
            self.echoes.push(echo);
            self.show(cx);
        }
        let delivery = match at_once {
            true => SessionSendInputDelivery::Steer,
            false => SessionSendInputDelivery::Queue,
        };
        let input = SessionSendInput {
            actor: None,
            delivery: Some(delivery),
            files: (!files.is_empty()).then_some(files),
            request_id: None,
            text,
        };
        let (client, target, session_id) = self.target();
        cx.spawn(async move |this, cx| {
            let sent = client.session_send(&target, &session_id, &input).await;
            if sent.is_err() {
                let _ = this.update(cx, |this, cx| {
                    this.echoes.retain(|echo| echo.id != id);
                    this.show(cx);
                });
            }
            sent
        })
    }

    /// Stops the agent's turn; the conversation says when it ended.
    pub fn stop(&mut self, cx: &mut Context<Self>) {
        let (client, target, session_id) = self.target();
        cx.spawn(async move |_, _| {
            let _ = client.session_interrupt(&target, &session_id).await;
        })
        .detach();
    }

    /// Takes a waiting message back before the agent gets it.
    pub fn take_back(&mut self, id: &str, cx: &mut Context<Self>) -> Task<Result<Draft, Error>> {
        let message_id: i64 = id.parse().unwrap_or_default();
        let (client, target, session_id) = self.target();
        cx.spawn(async move |this, cx| {
            let taken = client.session_take_back(&target, &session_id, message_id).await?;
            let _ = this.update(cx, |this, cx| {
                this.queue.retain(|queued| queued.message_id != message_id);
                this.show(cx);
            });
            let files = taken.files.into_iter();
            let files = files.map(|file| SessionSendInputFilesItem {
                content: file.content,
                name: file.name,
            });
            Ok::<Draft, Error>((taken.text, files.collect()))
        })
    }

    /// Gives the agent a waiting message at once. One that vibestd took back but does not take again is handed back,
    /// with why.
    pub fn send_now(&mut self, id: &str, cx: &mut Context<Self>) -> Task<Result<(), (Draft, Error)>> {
        let taking = self.take_back(id, cx);
        cx.spawn(async move |this, cx| {
            let Ok((text, files)) = taking.await else {
                return Ok(());
            };
            let sending = this.update(cx, |this, cx| this.send(text.clone(), files.clone(), true, cx));
            match sending {
                Ok(sending) => sending.await.map(|_| ()).map_err(|error| ((text, files), error)),
                Err(_) => Ok(()),
            }
        })
    }

    /// Changes the agent's model or effort, or gives it a command of the chat. It waits until the agent says what became
    /// of it, which is read again with the rest of what the agent runs with.
    pub fn control(
        &mut self,
        control: SessionChatControl,
        cx: &mut Context<Self>,
    ) -> Task<Result<SessionChatAsked, Error>> {
        let (client, target, session_id) = self.target();
        cx.spawn(async move |this, cx| {
            let asked = client.session_control(&target, &session_id, &control).await?;
            let _ = this.update(cx, |this, cx| {
                if let Some(agent) = &mut this.agent {
                    agent.controls.push(asked.clone());
                }
                cx.notify();
            });
            Ok::<_, Error>(asked)
        })
    }

    /// Answers what the agent asks. When vibestd does not take the answer, what is still open is read again.
    pub fn answer(&mut self, request_id: &str, answer: SessionRequestAnswer, cx: &mut Context<Self>) {
        self.requests.retain(|request| request.request_id != request_id);
        cx.notify();
        let (client, target, session_id) = self.target();
        let request_id = request_id.to_string();
        cx.spawn(async move |this, cx| {
            if client
                .session_answer(&target, &session_id, &request_id, &answer)
                .await
                .is_err()
            {
                let _ = this.update(cx, |this, cx| this.read_requests(cx));
            }
        })
        .detach();
    }
}

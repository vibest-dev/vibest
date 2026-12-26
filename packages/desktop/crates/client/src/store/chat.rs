//! The conversations of sessions, for the panes that show one, and what the person says there. What a page changes and
//! where a message shows is worked out in `vibest_state::chat`.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use tokio::sync::broadcast::{self, error::RecvError};
use vibest_api::types::{
    SessionRequestAnswer, SessionRequests, SessionSendInput, SessionSendInputDelivery, SessionSendInputFilesItem,
    SessionTranscriptAnswer, SessionTranscriptPart,
};
use vibest_api::{Client, Error, Target, TranscriptQuery};
use vibest_state::agents::agent_status;
use vibest_state::chat::{Chat, Doing};
use vibest_state::composer::Letter;
use vibest_state::live::Live;
use vibest_state::model::{AgentStatus, HERE_WITHIN, environment_down, environment_place};
use vibest_state::split_layout::{environment_of, terminal_of};
use vibest_state::watch::News;

use super::chat_controls::Running;
use super::chat_live::bytes_of;
use super::{Event, Store};
use crate::live::now;
use crate::work::Job;

/// So many conversations are kept that are not on screen.
const KEPT: usize = 8;
/// So long after a page the next one is asked for while the agent works: it does not say when a step ends.
pub(super) const AGAIN: Duration = Duration::from_secs(2);

/// A conversation that is read.
#[derive(Default)]
pub(super) struct Reading {
    /// The key of its pane.
    pane: String,
    /// None until the first page came, or did not.
    pub(super) chat: Option<Chat>,
    pub(super) running: Running,
    /// Its vibestd does not know the calls of a chat.
    pub(super) is_old: bool,
    /// The whole steps that were opened, by the `ref` of the step.
    parts: HashMap<String, Arc<SessionTranscriptPart>>,
    /// The pictures that were read, by the `ref` of their part.
    files: HashMap<String, Arc<[u8]>>,
    /// What the agent is writing.
    pub(super) live: Live,
    /// Follows that, while the conversation is on screen.
    pub(super) writes: Option<Job<()>>,
    /// A page is under way.
    is_reading: bool,
    /// The messages that came or changed are wanted.
    is_stale: bool,
    /// The page before the first message is wanted.
    wants_older: bool,
    /// So many messages are under way to vibestd. No page is asked for until it has them.
    sending: usize,
    /// Hears what changes, while the conversation is on screen.
    pub(super) hears: Option<Job<()>>,
    /// It is looked at again soon.
    is_timed: bool,
    was_working: bool,
}

impl Store {
    /// Where what changes of the conversations is told.
    pub fn follow_news(&mut self, news: broadcast::Sender<News>) {
        self.news = news;
        self.hear_asked();
    }

    /// Whether the session in a pane shows its conversation; it shows its terminal until the person switches.
    pub fn is_chat(&self, pane: &str) -> bool {
        self.views.is_chat(pane)
    }

    /// Whether what runs in a pane has a conversation to switch to.
    pub fn has_chat(&self, pane: &str) -> bool {
        terminal_of(pane).is_none()
    }

    /// Shows the conversation of the session in a pane, or its terminal, and gives it the keyboard. It is shown again
    /// after a restart.
    pub fn switch_chat(&mut self, pane: &str, is_chat: bool) {
        if self.has_chat(pane) {
            self.views.show(pane, is_chat);
            self.arrange_panes(|layout| layout.focus(pane));
            self.events.push(Event::TerminalChosen);
        }
    }

    /// The conversation of the session in a pane; None until its first page was read.
    pub fn chat(&self, pane: &str) -> Option<&Chat> {
        self.reading(pane)?.chat.as_ref()
    }

    /// Why the conversation of the session in a pane has nothing to show; None when it has something, and in a session
    /// where nothing was said yet.
    pub fn chat_unread(&self, pane: &str) -> Option<String> {
        let reading = self.reading(pane)?;
        let (state, on) = (&self.snapshot.state, environment_of(pane)?);
        let Some(chat) = &reading.chat else {
            return environment_down(state, on);
        };
        if reading.is_old && chat.messages.is_empty() {
            let machine = environment_place(state, on).label;
            let machine = machine.as_deref().unwrap_or(HERE_WITHIN);
            return Some(format!(
                "The Vibest on {machine} is too old for the chat. The terminal still works."
            ));
        }
        chat.unread.clone()
    }

    /// A whole step that was read, by its `ref`.
    pub fn chat_part(&self, pane: &str, part: &str) -> Option<&Arc<SessionTranscriptPart>> {
        self.reading(pane)?.parts.get(part)
    }

    /// The bytes of a picture that was read or is in a message that is sent now, by the `ref` of its part.
    pub fn chat_file(&self, pane: &str, part: &str) -> Option<&Arc<[u8]>> {
        let reading = self.reading(pane)?;
        let sent = || reading.chat.as_ref()?.sent_file(part);
        reading.files.get(part).or_else(sent)
    }

    /// Whether the agent in a pane is in a turn, so that a message waits and there is something to stop.
    pub fn is_busy(&self, pane: &str) -> bool {
        matches!(
            agent_status(&self.groups, pane),
            Some(AgentStatus::Working | AgentStatus::Blocked)
        )
    }

    /// What the agent in a pane does, for the line at the end of its conversation.
    pub fn doing(&self, pane: &str) -> Option<Doing> {
        self.chat(pane)?.doing(agent_status(&self.groups, pane)?)
    }

    /// Reads the conversation of the session in a pane, and follows it until `hide_chat`.
    pub fn show_chat(&mut self, pane: &str) {
        let at = self.chats.iter().position(|reading| reading.pane == pane);
        let reading = at.map(|at| self.chats.remove(at));
        let mut reading = reading.unwrap_or_else(|| Reading {
            pane: pane.into(),
            ..Reading::default()
        });
        reading.hears = Some(self.hear_chat(pane));
        self.chats.push(reading);
        if self.chat(pane).is_some() {
            self.read_requests(pane);
        }
        self.read_runs(pane);
        self.refresh_chat(pane);
        self.follow_live(pane);
    }

    /// The panes on screen that show a conversation.
    pub fn shown_chats(&self) -> impl Iterator<Item = &str> {
        let shown = self.chats.iter().filter(|reading| reading.hears.is_some());
        shown.map(|reading| reading.pane.as_str())
    }

    /// Follows a conversation no more: it went off the screen.
    pub fn hide_chat(&mut self, pane: &str) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.hears = None;
            reading.writes = None;
            reading.live.stop();
        }
        let hidden = self.chats.iter().filter(|reading| reading.hears.is_none()).count();
        let oldest = self.chats.iter().position(|reading| reading.hears.is_none());
        if let Some(oldest) = oldest.filter(|_| hidden > KEPT) {
            self.chats.remove(oldest);
        }
    }

    /// Reads the page before the first message, if there is one.
    pub fn read_older_chat(&mut self, pane: &str) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.wants_older = true;
            self.read_chat(pane);
        }
    }

    /// Reads a whole step, for `chat_part`, or a picture, for `chat_file`.
    pub fn read_chat_part(&mut self, pane: &str, part: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let query = TranscriptQuery::Part(part.into());
        let answer = async move { client.session_transcript(&target, &session_id, &query).await };
        let (pane, part) = (pane.to_string(), part.to_string());
        let take = move |store: &mut Self, answer: Result<_, Error>| match answer {
            Ok(SessionTranscriptAnswer::Variant1(content)) => {
                let Some(reading) = store.reading_mut(&pane) else {
                    return;
                };
                if let SessionTranscriptPart::File(file) = &content.part {
                    reading.files.extend(bytes_of(&file.url).map(|bytes| (part, bytes)));
                } else {
                    reading.parts.insert(part, Arc::new(content.part));
                }
            }
            Ok(SessionTranscriptAnswer::Variant0(_)) => {}
            Err(error) => store.fail("Couldn't read the step", error.message()),
        };
        self.after(answer, take).detach();
    }

    /// Sends the agent a message, which shows at once. It comes back when there is no session to send it to.
    pub(super) fn send_letter(
        &mut self,
        pane: &str,
        letter: Letter,
        delivery: Option<SessionSendInputDelivery>,
    ) -> Result<(), Letter> {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return Err(letter);
        };
        let rests = !self.is_busy(pane);
        let Some(reading) = self.reading_mut(pane) else {
            return Err(letter);
        };
        let id = reading.chat.get_or_insert_default().send(letter.clone(), now(), rests);
        reading.sending += 1;
        let answer = async move {
            let input = input_of(letter, delivery);
            client.session_send(&target, &session_id, &input).await
        };
        let pane = pane.to_string();
        let take = move |store: &mut Self, answer: Result<_, Error>| {
            if answer.is_err() {
                store.forget_errand(&pane);
            }
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            reading.sending = reading.sending.saturating_sub(1);
            if let Some(chat) = &mut reading.chat {
                chat.sent(id, answer.map(drop).map_err(|error| error.message()));
            }
            store.refresh_chat(&pane);
        };
        self.after(answer, take).detach();
        Ok(())
    }

    /// Stops what the agent in a pane does. What waits for it comes next.
    pub fn stop_turn(&mut self, pane: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let answer = async move { client.session_interrupt(&target, &session_id).await };
        let take = |store: &mut Self, answer: Result<_, Error>| {
            if let Err(error) = answer {
                store.fail("Couldn't stop the agent", error.message());
            }
        };
        self.after(answer, take).detach();
    }

    /// Answers what the agent asks. When its terminal was faster, the list without the request says so.
    pub fn reply(&mut self, pane: &str, request_id: &str, answer: SessionRequestAnswer) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let request_id = request_id.to_string();
        let answer = async move {
            let call = client.session_request_reply(&target, &session_id, &request_id, &answer);
            let said = call.await;
            (said, client.session_request_list(&target, &session_id).await)
        };
        let pane = pane.to_string();
        let take = move |store: &mut Self, (said, requests): (Result<(), Error>, _)| {
            match said {
                Err(Error::Api { tag, .. }) if tag == "RequestNotOpen" => {}
                Err(error) => store.fail("Couldn't send the answer", error.message()),
                Ok(()) => {}
            }
            store.take_requests(&pane, requests);
        };
        self.after(answer, take).detach();
    }

    /// Has the conversations on screen follow what the snapshot says of their agents.
    pub(super) fn follow_chats(&mut self) {
        let shown = self.chats.iter().filter(|reading| reading.hears.is_some());
        let shown: Vec<String> = shown.map(|reading| reading.pane.clone()).collect();
        for pane in shown {
            // Its session may be listed only now.
            self.know_runs(&pane);
            self.read_chat(&pane);
            self.pace_chat(&pane);
            self.follow_live(&pane);
        }
    }

    pub(super) fn reading(&self, pane: &str) -> Option<&Reading> {
        self.chats.iter().find(|reading| reading.pane == pane)
    }

    pub(super) fn reading_mut(&mut self, pane: &str) -> Option<&mut Reading> {
        self.chats.iter_mut().find(|reading| reading.pane == pane)
    }

    /// Where the calls about the session in a pane go.
    pub(super) fn session_call(&self, pane: &str) -> Option<(Client, Target, String)> {
        let session = self.session_at(pane)?;
        let target = Target::environment(session.environment_id());
        Some((self.client.clone(), target, session.id().into()))
    }

    /// Reads again what the news of one conversation is about.
    fn hear_chat(&self, pane: &str) -> Job<()> {
        let (mut news, change, wake) = (self.news.subscribe(), self.change.clone(), self.work.wake());
        let pane = pane.to_string();
        self.work.start(async move {
            loop {
                let read: fn(&mut Self, &str) = match news.recv().await {
                    Ok(News::Said(of)) if of == pane => Self::refresh_chat,
                    Ok(News::Asked(of)) if of == pane => Self::read_requests,
                    Ok(News::Model(of)) if of == pane => Self::read_model,
                    Ok(News::Context(of)) if of == pane => Self::read_usage,
                    Ok(News::Commands(of)) if of == pane => Self::read_commands,
                    Ok(News::Connected(on)) if environment_of(&pane) == Some(on.as_str()) => Self::read_all,
                    Ok(_) => continue,
                    Err(RecvError::Lagged(_)) => Self::read_all,
                    Err(RecvError::Closed) => return,
                };
                let pane = pane.clone();
                if change.send(Box::new(move |store| read(store, &pane))).await.is_err() {
                    return;
                }
                wake();
            }
        })
    }

    fn read_all(&mut self, pane: &str) {
        self.refresh_chat(pane);
        self.read_requests(pane);
        self.read_runs(pane);
    }

    /// Reads the messages that came or changed.
    pub(super) fn refresh_chat(&mut self, pane: &str) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.is_stale = true;
            self.read_chat(pane);
        }
    }

    /// Reads one page at a time: the newer messages first, then the older ones.
    fn read_chat(&mut self, pane: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let Some(query) = self.reading_mut(pane).and_then(Reading::next) else {
            return;
        };
        let answer = async move {
            let answer = client.session_transcript(&target, &session_id, &query).await;
            (query, answer)
        };
        let pane = pane.to_string();
        let take = move |store: &mut Self, (query, answer): (TranscriptQuery, _)| {
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            for part in reading.take(&query, answer) {
                store.read_chat_part(&pane, &part);
            }
            if query == TranscriptQuery::First {
                store.read_requests(&pane);
            }
            store.read_chat(&pane);
            store.pace_chat(&pane);
        };
        self.after(answer, take).detach();
    }

    /// Looks again soon while the agent works and the person sees it.
    fn pace_chat(&mut self, pane: &str) {
        let works = agent_status(&self.groups, pane) == Some(AgentStatus::Working);
        let is_seen = self.visible;
        let Some(reading) = self.reading_mut(pane) else {
            return;
        };
        if std::mem::replace(&mut reading.was_working, works)
            && !works
            && let Some(chat) = &mut reading.chat
        {
            chat.rest();
        }
        if !works || !is_seen || reading.is_timed || reading.hears.is_none() {
            return;
        }
        reading.is_timed = true;
        let pane = pane.to_string();
        let look = move |store: &mut Self, ()| {
            if let Some(reading) = store.reading_mut(&pane) {
                reading.is_timed = false;
                store.refresh_chat(&pane);
            }
        };
        self.after(async { tokio::time::sleep(AGAIN).await }, look).detach();
    }

    fn read_requests(&mut self, pane: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let answer = async move { client.session_request_list(&target, &session_id).await };
        let pane = pane.to_string();
        let take = move |store: &mut Self, requests| store.take_requests(&pane, requests);
        self.after(answer, take).detach();
    }

    /// An older vibestd has no list of requests: what its agents ask, only their terminals can answer.
    fn take_requests(&mut self, pane: &str, requests: Result<SessionRequests, Error>) {
        if let Some(chat) = self.reading_mut(pane).and_then(|reading| reading.chat.as_mut()) {
            chat.take_requests(requests.ok().map(|requests| requests.data));
        }
    }
}

/// A letter as vibestd takes it.
pub(super) fn input_of(letter: Letter, delivery: Option<SessionSendInputDelivery>) -> SessionSendInput {
    let files = letter.files.into_iter().map(|file| SessionSendInputFilesItem {
        name: file.name,
        content: STANDARD.encode(file.bytes),
    });
    let files: Vec<_> = files.collect();
    SessionSendInput {
        text: letter.text,
        actor: None,
        delivery,
        files: (!files.is_empty()).then_some(files),
        request_id: None,
    }
}

impl Reading {
    /// The page to ask for now, if one is wanted.
    fn next(&mut self) -> Option<TranscriptQuery> {
        if self.is_reading || self.sending > 0 {
            return None;
        }
        let query = if std::mem::take(&mut self.is_stale) {
            self.live.ask();
            self.chat.as_ref().map_or(TranscriptQuery::First, Chat::newer)
        } else if std::mem::take(&mut self.wants_older) {
            self.chat.as_ref()?.older()?
        } else {
            return None;
        };
        if let Some(chat) = &mut self.chat {
            chat.ask();
        }
        self.is_reading = true;
        Some(query)
    }

    /// Puts a page in its place, and names the opened steps that are different since. What was read stays when a later
    /// page cannot be read.
    fn take(&mut self, query: &TranscriptQuery, answer: Result<SessionTranscriptAnswer, Error>) -> Vec<String> {
        self.is_reading = false;
        self.live.settle();
        match answer {
            Ok(SessionTranscriptAnswer::Variant0(page)) => {
                let chat = self.chat.get_or_insert_default();
                let steps =
                    |chat: &Chat| -> Vec<_> { self.parts.keys().map(|part| chat.step(part).cloned()).collect() };
                let before = steps(chat);
                chat.take(query, page);
                let is_new = before.into_iter().zip(steps(chat)).map(|(before, now)| before != now);
                let parts = self.parts.keys().zip(is_new).filter(|(_, is_new)| *is_new);
                parts.map(|(part, _)| part.clone()).collect()
            }
            Err(error) if *query == TranscriptQuery::First => {
                self.is_old |= error.is_unknown_call();
                self.chat.get_or_insert_default().unread = Some(error.message());
                vec![]
            }
            Ok(SessionTranscriptAnswer::Variant1(_)) | Err(_) => vec![],
        }
    }
}

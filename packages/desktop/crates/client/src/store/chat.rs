//! The conversations of sessions, for the panes that show one. What a page changes is worked out in `vibest_state::chat`.

use std::collections::HashMap;

use vibest_api::types::{SessionRequestAnswer, SessionRequests, SessionTranscriptAnswer, SessionTranscriptPart};
use vibest_api::{Client, Error, Target, TranscriptQuery};
use vibest_state::chat::Chat;

use super::Store;

/// A conversation that is read.
#[derive(Default)]
pub(super) struct Reading {
    /// None until the first page came, or did not.
    chat: Option<Chat>,
    /// The whole steps that were opened, by the `ref` of the step.
    parts: HashMap<String, SessionTranscriptPart>,
    /// A page is under way.
    is_reading: bool,
}

impl Store {
    /// The conversation of the session in a pane; None until its first page was read.
    pub fn chat(&self, pane: &str) -> Option<&Chat> {
        self.chats.get(pane)?.chat.as_ref()
    }

    /// A whole step that was read, by its `ref`.
    pub fn chat_part(&self, pane: &str, part: &str) -> Option<&SessionTranscriptPart> {
        self.chats.get(pane)?.parts.get(part)
    }

    /// Reads the conversation of the session in a pane, which comes on screen.
    pub fn show_chat(&mut self, pane: &str) {
        let query = self.chat(pane).map_or(TranscriptQuery::First, Chat::newer);
        self.chats.entry(pane.into()).or_default();
        self.read_chat(pane, query);
    }

    /// Reads the page before the first message, if there is one.
    pub fn read_older_chat(&mut self, pane: &str) {
        if let Some(query) = self.chat(pane).and_then(Chat::older) {
            self.read_chat(pane, query);
        }
    }

    /// Reads a whole step, for `chat_part`.
    pub fn read_chat_part(&mut self, pane: &str, part: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let query = TranscriptQuery::Part(part.into());
        let answer = async move { client.session_transcript(&target, &session_id, &query).await };
        let (pane, part) = (pane.to_string(), part.to_string());
        let take = move |store: &mut Self, answer: Result<_, Error>| match answer {
            Ok(SessionTranscriptAnswer::Variant1(content)) => {
                if let Some(reading) = store.chats.get_mut(&pane) {
                    reading.parts.insert(part, content.part);
                }
            }
            Ok(SessionTranscriptAnswer::Variant0(_)) => {}
            Err(error) => store.fail("Couldn't read the step", error.message()),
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

    /// Where the calls about the session in a pane go.
    fn session_call(&self, pane: &str) -> Option<(Client, Target, String)> {
        let session = self.session_at(pane)?;
        let target = Target::environment(session.environment_id());
        Some((self.client.clone(), target, session.id().into()))
    }

    /// Reads one page at a time.
    fn read_chat(&mut self, pane: &str, query: TranscriptQuery) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let Some(reading) = self.chats.get_mut(pane).filter(|reading| !reading.is_reading) else {
            return;
        };
        reading.is_reading = true;
        let answer = async move {
            let answer = client.session_transcript(&target, &session_id, &query).await;
            (query, answer)
        };
        let pane = pane.to_string();
        let take = move |store: &mut Self, (query, answer)| {
            if let Some(reading) = store.chats.get_mut(&pane) {
                reading.take(&query, answer);
                store.read_requests(&pane);
            }
        };
        self.after(answer, take).detach();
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
        let chat = self.chats.get_mut(pane).and_then(|reading| reading.chat.as_mut());
        if let (Some(chat), Ok(requests)) = (chat, requests) {
            chat.requests = requests.data;
        }
    }
}

impl Reading {
    /// What was read stays when a later page cannot be read.
    fn take(&mut self, query: &TranscriptQuery, answer: Result<SessionTranscriptAnswer, Error>) {
        self.is_reading = false;
        match answer {
            Ok(SessionTranscriptAnswer::Variant0(page)) => self.chat.get_or_insert_default().take(query, page),
            Ok(SessionTranscriptAnswer::Variant1(_)) => {}
            Err(error) if *query == TranscriptQuery::First => self.chat = Some(Chat::unread(error.message())),
            Err(_) => {}
        }
    }
}

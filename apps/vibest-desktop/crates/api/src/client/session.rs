//! Sessions: lists, a session's screen, last reply and transcript, and messages to it.

use hyper::Method;

use super::{Client, Error, Target, encode, json_body, knows};
use crate::PART_KINDS;
use crate::types::*;

/// A transcript page request: the first page, older messages, messages since a page, or one part's full content.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TranscriptQuery {
    First,
    Before(String),
    After(String),
    Part(String),
}

impl Client {
    /// Sessions of every project.
    pub async fn session_list(&self, target: &Target) -> Result<Vec<SessionInfo>, Error> {
        self.list("/api/session", &[("allProjects", "true")], target).await
    }

    pub async fn session_status(&self, target: &Target) -> Result<SessionStatuses, Error> {
        self.get("/api/session/status".into(), target).await
    }

    pub async fn session_get(&self, target: &Target, session_id: &str) -> Result<SessionResult, Error> {
        self.get(format!("/api/session/{}", encode(session_id)), target).await
    }

    /// `session.read`: the text on the session's terminal screen.
    pub async fn session_read(&self, target: &Target, session_id: &str) -> Result<SessionScreen, Error> {
        self.get(format!("/api/session/{}/read", encode(session_id)), target)
            .await
    }

    /// Leaves out the parts of a newer vibest that this app does not know.
    pub async fn session_transcript(
        &self,
        target: &Target,
        session_id: &str,
        query: &TranscriptQuery,
    ) -> Result<SessionTranscriptAnswer, Error> {
        let path = format!("/api/experimental/session/{}/transcript", encode(session_id));
        let path = match query {
            TranscriptQuery::First => path,
            TranscriptQuery::Before(cursor) => format!("{path}?before={}", encode(cursor)),
            TranscriptQuery::After(cursor) => format!("{path}?after={}", encode(cursor)),
            TranscriptQuery::Part(part) => format!("{path}?part={}", encode(part)),
        };
        let mut answer: serde_json::Value = self.get(path, target).await?;
        let messages = answer.get_mut("messages").and_then(|m| m.as_array_mut());
        for message in messages.into_iter().flatten() {
            if let Some(parts) = message.get_mut("parts").and_then(|p| p.as_array_mut()) {
                parts.retain(|part| knows(PART_KINDS, part));
            }
        }
        serde_json::from_value(answer).map_err(Error::Decode)
    }

    /// Starts a session of the target's project in a terminal, or opens one again there.
    pub async fn session_launch(&self, target: &Target, input: &EntryLaunchInput) -> Result<EntryLaunched, Error> {
        self.post("/api/session/launch".into(), target, Some(input)).await
    }

    pub async fn session_send(
        &self,
        target: &Target,
        session_id: &str,
        input: &SessionSendInput,
    ) -> Result<SessionAck, Error> {
        self.post(format!("/api/session/{}/send", encode(session_id)), target, Some(input))
            .await
    }

    /// Stops the session's turn; the session goes on.
    pub async fn session_interrupt(&self, target: &Target, session_id: &str) -> Result<SessionAck, Error> {
        self.post(
            format!("/api/session/{}/interrupt", encode(session_id)),
            target,
            None::<&()>,
        )
        .await
    }

    pub async fn session_stop(&self, target: &Target, session_id: &str) -> Result<SessionAck, Error> {
        self.post(format!("/api/session/{}/stop", encode(session_id)), target, None::<&()>)
            .await
    }

    /// `experimental.session.queue`: the messages that wait for the session, the next one first.
    pub async fn session_queue(&self, target: &Target, session_id: &str) -> Result<SessionQueue, Error> {
        self.get(
            format!("/api/experimental/session/{}/queue", encode(session_id)),
            target,
        )
        .await
    }

    /// `experimental.session.takeBack`: takes a waiting message back before the session gets it.
    pub async fn session_take_back(
        &self,
        target: &Target,
        session_id: &str,
        message_id: i64,
    ) -> Result<SessionTakenBack, Error> {
        let path = format!("/api/experimental/session/{}/queue/{message_id}", encode(session_id));
        self.json(Method::DELETE, path, target, None).await
    }

    /// `experimental.session.chat`: what the agent runs with, what the chat can change of it, and what became of the
    /// changes asked.
    pub async fn session_chat(&self, target: &Target, session_id: &str) -> Result<SessionChat, Error> {
        self.get(format!("/api/experimental/session/{}/chat", encode(session_id)), target)
            .await
    }

    /// `experimental.session.control`: changes the agent's model or effort, or gives it a command of the chat.
    pub async fn session_control(
        &self,
        target: &Target,
        session_id: &str,
        control: &SessionChatControl,
    ) -> Result<SessionChatAsked, Error> {
        let path = format!("/api/experimental/session/{}/chat", encode(session_id));
        self.post(path, target, Some(control)).await
    }

    /// `harness.models`: the models a harness can run, of one provider when it is named.
    pub async fn harness_models(
        &self,
        target: &Target,
        harness: &str,
        provider: Option<&str>,
    ) -> Result<Vec<HarnessModel>, Error> {
        let path = format!("/api/harness/{}/model", encode(harness));
        let path = match provider {
            Some(provider) => format!("{path}?provider={}", encode(provider)),
            None => path,
        };
        let page: HarnessModelPage = self.get(path, target).await?;
        Ok(page.data)
    }

    /// `experimental.session.requests`: what the agent asks and waits for, the first one first.
    pub async fn session_requests(&self, target: &Target, session_id: &str) -> Result<SessionRequests, Error> {
        self.get(
            format!("/api/experimental/session/{}/request", encode(session_id)),
            target,
        )
        .await
    }

    /// `experimental.session.answer`: answers what the agent asks.
    pub async fn session_answer(
        &self,
        target: &Target,
        session_id: &str,
        request_id: &str,
        answer: &SessionRequestAnswer,
    ) -> Result<(), Error> {
        let path = format!(
            "/api/experimental/session/{}/request/{}",
            encode(session_id),
            encode(request_id)
        );
        self.send(Method::POST, path, target, Some(json_body(answer)?)).await?;
        Ok(())
    }

    pub async fn session_archive(
        &self,
        target: &Target,
        session_id: &str,
        input: &SessionArchiveInput,
    ) -> Result<SessionArchiveAnswer, Error> {
        self.post(
            format!("/api/session/{}/archive", encode(session_id)),
            target,
            Some(input),
        )
        .await
    }
}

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
    /// Running sessions of every project.
    pub async fn session_list(&self, target: &Target) -> Result<Vec<SessionInfo>, Error> {
        self.list("/api/session", &[("allProjects", "true")], target).await
    }

    pub async fn session_history(&self, target: &Target) -> Result<Vec<SessionInfo>, Error> {
        self.list(
            "/api/session",
            &[("allProjects", "true"), ("stopped", "true"), ("archived", "false")],
            target,
        )
        .await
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

    /// `experimental.session.requestList`: what the agent asks now, the oldest first.
    pub async fn session_request_list(&self, target: &Target, session_id: &str) -> Result<SessionRequests, Error> {
        let path = format!("/api/experimental/session/{}/request", encode(session_id));
        self.get(path, target).await
    }

    /// `experimental.session.requestReply`: refused as `RequestNotOpen` when its terminal was faster.
    pub async fn session_request_reply(
        &self,
        target: &Target,
        session_id: &str,
        request_id: &str,
        answer: &SessionRequestAnswer,
    ) -> Result<(), Error> {
        let (session_id, request_id) = (encode(session_id), encode(request_id));
        let path = format!("/api/experimental/session/{session_id}/request/{request_id}/reply");
        self.send(Method::POST, path, target, Some(json_body(answer)?)).await?;
        Ok(())
    }

    /// `experimental.session.model`: what the agent runs with, and whether that can be changed from outside.
    pub async fn session_model(&self, target: &Target, session_id: &str) -> Result<SessionModel, Error> {
        let path = format!("/api/experimental/session/{}/model", encode(session_id));
        self.get(path, target).await
    }

    /// `experimental.session.switchModel`: answers once the agent runs with it, or as `ModelNotSwitched` why not.
    pub async fn session_switch_model(
        &self,
        target: &Target,
        session_id: &str,
        to: &SessionModelSwitch,
    ) -> Result<(), Error> {
        let path = format!("/api/experimental/session/{}/model", encode(session_id));
        self.send(Method::POST, path, target, Some(json_body(to)?)).await?;
        Ok(())
    }

    /// `experimental.session.contextUsage`: None as long as the agent did not say it.
    pub async fn session_context_usage(
        &self,
        target: &Target,
        session_id: &str,
    ) -> Result<Option<SessionContextUsage>, Error> {
        let path = format!("/api/experimental/session/{}/context/usage", encode(session_id));
        self.get(path, target).await
    }

    /// `experimental.session.commandList`: a message that begins with one of them runs it.
    pub async fn session_command_list(&self, target: &Target, session_id: &str) -> Result<SessionCommandList, Error> {
        let path = format!("/api/experimental/session/{}/command", encode(session_id));
        self.get(path, target).await
    }

    /// `experimental.session.inboxCancel`: refused as `MessageNotWaiting` once the agent has it.
    pub async fn session_inbox_cancel(
        &self,
        target: &Target,
        session_id: &str,
        message_id: i64,
    ) -> Result<SessionInboxCanceled, Error> {
        let path = format!("/api/experimental/session/{}/inbox/{message_id}", encode(session_id));
        self.json(Method::DELETE, path, target, None).await
    }

    /// The agent definitions of an environment, which are the roles to start an agent in.
    pub async fn agent_list(&self, target: &Target) -> Result<Vec<AgentPageDataItem>, Error> {
        self.list("/api/agent", &[], target).await
    }

    /// Starts a session of the target's project in a terminal, or opens one again there.
    pub async fn session_launch(&self, target: &Target, input: &EntryLaunchInput) -> Result<EntryLaunched, Error> {
        self.post("/api/session/launch".into(), target, Some(input)).await
    }

    pub async fn session_handoff(
        &self,
        target: &Target,
        session_id: &str,
        input: &SessionHandoffInput,
    ) -> Result<SessionAck, Error> {
        let path = format!("/api/session/{}/handoff", encode(session_id));
        self.post(path, target, Some(input)).await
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

    /// Stops what the agent does now, as Escape in its terminal.
    pub async fn session_interrupt(&self, target: &Target, session_id: &str) -> Result<SessionAck, Error> {
        let path = format!("/api/session/{}/interrupt", encode(session_id));
        self.post(path, target, None::<&()>).await
    }

    pub async fn session_stop(&self, target: &Target, session_id: &str) -> Result<SessionAck, Error> {
        self.post(format!("/api/session/{}/stop", encode(session_id)), target, None::<&()>)
            .await
    }

    /// The person has looked at what it finished.
    pub async fn session_mark_seen(&self, target: &Target, session_id: &str) -> Result<SessionAck, Error> {
        self.post(
            format!("/api/session/{}/mark-seen", encode(session_id)),
            target,
            None::<&()>,
        )
        .await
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

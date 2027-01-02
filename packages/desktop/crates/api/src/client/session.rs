//! Sessions: lists, a session's screen, last reply and conversation, and messages to it.

use hyper::Method;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;

use super::{Client, Error, Page, Target, encode, json_body, knows};
use crate::PART_KINDS;
use crate::types::*;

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

    /// A page of the conversation, the newest message first: without a cursor the newest page, with `cursor.next` older
    /// messages, with `cursor.previous` newer ones.
    pub async fn session_message_list(
        &self,
        target: &Target,
        session_id: &str,
        cursor: Option<&str>,
    ) -> Result<SessionMessagePage, Error> {
        let path = chat_path(session_id, "message");
        let path = match cursor {
            Some(cursor) => format!("{path}?cursor={}", encode(cursor)),
            None => path,
        };
        let mut page: Value = self.get(path, target).await?;
        for message in page["data"].as_array_mut().into_iter().flatten() {
            keep_known_parts(message);
        }
        serde_json::from_value(page).map_err(Error::Decode)
    }

    /// One part of a message by its `ref`, with all its content: a file, or a step such as a plan.
    pub async fn session_message_get(
        &self,
        target: &Target,
        session_id: &str,
        message_id: &str,
        part: &str,
    ) -> Result<VibestUiMessage, Error> {
        let path = chat_path(session_id, "message");
        let path = format!("{path}/{}?part={}", encode(message_id), encode(part));
        let mut answer: Value = self.get(path, target).await?;
        keep_known_parts(&mut answer["data"]);
        serde_json::from_value(answer["data"].take()).map_err(Error::Decode)
    }

    /// What waits for the session, the oldest first.
    pub async fn session_inbox_list(&self, target: &Target, session_id: &str) -> Result<Vec<SessionInboxItem>, Error> {
        self.rows(chat_path(session_id, "inbox"), target).await
    }

    /// Refused as `InboxItemNotWaiting` when the agent has it already.
    pub async fn session_inbox_update(
        &self,
        target: &Target,
        session_id: &str,
        inbox_id: i64,
        input: &SessionInboxUpdateInput,
    ) -> Result<(), Error> {
        let path = format!("{}/{inbox_id}", chat_path(session_id, "inbox"));
        self.told(Method::PATCH, path, target, input).await
    }

    /// Takes a waiting message out and answers it, to change it and send it again.
    pub async fn session_inbox_cancel(
        &self,
        target: &Target,
        session_id: &str,
        inbox_id: i64,
    ) -> Result<SessionInboxItemCancelled, Error> {
        let path = format!("{}/{inbox_id}", chat_path(session_id, "inbox"));
        let answer: SessionInboxCancelledAnswer = self.json(Method::DELETE, path, target, None).await?;
        Ok(answer.data)
    }

    /// What the agent asks permission for now, the oldest first.
    pub async fn session_permission_list(
        &self,
        target: &Target,
        session_id: &str,
    ) -> Result<Vec<SessionPermission>, Error> {
        self.rows(chat_path(session_id, "permission"), target).await
    }

    /// Refused as `PermissionNotFound` when its terminal was faster.
    pub async fn session_permission_reply(
        &self,
        target: &Target,
        session_id: &str,
        request_id: &str,
        reply: &SessionPermissionReply,
    ) -> Result<(), Error> {
        let path = format!("{}/{}/reply", chat_path(session_id, "permission"), encode(request_id));
        self.told(Method::POST, path, target, reply).await
    }

    /// The questions and plans the agent waits with, the oldest first.
    pub async fn session_form_list(&self, target: &Target, session_id: &str) -> Result<Vec<SessionForm>, Error> {
        self.rows(chat_path(session_id, "form"), target).await
    }

    /// Refused as `FormNotFound` when its terminal was faster.
    pub async fn session_form_reply(
        &self,
        target: &Target,
        session_id: &str,
        form_id: &str,
        reply: &SessionFormReply,
    ) -> Result<(), Error> {
        let path = format!("{}/{}/reply", chat_path(session_id, "form"), encode(form_id));
        self.told(Method::POST, path, target, reply).await
    }

    /// Declines a form; `message` says what the agent should do instead.
    pub async fn session_form_cancel(
        &self,
        target: &Target,
        session_id: &str,
        form_id: &str,
        message: Option<&str>,
    ) -> Result<(), Error> {
        let path = format!("{}/{}", chat_path(session_id, "form"), encode(form_id));
        let path = match message {
            Some(message) => format!("{path}?message={}", encode(message)),
            None => path,
        };
        self.send(Method::DELETE, path, target, None).await?;
        Ok(())
    }

    /// Answers once the harness has switched; refused as `ModelNotSwitched` with the harness's reason.
    pub async fn session_switch_model(
        &self,
        target: &Target,
        session_id: &str,
        input: &SessionSwitchModelInput,
    ) -> Result<(), Error> {
        self.told(Method::POST, chat_path(session_id, "model"), target, input)
            .await
    }

    /// Goes back to before an earlier message of the person and sends these words in its place.
    pub async fn session_message_resend(
        &self,
        target: &Target,
        session_id: &str,
        message_id: &str,
        text: &str,
    ) -> Result<(), Error> {
        let path = chat_path(session_id, "message");
        let path = format!("{path}/{}/resend", encode(message_id));
        let input = serde_json::json!({ "text": text });
        self.told(Method::POST, path, target, &input).await
    }

    pub async fn session_command(
        &self,
        target: &Target,
        session_id: &str,
        input: &SessionCommandInput,
    ) -> Result<(), Error> {
        self.told(Method::POST, chat_path(session_id, "command"), target, input)
            .await
    }

    /// The commands and skills of the session's harness.
    pub async fn command_list(&self, target: &Target, session_id: &str) -> Result<Vec<SessionCommand>, Error> {
        let path = format!("/api/experimental/command?sessionId={}", encode(session_id));
        self.rows(path, target).await
    }

    /// `None` while the harness has not said how full the context is.
    pub async fn session_context_usage(
        &self,
        target: &Target,
        session_id: &str,
    ) -> Result<Option<SessionContextUsage>, Error> {
        let answer: SessionContextUsageAnswer = self.get(chat_path(session_id, "context/usage"), target).await?;
        Ok(answer.data)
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

impl Client {
    /// The rows of a list that is one page.
    async fn rows<T: DeserializeOwned>(&self, path: String, target: &Target) -> Result<Vec<T>, Error> {
        let page: Page<T> = self.get(path, target).await?;
        Ok(page.data)
    }

    /// A call that answers nothing.
    async fn told(&self, method: Method, path: String, target: &Target, input: &impl Serialize) -> Result<(), Error> {
        self.send(method, path, target, Some(json_body(input)?)).await?;
        Ok(())
    }
}

fn chat_path(session_id: &str, what: &str) -> String {
    format!("/api/experimental/session/{}/{what}", encode(session_id))
}

/// Leaves out the parts of a newer vibest that this app does not know.
fn keep_known_parts(message: &mut Value) {
    if let Some(parts) = message.get_mut("parts").and_then(|p| p.as_array_mut()) {
        parts.retain(|part| knows(PART_KINDS, part));
    }
}

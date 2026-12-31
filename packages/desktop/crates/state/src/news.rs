//! What the events say of the conversations, for the parts of the client that show them.

use vibest_api::types::{Event, SessionContextUsage};

use crate::asked::Ask;
use crate::identity::RowId;
use crate::watch::environment_of;

/// What an event says of the conversations: what is to be read again of them, or what is new itself.
#[derive(Clone, Debug)]
pub enum News {
    /// What waits for the session with this pane.
    Waits(RowId),
    /// The same: a message waits that was sent with this request, and has this number.
    Queued(RowId, String, i64),
    /// A message was handed to its agent, by its inbox number and the execution that took it.
    Delivered(RowId, i64, i64),
    /// A waiting inbox message failed or was dropped/cancelled, by its inbox number.
    InboxEnded(RowId, i64),
    /// A turn of the session ended (`completed` is true only for normal completion).
    ExecutionEnded {
        pane: RowId,
        execution_id: i64,
        completed: bool,
    },
    /// The agent in this pane asks this.
    Asked(RowId, Ask),
    /// What it asked with this id is over: it was answered, or it waits no more.
    Answered(RowId, String),
    /// How full its context is, as the event has it.
    Context(RowId, Option<SessionContextUsage>),
    /// The commands of its program.
    Commands(RowId),
    /// All of this machine: it connected, and what happened before is not known.
    Connected(String),
    /// A harness on this machine changed, such as its listed models or default.
    HarnessUpdated(String),
    /// What can change the workflow runs a session started: an agent it started changed, or a message for it came.
    Runs {
        environment_id: String,
        creator_session_id: String,
        /// The agent that changed; None for a message.
        session_id: Option<String>,
    },
}

/// What an event says of workflow runs, which vibestd does not announce.
pub fn runs_news_of(event: &Event) -> Option<News> {
    match event {
        Event::SessionUpdated(e) => Some(News::Runs {
            environment_id: e.data.session.environment_id.to_string(),
            creator_session_id: e.data.session.parent_session_id.as_deref()?.to_string(),
            session_id: Some(e.data.session.session_id.to_string()),
        }),
        Event::SessionInboxEnqueued(e) => Some(News::Runs {
            environment_id: environment_of(event).to_string(),
            creator_session_id: e.data.session_id.to_string(),
            session_id: None,
        }),
        _ => None,
    }
}

/// What an event says of the conversations. That one has more messages is told on the stream of its session only.
pub fn news_of(event: &Event) -> Option<News> {
    let pane = |session_id: &str| RowId::session(environment_of(event), session_id);
    let (news, session_id): (fn(RowId) -> News, &str) = match event {
        Event::ServerConnected(e) => return Some(News::Connected(e.environment_id.to_string())),
        Event::HarnessUpdated(e) => return Some(News::HarnessUpdated(e.environment_id.to_string())),
        Event::PermissionAsked(e) => {
            let ask = Ask::Permission(e.data.permission.clone());
            return Some(News::Asked(pane(&e.data.session_id), ask));
        }
        Event::FormCreated(e) => {
            let ask = Ask::Form(e.data.form.clone());
            return Some(News::Asked(pane(&e.data.session_id), ask));
        }
        Event::PermissionReplied(e) => {
            return Some(News::Answered(pane(&e.data.session_id), e.data.request_id.clone()));
        }
        Event::FormReplied(e) => return Some(News::Answered(pane(&e.data.session_id), e.data.form_id.clone())),
        Event::FormCancelled(e) => return Some(News::Answered(pane(&e.data.session_id), e.data.form_id.clone())),
        Event::SessionUsageUpdated(e) => {
            return Some(News::Context(pane(&e.data.session_id), e.data.usage));
        }
        Event::CommandUpdated(e) => (News::Commands, &e.data.session_id),
        Event::SessionInboxEnqueued(e) => {
            let Some(request) = &e.data.request_id else {
                return Some(News::Waits(pane(&e.data.session_id)));
            };
            let number = e.data.message_id.get() as i64;
            return Some(News::Queued(pane(&e.data.session_id), request.to_string(), number));
        }
        Event::SessionInboxDeliveryChanged(e) => (News::Waits, &e.data.session_id),
        Event::SessionInboxFailed(e) => {
            return Some(News::InboxEnded(
                pane(&e.data.session_id),
                e.data.message_id.get() as i64,
            ));
        }
        Event::SessionInboxDropped(e) => {
            return Some(News::InboxEnded(
                pane(&e.data.session_id),
                e.data.message_id.get() as i64,
            ));
        }
        Event::SessionInboxDelivered(e) => {
            return Some(News::Delivered(
                pane(&e.data.session_id),
                e.data.message_id.get() as i64,
                e.data.recipient_execution_id.get() as i64,
            ));
        }
        Event::SessionExecutionCompleted(e) => {
            return Some(News::ExecutionEnded {
                pane: pane(&e.data.session_id),
                execution_id: e.data.execution_id.get() as i64,
                completed: true,
            });
        }
        Event::SessionExecutionFailed(e) => {
            return Some(News::ExecutionEnded {
                pane: pane(&e.data.session_id),
                execution_id: e.data.execution_id.get() as i64,
                completed: false,
            });
        }
        Event::SessionExecutionInterrupted(e) => {
            return Some(News::ExecutionEnded {
                pane: pane(&e.data.session_id),
                execution_id: e.data.execution_id.get() as i64,
                completed: false,
            });
        }
        Event::SessionExecutionUnresolved(e) => {
            return Some(News::ExecutionEnded {
                pane: pane(&e.data.session_id),
                execution_id: e.data.execution_id.get() as i64,
                completed: false,
            });
        }
        _ => return None,
    };
    Some(news(pane(session_id)))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_message_that_waits_is_told_by_its_request_and_its_number() {
        let queued = json!({
            "type": "session.inbox.enqueued", "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
            "environmentId": "00000000-0000-4000-8000-000000000001",
            "durable": { "aggregateId": "ses_1", "seq": 1, "version": 4 },
            "data": { "sessionId": "ses_1", "messageId": 10, "requestId": "desktop-9-1", "sender": { "type": "user" },
                "text": "Go on", "delivery": "queue", "sourceEnvironmentId": "00000000-0000-4000-8000-000000000001" },
        });
        let pane = RowId::session("00000000-0000-4000-8000-000000000001", "ses_1");
        let news = news_of(&serde_json::from_value(queued).unwrap());
        let is_it = matches!(news, Some(News::Queued(of, request, 10)) if of == pane && request == "desktop-9-1");
        assert!(is_it);
    }

    #[test]
    fn a_delivered_message_names_its_number_and_execution() {
        let delivered = json!({
            "type": "session.inbox.delivered", "eventId": "evt_000000000002FixtureFixture", "createdAt": 2,
            "environmentId": "00000000-0000-4000-8000-000000000001",
            "durable": { "aggregateId": "ses_1", "seq": 2, "version": 1 },
            "data": { "sessionId": "ses_1", "messageId": 10, "recipientExecutionId": 5 },
        });
        let pane = RowId::session("00000000-0000-4000-8000-000000000001", "ses_1");
        let news = news_of(&serde_json::from_value(delivered).unwrap());
        assert!(matches!(news, Some(News::Delivered(of, 10, 5)) if of == pane));
    }

    #[test]
    fn an_execution_end_carries_its_id_and_completion() {
        let completed = json!({
            "type": "session.execution.completed", "eventId": "evt_000000000003FixtureFixture", "createdAt": 3,
            "environmentId": "00000000-0000-4000-8000-000000000001",
            "durable": { "aggregateId": "ses_1", "seq": 3, "version": 1 },
            "data": { "sessionId": "ses_1", "executionId": 5 },
        });
        let pane = RowId::session("00000000-0000-4000-8000-000000000001", "ses_1");
        let news = news_of(&serde_json::from_value(completed).unwrap());
        assert!(matches!(
            news,
            Some(News::ExecutionEnded {
                pane: of,
                execution_id: 5,
                completed: true
            }) if of == pane
        ));
    }
}

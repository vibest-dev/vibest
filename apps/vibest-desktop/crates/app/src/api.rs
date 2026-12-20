//! What the desktop client asks vibestd, as a trait: [`Client`] answers it over the socket, [`crate::fake::FakeApi`] in
//! tests and fixture mode. The shapes are the web client's `promiseApi` (apps/vibest-web/src/api.ts).

use std::future::Future;
use std::sync::Arc;

use serde_json::Value;
use tokio::sync::{Notify, mpsc, oneshot};
use vibest_api::types::{
    AttentionInfo, AttentionResolveInput, AutomationInfo, EnvironmentInfo, EnvironmentInfoKind, Event, IssueInfo,
};
pub use vibest_api::{Client, Error, Target};
use vibest_state::watch::Lists;

/// `environment.list`: this vibestd's environment id and the environments it reaches.
#[derive(Clone, Debug, PartialEq)]
pub struct Inventory {
    pub local: String,
    pub environments: Vec<EnvironmentInfo>,
}

pub trait EventSource {
    /// The next event; `None` once the stream ends.
    fn next(&mut self) -> impl Future<Output = Option<Result<Event, Error>>>;
}

pub trait Api {
    type Events: EventSource;

    fn subscribe(&self) -> impl Future<Output = Result<Self::Events, Error>>;
    fn inventory(&self) -> impl Future<Output = Result<Inventory, Error>>;
    /// One environment's projects, sessions, statuses and harnesses (and this machine's kind when `local`).
    fn lists(&self, environment_id: &str, local: bool) -> impl Future<Output = Result<Lists, Error>>;
    fn issues(&self, environment_id: &str, project_id: &str) -> impl Future<Output = Result<Vec<IssueInfo>, Error>>;
    fn attention(
        &self,
        environment_id: &str,
        project_id: &str,
    ) -> impl Future<Output = Result<Vec<AttentionInfo>, Error>>;
    /// One environment's automations.
    fn automations(&self, environment_id: &str) -> impl Future<Output = Result<Vec<AutomationInfo>, Error>>;
    /// The text on a session's terminal screen (`session.read`).
    fn screen(&self, environment_id: &str, session_id: &str) -> impl Future<Output = Result<String, Error>>;
    /// The whole text of a session's last reply (`session.get`), when it has one.
    fn last_reply(&self, environment_id: &str, session_id: &str)
    -> impl Future<Output = Result<Option<String>, Error>>;
    /// The A2UI messages an open attention item's ui compiles to.
    fn attention_ui(
        &self,
        environment_id: &str,
        project_id: &str,
        attention_id: &str,
    ) -> impl Future<Output = Result<Vec<Value>, Error>>;
    /// Resolves an attention item; a message goes to its session as the answer.
    fn resolve(
        &self,
        environment_id: &str,
        project_id: &str,
        attention_id: &str,
        message: Option<String>,
    ) -> impl Future<Output = Result<(), Error>>;
}

/// What the window asks of vibestd beyond the live snapshot, answered on the connection thread by [`serve`].
#[derive(Debug)]
pub enum Call {
    Screen {
        environment_id: String,
        session_id: String,
        reply: oneshot::Sender<Option<String>>,
    },
    LastReply {
        environment_id: String,
        session_id: String,
        reply: oneshot::Sender<Option<String>>,
    },
    /// Read every environment's automations again: creating, pausing or running one emits no event.
    RefreshAutomations,
    AttentionUi {
        environment_id: String,
        project_id: String,
        attention_id: String,
        reply: oneshot::Sender<Option<Vec<Value>>>,
    },
    Resolve {
        environment_id: String,
        project_id: String,
        attention_id: String,
        message: Option<String>,
        /// What vibestd said when it refused.
        reply: oneshot::Sender<Result<(), String>>,
    },
}

/// Where the window sends its calls.
pub type Calls = mpsc::UnboundedSender<Call>;

/// What vibestd said when it refused a call.
fn refusal(error: &Error) -> String {
    match error {
        Error::Api { message, .. } => message.clone(),
        other => other.to_string(),
    }
}

/// Answers each call until every sender is gone. A failed read answers None, a failed resolve its refusal;
/// `automations` wakes the connection loop to read the automations again.
pub async fn serve<A: Api>(api: A, mut calls: mpsc::UnboundedReceiver<Call>, automations: Arc<Notify>) {
    while let Some(call) = calls.recv().await {
        match call {
            Call::Screen {
                environment_id,
                session_id,
                reply,
            } => {
                let _ = reply.send(api.screen(&environment_id, &session_id).await.ok());
            }
            Call::LastReply {
                environment_id,
                session_id,
                reply,
            } => {
                let _ = reply.send(api.last_reply(&environment_id, &session_id).await.ok().flatten());
            }
            Call::RefreshAutomations => automations.notify_one(),
            Call::AttentionUi {
                environment_id,
                project_id,
                attention_id,
                reply,
            } => {
                let messages = api.attention_ui(&environment_id, &project_id, &attention_id).await;
                let _ = reply.send(messages.ok());
            }
            Call::Resolve {
                environment_id,
                project_id,
                attention_id,
                message,
                reply,
            } => {
                let done = api.resolve(&environment_id, &project_id, &attention_id, message).await;
                let _ = reply.send(done.map_err(|e| refusal(&e)));
            }
        }
    }
}

impl EventSource for vibest_api::Events {
    async fn next(&mut self) -> Option<Result<Event, Error>> {
        vibest_api::Events::next(self).await
    }
}

fn target(environment_id: &str, project_id: Option<&str>) -> Target {
    Target {
        environment_id: Some(environment_id.into()),
        project_id: project_id.map(String::from),
    }
}

/// Every page of a listing.
async fn every_page<T, F: Future<Output = Result<(Vec<T>, Option<String>), Error>>>(
    mut page: impl FnMut(Option<String>) -> F,
) -> Result<Vec<T>, Error> {
    let mut all = vec![];
    let mut cursor = None;
    loop {
        let (items, next) = page(cursor).await?;
        all.extend(items);
        match next {
            Some(next) => cursor = Some(next),
            None => return Ok(all),
        }
    }
}

impl Api for Client {
    type Events = vibest_api::Events;

    async fn subscribe(&self) -> Result<Self::Events, Error> {
        self.event_subscribe().await
    }

    async fn inventory(&self) -> Result<Inventory, Error> {
        let page = self.environment_list().await?;
        Ok(Inventory {
            local: page.environment_id.to_string(),
            environments: page.data,
        })
    }

    async fn lists(&self, environment_id: &str, local: bool) -> Result<Lists, Error> {
        let to = &target(environment_id, None);
        let projects = every_page(|cursor: Option<String>| async move {
            let page = self.project_list(to, cursor.as_deref()).await?;
            Ok((page.data, page.cursor.next))
        })
        .await?;
        let sessions = every_page(|cursor: Option<String>| async move {
            let page = self.session_list(to, cursor.as_deref()).await?;
            Ok((page.data, page.cursor.next))
        })
        .await?;
        let statuses = self.session_status(to).await?.0.into_values().collect();
        let harnesses = self.harness_list(to).await?.data;
        let local_kind = match local {
            true => self.server_ping().await?.kind.and_then(|kind| {
                serde_json::to_value(kind)
                    .ok()
                    .and_then(|v| serde_json::from_value::<EnvironmentInfoKind>(v).ok())
            }),
            false => None,
        };
        Ok(Lists {
            projects,
            sessions,
            statuses,
            harnesses,
            local_kind,
            peer: None,
        })
    }

    async fn issues(&self, environment_id: &str, project_id: &str) -> Result<Vec<IssueInfo>, Error> {
        let to = &target(environment_id, Some(project_id));
        every_page(|cursor: Option<String>| async move {
            let page = self.issue_list(to, cursor.as_deref()).await?;
            Ok((page.data, page.cursor.next))
        })
        .await
    }

    async fn attention(&self, environment_id: &str, project_id: &str) -> Result<Vec<AttentionInfo>, Error> {
        let to = &target(environment_id, Some(project_id));
        every_page(|cursor: Option<String>| async move {
            let page = self.attention_list(to, cursor.as_deref()).await?;
            Ok((page.data, page.cursor.next))
        })
        .await
    }

    async fn automations(&self, environment_id: &str) -> Result<Vec<AutomationInfo>, Error> {
        let to = &target(environment_id, None);
        every_page(|cursor: Option<String>| async move {
            let page = self.automation_list(to, cursor.as_deref()).await?;
            Ok((page.data, page.cursor.next))
        })
        .await
    }

    async fn screen(&self, environment_id: &str, session_id: &str) -> Result<String, Error> {
        let screen = self.session_read(&target(environment_id, None), session_id).await?;
        Ok(screen.text)
    }

    async fn last_reply(&self, environment_id: &str, session_id: &str) -> Result<Option<String>, Error> {
        let result = self.session_get(&target(environment_id, None), session_id).await?;
        Ok(result.reply.and_then(|reply| reply.text))
    }

    async fn attention_ui(
        &self,
        environment_id: &str,
        project_id: &str,
        attention_id: &str,
    ) -> Result<Vec<Value>, Error> {
        let to = &target(environment_id, Some(project_id));
        Ok(Client::attention_ui(self, to, attention_id).await?.messages)
    }

    async fn resolve(
        &self,
        environment_id: &str,
        project_id: &str,
        attention_id: &str,
        message: Option<String>,
    ) -> Result<(), Error> {
        let input = AttentionResolveInput {
            attention_id: Some(attention_id.into()),
            all: None,
            message,
        };
        self.attention_resolve(&target(environment_id, Some(project_id)), &input)
            .await
            .map(|_| ())
    }
}

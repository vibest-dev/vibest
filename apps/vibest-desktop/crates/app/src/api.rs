//! What the desktop client asks vibestd, as a trait: [`Client`] answers it over the socket, [`crate::fake::FakeApi`] in
//! tests and fixture mode. The shapes are the web client's `promiseApi` (apps/vibest-web/src/api.ts).

use std::future::Future;

use vibest_api::types::{AttentionInfo, EnvironmentInfo, EnvironmentInfoKind, Event, IssueInfo};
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
}

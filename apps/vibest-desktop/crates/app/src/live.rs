//! The connection to vibestd, as the web's LiveStore and its query invalidation do it (apps/vibest-web/src/live.ts,
//! queries.ts): subscribe to the event stream, read the inventory, read an environment's lists on its
//! `server.connected`, apply events through the state port, apply `attention.updated` and `automation.*` rows to
//! their reads, and on
//! stream end show "Reconnecting to vibest…", wait and start again. Each change is published as a shared [`Snapshot`];
//! an event that changes nothing publishes nothing.
//!
//! Events are taken from the stream one at a time and a read is awaited before the next event is taken, so events that
//! arrive during a read wait in the stream and apply after it, in order: the hold-and-apply rule of `ListOrder`.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::{Notify, watch};
use vibest_api::types::{AttentionInfo, AttentionInfoResolvedAt, AutomationInfo, Event, IssueInfo};
use vibest_state::Watched;
use vibest_state::watch::{RECONNECTING, apply_event, apply_lists, empty_state, with_inventory};

use crate::api::{Api, Error, EventSource};

pub const CONNECTING: &str = "Connecting…";
pub const RETRY: Duration = Duration::from_secs(3);

/// A project on one environment: (environment id, project id).
pub type ProjectKey = (String, String);

/// Why the app cannot watch vibestd, shown as a banner.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// The socket is missing or refuses: offer to start vibest.
    NotRunning,
    /// vibestd refused the call, for example `ProtocolRejected` after an upgrade.
    Refused { message: String, action: Option<String> },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Snapshot {
    pub state: Watched,
    pub attention: HashMap<ProjectKey, Vec<AttentionInfo>>,
    pub issues: HashMap<ProjectKey, Vec<IssueInfo>>,
    /// By environment id.
    pub automations: HashMap<String, Vec<AutomationInfo>>,
    pub problem: Option<Problem>,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            state: empty_state(CONNECTING),
            attention: HashMap::new(),
            issues: HashMap::new(),
            automations: HashMap::new(),
            problem: None,
        }
    }
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn problem_of(error: &Error) -> Option<Problem> {
    match error {
        Error::Connect(_) => Some(Problem::NotRunning),
        Error::Api { message, action, .. } => Some(Problem::Refused {
            message: message.clone(),
            action: action.clone(),
        }),
        _ => None,
    }
}

pub struct Live<A> {
    api: A,
    retry: Duration,
    wake: Arc<Notify>,
    snapshot: Snapshot,
    publish: watch::Sender<Arc<Snapshot>>,
}

impl<A: Api> Live<A> {
    /// `wake` cuts the wait before the next attempt short, after vibest was started.
    pub fn new(api: A, retry: Duration, wake: Arc<Notify>) -> (Self, watch::Receiver<Arc<Snapshot>>) {
        let (publish, receive) = watch::channel(Arc::default());
        let live = Self {
            api,
            retry,
            wake,
            snapshot: Snapshot::default(),
            publish,
        };
        (live, receive)
    }

    fn send(&self) {
        self.publish.send_replace(Arc::new(self.snapshot.clone()));
    }

    /// Runs until every receiver is gone.
    pub async fn run(mut self) {
        while !self.publish.is_closed() {
            match self.api.subscribe().await {
                Ok(events) => self.follow(events).await,
                Err(error) => self.snapshot.problem = problem_of(&error),
            }
            self.snapshot.state.note = RECONNECTING.into();
            self.send();
            let _ = tokio::time::timeout(self.retry, self.wake.notified()).await;
        }
    }

    async fn follow(&mut self, mut events: A::Events) {
        let mut ready = false;
        while let Some(Ok(event)) = events.next().await {
            let mut changed = !ready;
            if !ready {
                match self.api.inventory().await {
                    Ok(inventory) => {
                        with_inventory(&mut self.snapshot.state, &inventory.local, &inventory.environments);
                        self.snapshot.problem = None;
                        ready = true;
                    }
                    Err(error) => {
                        self.snapshot.problem = problem_of(&error);
                        return;
                    }
                }
            }
            match self.arrive(event).await {
                Some(arrived) => changed |= arrived,
                None => return,
            }
            if changed {
                self.send();
            }
        }
    }

    /// Applies one event: whether it changed the snapshot, or None when a read failed and the stream should start again.
    async fn arrive(&mut self, event: Event) -> Option<bool> {
        match &event {
            Event::ServerConnected(e) => return self.read(&e.environment_id).await.then_some(true),
            Event::ProjectUpdated(e) => {
                let (environment_id, project_id) = (e.environment_id.as_str(), e.data.project.project_id.as_str());
                // A project added after its environment's lists were read (`vibest project add`).
                let key = (environment_id.to_string(), project_id.to_string());
                if !self.snapshot.issues.contains_key(&key) {
                    self.read_issues(environment_id, project_id).await;
                }
            }
            Event::AttentionUpdated(e) => {
                let item = &e.data.attention;
                let list = self
                    .snapshot
                    .attention
                    .entry((e.environment_id.to_string(), item.project_id.to_string()))
                    .or_default();
                list.retain(|each| each.attention_id != item.attention_id);
                if matches!(item.resolved_at, AttentionInfoResolvedAt::Null) {
                    list.insert(0, item.clone());
                }
                return Some(true);
            }
            Event::AutomationUpdated(e) => {
                let item = &e.data.automation;
                let list = self
                    .snapshot
                    .automations
                    .entry(e.environment_id.to_string())
                    .or_default();
                match list.iter_mut().find(|each| each.automation_id == item.automation_id) {
                    Some(each) => *each = item.clone(),
                    None => list.push(item.clone()),
                }
                return Some(true);
            }
            Event::AutomationRemoved(e) => {
                if let Some(list) = self.snapshot.automations.get_mut(e.environment_id.as_str()) {
                    list.retain(|each| each.automation_id != e.data.automation_id);
                }
                return Some(true);
            }
            Event::EnvironmentRemoved(e) => {
                self.snapshot.automations.remove(e.data.environment_id.as_str());
            }
            _ => {}
        }
        Some(apply_event(&mut self.snapshot.state, &event, now()))
    }

    /// One environment's lists, then its projects' attention and issues.
    async fn read(&mut self, environment_id: &str) -> bool {
        let state = &self.snapshot.state;
        let local = state.local_environment_id.as_deref() == Some(environment_id);
        let peer = state
            .environments
            .iter()
            .find(|e| e.environment_id.as_str() == environment_id);
        let reread = !local && peer.is_none_or(|p| p.here.is_none() || !vibest_state::is_connected(p));
        let mut lists = match self.api.lists(environment_id, local).await {
            Ok(lists) => lists,
            Err(_) => return false,
        };
        if reread {
            match self.api.inventory().await {
                Ok(inventory) => {
                    lists.peer = inventory
                        .environments
                        .into_iter()
                        .find(|e| e.environment_id.as_str() == environment_id)
                }
                Err(_) => return false,
            }
        }
        apply_lists(&mut self.snapshot.state, environment_id, &lists, now());
        let projects: Vec<String> = lists.projects.iter().map(|p| p.project_id.to_string()).collect();
        for project_id in projects {
            self.refresh_attention(environment_id, &project_id).await;
            self.read_issues(environment_id, &project_id).await;
        }
        self.read_automations(environment_id).await;
        true
    }

    async fn read_automations(&mut self, environment_id: &str) {
        if let Ok(automations) = self.api.automations(environment_id).await {
            self.snapshot.automations.insert(environment_id.into(), automations);
        }
    }

    async fn read_issues(&mut self, environment_id: &str, project_id: &str) {
        if let Ok(issues) = self.api.issues(environment_id, project_id).await {
            self.snapshot
                .issues
                .insert((environment_id.into(), project_id.into()), issues);
        }
    }

    async fn refresh_attention(&mut self, environment_id: &str, project_id: &str) {
        if let Ok(attention) = self.api.attention(environment_id, project_id).await {
            self.snapshot
                .attention
                .insert((environment_id.into(), project_id.into()), attention);
        }
    }
}

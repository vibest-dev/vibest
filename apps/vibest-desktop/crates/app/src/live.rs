//! The connection to vibestd, as herdr-app's VibestFeed keeps it: subscribe to the event stream, read the inventory,
//! read a machine's lists and rows on its `server.connected`, apply events in `ListOrder` order (a machine's events wait
//! for its read), and on stream end show "Reconnecting to vibest…", wait and start again. Every read runs in its own
//! task, so a machine that is slow or fails is read again alone while the events of the others go on. Each change is
//! published as a shared [`Snapshot`]; an event that changes nothing publishes nothing.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::{Notify, watch};
use tokio::task::JoinSet;
use vibest_api::types::{AttentionInfo, AttentionInfoResolvedAt, AutomationInfo, Event, IssueInfo};
use vibest_state::Watched;
use vibest_state::watch::{
    ListOrder, ListRead, Lists, RECONNECTING, apply_event, empty_state, lists_read, with_inventory,
};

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
    /// By environment id.
    pub attention: HashMap<String, Vec<AttentionInfo>>,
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

/// What one machine answers on its `server.connected`.
struct Machine {
    lists: Lists,
    attention: Vec<AttentionInfo>,
    automations: Vec<AutomationInfo>,
    issues: Vec<(ProjectKey, Vec<IssueInfo>)>,
}

/// A read that ended.
enum Done {
    Machine(ListRead, Result<Box<Machine>, Error>),
    Issues(ProjectKey, Result<Vec<IssueInfo>, Error>),
}

/// The reads of one event stream; they end with it.
type Reads = JoinSet<Done>;

/// `reread` takes the machine's place in this one's runtimes from a new inventory.
async fn read_machine<A: Api>(api: &A, environment_id: &str, local: bool, reread: bool) -> Result<Box<Machine>, Error> {
    let mut lists = api.lists(environment_id, local).await?;
    if reread {
        lists.peer = api
            .inventory()
            .await?
            .environments
            .into_iter()
            .find(|e| e.environment_id.as_str() == environment_id);
    }
    let attention = api.attention(environment_id).await?;
    let automations = api.automations(environment_id).await?;
    let mut issues = vec![];
    for project in &lists.projects {
        let project_id = project.project_id.to_string();
        let listed = api.issues(environment_id, &project_id).await?;
        issues.push(((environment_id.to_string(), project_id), listed));
    }
    Ok(Box::new(Machine {
        lists,
        attention,
        automations,
        issues,
    }))
}

pub struct Live<A> {
    api: A,
    retry: Duration,
    wake: Arc<Notify>,
    snapshot: Snapshot,
    publish: watch::Sender<Arc<Snapshot>>,
}

impl<A: Api + Clone + 'static> Live<A> {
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

    /// Runs until every receiver is gone, on a `LocalSet`.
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
        let mut order = ListOrder::default();
        let mut reads = Reads::new();
        let mut ready = false;
        loop {
            let changed = tokio::select! {
                event = events.next() => {
                    let Some(Ok(event)) = event else { return };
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
                    let arrival = order.arrive(event);
                    for event in &arrival.apply {
                        changed |= self.apply_rows(event, &mut reads);
                        changed |= apply_event(&mut self.snapshot.state, event, now());
                    }
                    if let Some(read) = arrival.read {
                        self.read(read, &mut reads);
                    }
                    changed
                }
                Some(done) = reads.join_next() => {
                    self.settle(done.expect("a read does not panic"), &mut order, &mut reads)
                }
            };
            if changed {
                self.send();
            }
        }
    }

    /// Reads one machine; a failed read ends after the wait before the next one.
    fn read(&self, read: ListRead, reads: &mut Reads) {
        let state = &self.snapshot.state;
        let local = state.local_environment_id.as_ref() == Some(&read.environment_id);
        let peer = state
            .environments
            .iter()
            .find(|e| e.environment_id.as_str() == read.environment_id);
        let reread = !local && peer.is_none_or(|p| p.here.is_none() || !vibest_state::is_connected(p));
        let (api, retry) = (self.api.clone(), self.retry);
        reads.spawn_local(async move {
            let machine = read_machine(&api, &read.environment_id, local, reread).await;
            if machine.is_err() {
                tokio::time::sleep(retry).await;
            }
            Done::Machine(read, machine)
        });
    }

    /// Applies a read that ended, then the events that waited for it: whether it changed the snapshot.
    fn settle(&mut self, done: Done, order: &mut ListOrder, reads: &mut Reads) -> bool {
        match done {
            Done::Machine(read, Ok(machine)) => {
                let Some(held) = order.settle(&read) else { return false };
                let Machine {
                    lists,
                    attention,
                    automations,
                    issues,
                } = *machine;
                lists_read(&mut self.snapshot.state, &read, &lists, &held, now());
                self.snapshot.issues.extend(issues);
                self.snapshot.attention.insert(read.environment_id.clone(), attention);
                self.snapshot.automations.insert(read.environment_id, automations);
                for event in &held {
                    self.apply_rows(event, reads);
                }
                true
            }
            Done::Machine(read, Err(_)) => {
                if order.current(&read) {
                    self.read(read, reads);
                }
                false
            }
            Done::Issues(key, Ok(issues)) => {
                self.snapshot.issues.insert(key, issues);
                true
            }
            Done::Issues(_, Err(_)) => false,
        }
    }

    /// Applies an event to the rows read beside the state: whether it changed them.
    fn apply_rows(&mut self, event: &Event, reads: &mut Reads) -> bool {
        match event {
            Event::ProjectUpdated(e) => {
                // A project added after its environment's lists were read (`vibest project add`).
                let key = (e.environment_id.to_string(), e.data.project.project_id.to_string());
                if !self.snapshot.issues.contains_key(&key) {
                    let api = self.api.clone();
                    reads.spawn_local(async move {
                        let issues = api.issues(&key.0, &key.1).await;
                        Done::Issues(key, issues)
                    });
                }
                false
            }
            Event::AttentionUpdated(e) => {
                let item = &e.data.attention;
                let list = self.snapshot.attention.entry(e.environment_id.to_string()).or_default();
                list.retain(|each| each.attention_id != item.attention_id);
                if matches!(item.resolved_at, AttentionInfoResolvedAt::Null) {
                    list.insert(0, item.clone());
                }
                true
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
                true
            }
            Event::AutomationRemoved(e) => {
                if let Some(list) = self.snapshot.automations.get_mut(e.environment_id.as_str()) {
                    list.retain(|each| each.automation_id != e.data.automation_id);
                }
                true
            }
            Event::EnvironmentRemoved(e) => {
                self.snapshot.attention.remove(e.data.environment_id.as_str());
                self.snapshot.automations.remove(e.data.environment_id.as_str());
                true
            }
            _ => false,
        }
    }
}

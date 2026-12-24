//! The connection to vibestd, as herdr-app's VibestFeed keeps it: subscribe to the event stream, read the inventory,
//! read a machine's lists and rows on its `server.connected`, apply events in `ListOrder` order (a machine's events wait
//! for its read), and on stream end show "Reconnecting to vibest…", wait and start again. Every read runs in its own
//! task, so a machine that is slow or fails is read again alone while the events of the others go on. Each change is
//! published as a shared [`Snapshot`]; an event that changes nothing publishes nothing.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::{Notify, watch};
use tokio::task::JoinSet;
use vibest_api::types::{
    AttentionInfo, AttentionInfoResolvedAt, AutomationInfo, Event, IssueInfo, SessionInfo, UsagePageDataItem,
};
use vibest_api::{Client, Error, Events, Target};
use vibest_state::Watched;
use vibest_state::project_tabs::session_tab_key;
use vibest_state::watch::{
    ListOrder, ListRead, Lists, RECONNECTING, apply_event, empty_state, lists_read, with_inventory,
};

pub const CONNECTING: &str = "Connecting…";
pub const RETRY: Duration = Duration::from_secs(3);
/// The used limits are read this long after a turn, once for the turns that end together.
const USAGE_WAIT: Duration = Duration::from_secs(1);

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

/// How often something of a session changed, which its conversation reads again.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Heard {
    pub transcript: u64,
    pub queue: u64,
    pub requests: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Snapshot {
    pub state: Watched,
    /// By environment id.
    pub attention: HashMap<String, Vec<AttentionInfo>>,
    pub issues: HashMap<ProjectKey, Vec<IssueInfo>>,
    /// By environment id.
    pub automations: HashMap<String, Vec<AutomationInfo>>,
    /// What each harness has used of its limits, by environment id.
    pub usage: HashMap<String, Vec<UsagePageDataItem>>,
    pub problem: Option<Problem>,
    /// What changed of each session, by the key of its tab.
    pub heard: HashMap<String, Heard>,
    /// How often each machine connected, by environment id: what it said before may be missing.
    pub connections: HashMap<String, u64>,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            state: empty_state(CONNECTING),
            attention: HashMap::new(),
            issues: HashMap::new(),
            automations: HashMap::new(),
            usage: HashMap::new(),
            problem: None,
            heard: HashMap::new(),
            connections: HashMap::new(),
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

/// What names a session's terminal in its runtime: the address, or what a runtime without one has instead.
fn terminal_address(session: &SessionInfo) -> Option<String> {
    let target = &session.terminal.as_ref()?.target;
    let address = target.iter().find(|(key, _)| key.as_str() == "address");
    let (_, address) = address.or_else(|| target.iter().next())?;
    Some(address.to_string())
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
    Usage(String, Result<Vec<UsagePageDataItem>, Error>),
}

/// The reads of one event stream; they end with it.
type Reads = JoinSet<Done>;

/// `reread` takes the machine's place in this one's runtimes from a new inventory.
async fn read_machine(client: &Client, environment_id: &str, local: bool, reread: bool) -> Result<Box<Machine>, Error> {
    let to = &Target::environment(environment_id);
    let mut lists = Lists {
        projects: client.project_list(to).await?,
        sessions: client.session_list(to).await?,
        statuses: client.session_status(to).await?.0.into_values().collect(),
        harnesses: client.harness_list(to).await?.data,
        local_kind: None,
        peer: None,
    };
    if local {
        let kind = client.server_ping().await?.kind;
        lists.local_kind = kind.and_then(|kind| serde_json::from_value(serde_json::to_value(kind).ok()?).ok());
    }
    if reread {
        lists.peer = client
            .environment_list()
            .await?
            .data
            .into_iter()
            .find(|e| e.environment_id.as_str() == environment_id);
    }
    let attention = client.attention_list(to).await?;
    let automations = client.automation_list(to).await?;
    let mut issues = vec![];
    for project in &lists.projects {
        let project_id = project.project_id.to_string();
        let listed = client.issue_list(&Target::project(environment_id, &project_id)).await?;
        issues.push(((environment_id.to_string(), project_id), listed));
    }
    Ok(Box::new(Machine {
        lists,
        attention,
        automations,
        issues,
    }))
}

pub struct Live {
    client: Client,
    retry: Duration,
    wake: Arc<Notify>,
    snapshot: Snapshot,
    /// The machines whose used limits are being read.
    usage_reads: HashSet<String>,
    publish: watch::Sender<Arc<Snapshot>>,
}

impl Live {
    /// `wake` cuts the wait before the next attempt short, after vibest was started.
    pub fn new(client: Client, retry: Duration, wake: Arc<Notify>) -> (Self, watch::Receiver<Arc<Snapshot>>) {
        let (publish, receive) = watch::channel(Arc::default());
        let live = Self {
            client,
            retry,
            wake,
            snapshot: Snapshot::default(),
            usage_reads: HashSet::new(),
            publish,
        };
        (live, receive)
    }

    fn send(&self) {
        let mut snapshot = self.snapshot.clone();
        for session in &mut snapshot.state.sessions {
            session.address = terminal_address(&session.session);
        }
        self.publish.send_replace(Arc::new(snapshot));
    }

    /// Runs until every receiver is gone.
    pub async fn run(mut self) {
        while !self.publish.is_closed() {
            match self.client.event_subscribe().await {
                Ok(events) => self.follow(events).await,
                Err(error) => self.snapshot.problem = problem_of(&error),
            }
            self.snapshot.state.note = RECONNECTING.into();
            self.send();
            let _ = tokio::time::timeout(self.retry, self.wake.notified()).await;
        }
    }

    async fn follow(&mut self, mut events: Events) {
        let mut order = ListOrder::default();
        let mut reads = Reads::new();
        self.usage_reads.clear();
        let mut ready = false;
        loop {
            let changed = tokio::select! {
                event = events.next() => {
                    let Some(Ok(event)) = event else { return };
                    let mut changed = !ready;
                    if !ready {
                        match self.client.environment_list().await {
                            Ok(inventory) => {
                                let state = &mut self.snapshot.state;
                                with_inventory(state, inventory.environment_id.as_str(), &inventory.data);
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
                        *self.snapshot.connections.entry(read.environment_id.clone()).or_default() += 1;
                        self.read(read, &mut reads);
                        changed = true;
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
        let (client, retry) = (self.client.clone(), self.retry);
        reads.spawn(async move {
            let machine = read_machine(&client, &read.environment_id, local, reread).await;
            if machine.is_err() {
                tokio::time::sleep(retry).await;
            }
            Done::Machine(read, machine)
        });
    }

    /// Reads what is used of a machine's limits, beside its lists: a vibestd that cannot say it shows the rest. False,
    /// as nothing has changed yet.
    fn read_usage(&mut self, environment_id: &str, reads: &mut Reads) -> bool {
        if !self.usage_reads.insert(environment_id.into()) {
            return false;
        }
        let (client, environment_id) = (self.client.clone(), environment_id.to_string());
        reads.spawn(async move {
            tokio::time::sleep(USAGE_WAIT).await;
            let usage = client.usage_list(&Target::environment(&environment_id)).await;
            Done::Usage(environment_id, usage)
        });
        false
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
                self.read_usage(&read.environment_id, reads);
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
            Done::Usage(environment_id, usage) => {
                self.usage_reads.remove(&environment_id);
                let Ok(usage) = usage else { return false };
                if self.snapshot.usage.get(&environment_id) == Some(&usage) {
                    return false;
                }
                self.snapshot.usage.insert(environment_id, usage);
                true
            }
        }
    }

    fn hear(&mut self, environment_id: &str, session_id: &str) -> &mut Heard {
        let key = session_tab_key(environment_id, session_id);
        self.snapshot.heard.entry(key).or_default()
    }

    /// Applies an event to the rows read beside the state: whether it changed them.
    fn apply_rows(&mut self, event: &Event, reads: &mut Reads) -> bool {
        match event {
            Event::ProjectUpdated(e) => {
                // A project added after its environment's lists were read (`vibest project add`).
                let key = (e.environment_id.to_string(), e.data.project.project_id.to_string());
                if !self.snapshot.issues.contains_key(&key) {
                    let client = self.client.clone();
                    reads.spawn(async move {
                        let issues = client.issue_list(&Target::project(&key.0, &key.1)).await;
                        Done::Issues(key, issues)
                    });
                }
                false
            }
            Event::SessionExecutionCompleted(e) => self.read_usage(&e.environment_id, reads),
            Event::SessionExecutionFailed(e) => self.read_usage(&e.environment_id, reads),
            Event::SessionExecutionInterrupted(e) => self.read_usage(&e.environment_id, reads),
            Event::SessionExecutionUnresolved(e) => self.read_usage(&e.environment_id, reads),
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
                self.snapshot.usage.remove(e.data.environment_id.as_str());
                true
            }
            Event::SessionTranscriptChanged(e) => {
                self.hear(&e.environment_id, &e.data.session_id).transcript += 1;
                true
            }
            Event::SessionRequestChanged(e) => {
                self.hear(&e.environment_id, &e.data.session_id).requests += 1;
                true
            }
            Event::SessionInboxEnqueued(e) => {
                self.hear(&e.environment_id, &e.data.session_id).queue += 1;
                true
            }
            Event::SessionInboxDelivered(e) => {
                self.hear(&e.environment_id, &e.data.session_id).queue += 1;
                true
            }
            Event::SessionInboxFailed(e) => {
                self.hear(&e.environment_id, &e.data.session_id).queue += 1;
                true
            }
            Event::SessionInboxDropped(e) => {
                self.hear(&e.environment_id, &e.data.session_id).queue += 1;
                true
            }
            _ => false,
        }
    }
}

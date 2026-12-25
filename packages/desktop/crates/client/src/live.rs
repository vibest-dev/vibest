//! From apps/vibest-desktop/crates/app/src/live.rs.
//!
//! The connection to vibestd: subscribe to the event stream, read the inventory, read a machine's lists on its
//! `server.connected`, apply the events, and on stream end show "Reconnecting to vibest…", wait and start again. Each list
//! is read in a task of its own ([`Reads`]) and shows as soon as it is there. One that fails says why in
//! `Watched::lists` and is read again by itself, while the others and the events go on. Each change is published as a
//! shared [`Snapshot`]; an event that changes nothing publishes nothing.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::{Notify, Semaphore, broadcast, watch};
use tokio::task::JoinSet;
use vibest_api::types::{
    AttentionInfo, AttentionInfoResolvedAt, AutomationInfo, EnvironmentInfo, Event, IssueInfo, SessionInfo,
    UsagePageDataItem,
};
use vibest_api::{Client, Error, Events, Target};
use vibest_state::Watched;
use vibest_state::harness::harnesses_connected;
use vibest_state::watch::{
    List, News, RECONNECTING, Reads, apply_event, empty_state, environment_of, news_of, projects_read, read_ended,
    sessions_read, with_inventory,
};

pub const CONNECTING: &str = "Connecting…";
pub const RETRY: Duration = Duration::from_secs(3);
/// The used limits are read this long after a turn, once for the turns that end together.
const USAGE_WAIT: Duration = Duration::from_secs(1);
/// How often a machine that joins is asked about, each time after twice the wait.
const JOIN_READS: u32 = 5;
/// So many lists of issues are read at a time: a person can have many projects.
const ISSUE_READS: usize = 8;
/// So much news of conversations is kept for the one who hears it. Who missed some reads all again.
const NEWS: usize = 256;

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
    /// What each harness has used of its limits, by environment id.
    pub usage: HashMap<String, Vec<UsagePageDataItem>>,
    pub problem: Option<Problem>,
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

/// Puts what was read in its place.
type Put = Box<dyn FnOnce(&mut Snapshot) + Send>;

/// A read that ended.
enum Done {
    List {
        environment_id: String,
        list: List,
        read: u64,
        rows: Result<Put, Error>,
    },
    Usage(String, Result<Vec<UsagePageDataItem>, Error>),
    /// The machine as vibestd lists it after so many reads.
    Joined(String, u32, Option<Box<EnvironmentInfo>>),
}

/// The reads of one event stream; they end with it.
type Tasks = JoinSet<Done>;

/// What is asked with the sessions of a machine: the kind of this computer, or the machine's place in the runtimes here.
#[derive(Clone, Copy)]
enum Beside {
    Kind,
    Place,
    Nothing,
}

/// A machine as vibestd lists it, with its place in the runtimes here.
async fn listed(client: &Client, environment_id: &str) -> Option<Box<EnvironmentInfo>> {
    let mut machines = client.environment_list().await.ok()?.data.into_iter();
    machines
        .find(|e| e.environment_id.as_str() == environment_id)
        .map(Box::new)
}

/// Takes the place of a machine in the runtimes here: whether it is another one.
fn placed(state: &mut Watched, machine: EnvironmentInfo) -> bool {
    let mut known = state.environments.iter_mut();
    let Some(known) = known.find(|e| e.environment_id == machine.environment_id) else {
        return false;
    };
    let is_new = known.here != machine.here;
    known.here = machine.here;
    is_new
}

async fn read_list(client: &Client, environment_id: &str, list: &List, beside: Beside) -> Result<Put, Error> {
    let to = &Target::environment(environment_id);
    let at = environment_id.to_string();
    let put: Put = match list {
        List::Projects => {
            let projects = client.project_list(to).await?;
            Box::new(move |s: &mut Snapshot| projects_read(&mut s.state, &at, &projects, now()))
        }
        List::Sessions => {
            // A vibestd that cannot say these keeps the sessions no less.
            let kind = async {
                match beside {
                    Beside::Kind => client.server_ping().await.ok()?.kind,
                    _ => None,
                }
            };
            let place = async {
                match beside {
                    Beside::Place => listed(client, environment_id).await,
                    _ => None,
                }
            };
            let sessions = async { tokio::try_join!(client.session_list(to), client.session_status(to)) };
            let (sessions, kind, machine) = tokio::join!(sessions, kind, place);
            let (sessions, statuses) = sessions?;
            let statuses: Vec<_> = statuses.0.into_values().collect();
            let kind = kind.and_then(|kind| serde_json::from_value(serde_json::to_value(kind).ok()?).ok());
            Box::new(move |s: &mut Snapshot| {
                let state = &mut s.state;
                state.local_kind = kind.or(state.local_kind);
                if let Some(machine) = machine {
                    placed(state, *machine);
                }
                sessions_read(state, &at, &sessions, &statuses);
            })
        }
        List::Harnesses => {
            let harnesses = client.harness_list(to).await?.data;
            Box::new(move |s: &mut Snapshot| harnesses_connected(&mut s.state, &at, &harnesses))
        }
        List::Attention => {
            let attention = client.attention_list(to).await?;
            Box::new(move |s: &mut Snapshot| {
                s.attention.insert(at, attention);
            })
        }
        List::Automations => {
            let automations = client.automation_list(to).await?;
            Box::new(move |s: &mut Snapshot| {
                s.automations.insert(at, automations);
            })
        }
        List::Issues(project_id) => {
            let issues = client.issue_list(&Target::project(environment_id, project_id)).await?;
            let key = (at, project_id.clone());
            Box::new(move |s: &mut Snapshot| {
                s.issues.insert(key, issues);
            })
        }
    };
    Ok(put)
}

pub struct Live {
    client: Client,
    retry: Duration,
    wake: Arc<Notify>,
    snapshot: Snapshot,
    reads: Reads,
    issue_reads: Arc<Semaphore>,
    /// The machines whose used limits are being read.
    usage_reads: HashSet<String>,
    publish: watch::Sender<Arc<Snapshot>>,
    news: broadcast::Sender<News>,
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
            reads: Reads::default(),
            issue_reads: Arc::new(Semaphore::new(ISSUE_READS)),
            usage_reads: HashSet::new(),
            publish,
            news: broadcast::Sender::new(NEWS),
        };
        (live, receive)
    }

    /// Where it is told what changed of the conversations. They are not in the snapshot: most are not on screen.
    pub fn news(&self) -> broadcast::Sender<News> {
        self.news.clone()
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
            tokio::time::timeout(self.retry, self.wake.notified()).await.ok();
        }
    }

    async fn follow(&mut self, mut events: Events) {
        let mut tasks = Tasks::new();
        self.reads = Reads::default();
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
                    if let Some(news) = news_of(&event) {
                        self.news.send(news).ok();
                    }
                    self.reads.arrive(&event);
                    changed |= self.apply(&event, &mut tasks);
                    changed
                }
                Some(done) = tasks.join_next() => {
                    let mut changed = false;
                    let mut done = Some(done);
                    // The lists that are there by now show together.
                    while let Some(ended) = done {
                        #[expect(clippy::expect_used, reason = "a read has nothing that panics")]
                        let ended = ended.expect("a read does not panic");
                        changed |= self.settle(ended, &mut tasks);
                        done = tasks.try_join_next();
                    }
                    changed
                }
            };
            if changed {
                self.send();
            }
        }
    }

    fn start(&mut self, environment_id: &str, list: List, tasks: &mut Tasks) {
        let read = self.reads.start(environment_id, list.clone());
        self.read(environment_id, list, read, Duration::ZERO, tasks);
    }

    fn read(&self, environment_id: &str, list: List, read: u64, wait: Duration, tasks: &mut Tasks) {
        let state = &self.snapshot.state;
        let mut machines = state.environments.iter();
        let machine = machines.find(|e| e.environment_id.as_str() == environment_id);
        let placed = machine.is_some_and(|e| e.here.is_some() && vibest_state::is_connected(e));
        let beside = match state.local_environment_id.as_deref() == Some(environment_id) {
            true => Beside::Kind,
            false if placed => Beside::Nothing,
            false => Beside::Place,
        };
        let (client, turns) = (self.client.clone(), self.issue_reads.clone());
        let environment_id = environment_id.to_string();
        tasks.spawn(async move {
            tokio::time::sleep(wait).await;
            let _turn = match list {
                List::Issues(_) => turns.acquire().await.ok(),
                _ => None,
            };
            let rows = read_list(&client, &environment_id, &list, beside).await;
            Done::List {
                environment_id,
                list,
                read,
                rows,
            }
        });
    }

    /// Reads what is used of a machine's limits, beside its lists: a vibestd that cannot say it shows the rest. False,
    /// as nothing has changed yet.
    fn read_usage(&mut self, environment_id: &str, wait: Duration, tasks: &mut Tasks) -> bool {
        if !self.usage_reads.insert(environment_id.into()) {
            return false;
        }
        let (client, environment_id) = (self.client.clone(), environment_id.to_string());
        tasks.spawn(async move {
            tokio::time::sleep(wait).await;
            let usage = client.usage_list(&Target::environment(&environment_id)).await;
            Done::Usage(environment_id, usage)
        });
        false
    }

    /// Asks again for a machine that herdr-core here does not show yet: it joins after vibestd has connected to it, and
    /// nothing tells when.
    fn read_joining(&self, environment_id: &str, reads: u32, tasks: &mut Tasks) {
        let mut machines = self.snapshot.state.environments.iter();
        let machine = machines.find(|e| e.environment_id.as_str() == environment_id);
        let is_joining = machine.is_some_and(|machine| {
            let mut here = machine.here.iter().flatten();
            vibest_state::is_connected(machine) && here.any(|shown| shown.runtime == "hc" && !shown.visible)
        });
        if !is_joining || reads == JOIN_READS {
            return;
        }
        let (client, environment_id) = (self.client.clone(), environment_id.to_string());
        let wait = self.retry.saturating_mul(1 << reads);
        tasks.spawn(async move {
            tokio::time::sleep(wait).await;
            let machine = listed(&client, &environment_id).await;
            Done::Joined(environment_id, reads + 1, machine)
        });
    }

    /// Applies a read that ended, then what happened while it was under way: whether it changed the snapshot.
    fn settle(&mut self, done: Done, tasks: &mut Tasks) -> bool {
        match done {
            Done::List {
                environment_id,
                list,
                read,
                rows: Ok(put),
            } => {
                let Some(since) = self.reads.settle(&environment_id, list.clone(), read) else {
                    return false;
                };
                put(&mut self.snapshot);
                for event in &since {
                    self.apply(event, tasks);
                }
                read_ended(&mut self.snapshot.state, &environment_id, list.clone(), Ok(()));
                match list {
                    List::Projects => {
                        let projects = self.snapshot.state.projects.iter();
                        let here = projects.filter(|project| project.environment_id == environment_id);
                        let ids: Vec<String> = here.map(|project| project.id().to_string()).collect();
                        for id in ids {
                            if !self.reads.is_under_way(&environment_id, List::Issues(id.clone())) {
                                self.start(&environment_id, List::Issues(id), tasks);
                            }
                        }
                    }
                    List::Sessions => {
                        self.read_usage(&environment_id, Duration::ZERO, tasks);
                        self.read_joining(&environment_id, 0, tasks);
                    }
                    _ => {}
                }
                true
            }
            Done::List {
                environment_id,
                list,
                read,
                rows: Err(error),
            } => {
                if !self.reads.is_current(&environment_id, list.clone(), read) {
                    return false;
                }
                self.read(&environment_id, list.clone(), read, self.retry, tasks);
                read_ended(&mut self.snapshot.state, &environment_id, list, Err(error.message()));
                true
            }
            Done::Usage(environment_id, usage) => {
                self.usage_reads.remove(&environment_id);
                let Ok(usage) = usage else { return false };
                if self.snapshot.usage.get(&environment_id) == Some(&usage) {
                    return false;
                }
                self.snapshot.usage.insert(environment_id, usage);
                true
            }
            Done::Joined(environment_id, reads, machine) => {
                let changed = machine.is_some_and(|machine| placed(&mut self.snapshot.state, *machine));
                self.read_joining(&environment_id, reads, tasks);
                changed
            }
        }
    }

    /// Applies an event: whether it changed the snapshot.
    fn apply(&mut self, event: &Event, tasks: &mut Tasks) -> bool {
        let changed = self.apply_rows(event, tasks);
        apply_event(&mut self.snapshot.state, event, now()) || changed
    }

    /// Applies an event to the rows read beside the state: whether it changed them.
    fn apply_rows(&mut self, event: &Event, tasks: &mut Tasks) -> bool {
        match event {
            Event::ServerConnected(_) => {
                let at = environment_of(event);
                for list in [
                    List::Projects,
                    List::Sessions,
                    List::Harnesses,
                    List::Attention,
                    List::Automations,
                ] {
                    self.start(at, list, tasks);
                }
                false
            }
            Event::ProjectUpdated(e) => {
                // A project added after its environment's lists were read (`vibest project add`).
                let key = (e.environment_id.to_string(), e.data.project.project_id.to_string());
                let issues = List::Issues(key.1.clone());
                if !self.snapshot.issues.contains_key(&key) && !self.reads.is_under_way(&key.0, issues.clone()) {
                    self.start(&key.0, issues, tasks);
                }
                false
            }
            Event::SessionExecutionCompleted(e) => self.read_usage(&e.environment_id, USAGE_WAIT, tasks),
            Event::SessionExecutionFailed(e) => self.read_usage(&e.environment_id, USAGE_WAIT, tasks),
            Event::SessionExecutionInterrupted(e) => self.read_usage(&e.environment_id, USAGE_WAIT, tasks),
            Event::SessionExecutionUnresolved(e) => self.read_usage(&e.environment_id, USAGE_WAIT, tasks),
            Event::AttentionUpdated(e) => {
                let item = &e.data.attention;
                let Some(list) = self.snapshot.attention.get_mut(e.environment_id.as_str()) else {
                    return false;
                };
                list.retain(|each| each.attention_id != item.attention_id);
                if matches!(item.resolved_at, AttentionInfoResolvedAt::Null) {
                    list.insert(0, item.clone());
                }
                true
            }
            Event::AutomationUpdated(e) => {
                let item = &e.data.automation;
                let Some(list) = self.snapshot.automations.get_mut(e.environment_id.as_str()) else {
                    return false;
                };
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
            _ => false,
        }
    }
}

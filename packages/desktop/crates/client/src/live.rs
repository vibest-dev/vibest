//! From apps/vibest-desktop/crates/app/src/live.rs.
//!
//! The connection to vibestd: subscribe to the event stream, read the inventory, read a machine's lists on its
//! `server.connected`, apply the events, and on stream end show "Reconnecting…" and start again. Each list is
//! read in a task of its own ([`Reads`]) and shows as soon as it is there. One that fails says why in `Watched::lists`
//! and is read again by itself, while the others and the events go on. Each change is published as a shared
//! [`Snapshot`]; an event that changes nothing publishes nothing.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::{Notify, broadcast, mpsc, watch};
use tokio::task::JoinSet;
use tokio::time::Instant;
use vibest_api::types::{
    AttentionInfo, AttentionInfoResolvedAt, AutomationInfo, EnvironmentInfo, Event, HarnessInfo, IssueInfo, SessionInfo,
};
use vibest_api::{Client, Error, Events, ProtocolOlder, Target};
use vibest_state::Watched;
use vibest_state::harness::{Availability, harness_changed, harnesses_connected};
use vibest_state::model::mark_away;
use vibest_state::news::{News, news_of, runs_news_of};
use vibest_state::watch::{
    List, RECONNECTING, Reads, apply_event, earlier_read, empty_state, environment_of, projects_read, read_ended,
    sessions_read, statuses_read, with_inventory,
};

use crate::bundled::{LocalVibest, Probe, VibestHost, is_older};

pub const CONNECTING: &str = "Connecting…";
pub const RETRY: Duration = Duration::from_secs(3);
/// How long vibestd caches `hc` terminal listings after `hc` turns visible; wait past it before re-reading sessions.
const CACHE_WAIT: Duration = Duration::from_secs(1);
/// How often the local machine is asked again for coding agents when none are installed.
pub const HARNESS_POLL: Duration = Duration::from_secs(5);
/// Multiples of `retry` between joining reads: every 3 s for the first half minute, then 6, 12, 24 and 48 s.
const JOIN_WAITS: &[u32] = &[1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 4, 8, 16];
/// So much news of conversations is kept for the one who hears it. Who missed some reads all again.
const NEWS: usize = 256;

/// Why the app cannot watch vibestd, or needs the person's attention about local Vibest.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// First start with no Vibest on this Mac: installing the bundled CLI and starting vibestd.
    SettingUp,
    /// The socket is missing or refuses: offer to start vibest.
    NotRunning,
    /// `ProtocolRejected` with the app's protocol lower than vibestd's.
    AppTooOld,
    /// `ProtocolRejected` with vibestd's protocol lower than the app's.
    VibestTooOld,
    /// vibestd refused the call for another reason.
    Refused { message: String, action: Option<String> },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Snapshot {
    pub state: Watched,
    /// By environment id.
    pub attention: HashMap<String, Vec<AttentionInfo>>,
    /// By environment id, then by project id; a project without issues is not there.
    pub issues: HashMap<String, HashMap<String, Vec<IssueInfo>>>,
    /// By environment id.
    pub automations: HashMap<String, Vec<AutomationInfo>>,
    pub problem: Option<Problem>,
    /// Vibest on this computer is older than the app. They may still understand each other: then `problem` says nothing.
    pub is_vibest_older: bool,
}

impl Snapshot {
    /// What a page says beside its rows while vibest does not answer; empty where the banner says it.
    pub fn note(&self) -> &str {
        match self.problem {
            Some(_) => "",
            None => &self.state.note,
        }
    }
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            state: empty_state(CONNECTING),
            attention: HashMap::new(),
            issues: HashMap::new(),
            automations: HashMap::new(),
            problem: None,
            is_vibest_older: false,
        }
    }
}

/// Unix time in milliseconds; inside a frame draw, answers with the frame's committed time.
pub fn now() -> i64 {
    vibest_state::clock::frame_now().unwrap_or_else(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64)
    })
}

fn local_missing_harnesses(state: &Watched) -> Option<(String, Vec<String>)> {
    let local = state.local_environment_id.as_deref()?;
    let list = state.harnesses.iter().find(|list| list.environment_id == local)?;
    if list.harnesses.is_empty() || list.harnesses.iter().any(|h| h.availability != Availability::Missing) {
        return None;
    }
    Some((local.to_string(), list.harnesses.iter().map(|h| h.id.clone()).collect()))
}

fn problem_of(error: &Error) -> Option<Problem> {
    match error {
        Error::Connect(_) => Some(Problem::NotRunning),
        Error::Api {
            protocol_older: Some(ProtocolOlder::Client),
            ..
        } => Some(Problem::AppTooOld),
        Error::Api {
            protocol_older: Some(ProtocolOlder::Server),
            ..
        } => Some(Problem::VibestTooOld),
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
        rows: Result<(Put, Option<Box<EnvironmentInfo>>), Error>,
    },
    /// The projects of a machine, for a page that asked once.
    Asked(String, u64, Result<Put, Error>),
    /// The machine as vibestd lists it after so many reads.
    Joined(String, usize, Option<Box<EnvironmentInfo>>),
    /// Refreshed local harnesses when none were installed.
    Harnesses(String, Vec<HarnessInfo>),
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

fn hc_visible(state: &Watched, environment_id: &str) -> bool {
    state
        .environments
        .iter()
        .find(|e| e.environment_id.as_str() == environment_id)
        .is_some_and(|e| {
            vibest_state::is_connected(e)
                && e.here
                    .iter()
                    .flatten()
                    .any(|shown| shown.runtime == "hc" && shown.visible)
        })
}

fn has_unplaced_hc(state: &Watched, environment_id: &str) -> bool {
    state.sessions.iter().any(|session| {
        session.environment_id() == environment_id
            && session
                .session
                .terminal
                .as_ref()
                .is_some_and(|terminal| terminal.runtime.as_str() == "hc" && terminal.environment_id.is_some())
    })
}

async fn read_list(
    client: &Client,
    environment_id: &str,
    list: &List,
    beside: Beside,
) -> Result<(Put, Option<Box<EnvironmentInfo>>), Error> {
    let to = &Target::environment(environment_id);
    let at = environment_id.to_string();
    let mut machine = None;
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
            let (sessions, kind, found) = tokio::join!(client.session_list(to), kind, place);
            let sessions = sessions?;
            let kind = kind.and_then(|kind| serde_json::from_value(serde_json::to_value(kind).ok()?).ok());
            machine = found;
            Box::new(move |s: &mut Snapshot| {
                let state = &mut s.state;
                state.local_kind = kind.or(state.local_kind);
                sessions_read(state, &at, &sessions);
            })
        }
        List::Statuses => {
            let statuses: Vec<_> = client.session_status(to).await?.0.into_values().collect();
            Box::new(move |s: &mut Snapshot| statuses_read(&mut s.state, &statuses))
        }
        List::Earlier => {
            let sessions = client.session_history(to).await?;
            Box::new(move |s: &mut Snapshot| earlier_read(&mut s.state, &at, &sessions))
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
        List::Issues => {
            let mut issues: HashMap<String, Vec<IssueInfo>> = HashMap::new();
            for issue in client.issue_list(to).await? {
                issues.entry(issue.project_id.to_string()).or_default().push(issue);
            }
            Box::new(move |s: &mut Snapshot| {
                s.issues.insert(at, issues);
            })
        }
    };
    Ok((put, machine))
}

pub struct Live {
    client: Client,
    retry: Duration,
    wake: Arc<Notify>,
    host: Option<Arc<dyn VibestHost>>,
    check_harnesses: Arc<Notify>,
    harness_poll: Duration,
    checked_first_start: bool,
    snapshot: Snapshot,
    reads: Reads,
    publish: watch::Sender<Arc<Snapshot>>,
    news: broadcast::Sender<News>,
    /// The machines whose projects are to be read once more.
    asks: mpsc::Sender<String>,
    asked: mpsc::Receiver<String>,
}

impl Live {
    /// `wake` cuts the wait before the next attempt short, after vibest was started.
    pub fn new(client: Client, retry: Duration, wake: Arc<Notify>) -> (Self, watch::Receiver<Arc<Snapshot>>) {
        let (publish, receive) = watch::channel(Arc::default());
        let (asks, asked) = mpsc::channel(1);
        let live = Self {
            client,
            retry,
            wake,
            host: None,
            check_harnesses: Arc::new(Notify::new()),
            harness_poll: HARNESS_POLL,
            checked_first_start: false,
            snapshot: Snapshot::default(),
            reads: Reads::default(),
            publish,
            news: broadcast::Sender::new(NEWS),
            asks,
            asked,
        };
        (live, receive)
    }

    /// Gives the connection loop access to the local Vibest installation and bundled CLI.
    pub fn with_host(mut self, host: Arc<dyn VibestHost>) -> Self {
        self.host = Some(host);
        self
    }

    /// Overrides how often missing local coding agents are polled (for tests).
    pub fn with_harness_poll(mut self, interval: Duration) -> Self {
        self.harness_poll = interval;
        self
    }

    /// Wakes a check for newly installed coding agents (called when the window regains focus).
    pub fn check_harnesses(&self) -> Arc<Notify> {
        self.check_harnesses.clone()
    }

    /// Where it is told what changed of the conversations. They are not in the snapshot: most are not on screen.
    pub fn news(&self) -> broadcast::Sender<News> {
        self.news.clone()
    }

    /// Takes the id of a machine whose projects are to be read once more: no event tells that a repository got a remote.
    pub fn asks(&self) -> mpsc::Sender<String> {
        self.asks.clone()
    }

    fn send(&self) {
        let mut snapshot = self.snapshot.clone();
        for session in &mut snapshot.state.sessions {
            session.address = terminal_address(&session.session);
        }
        mark_away(&mut snapshot.state);
        self.publish.send_replace(Arc::new(snapshot));
    }

    /// Runs until every receiver is gone.
    pub async fn run(mut self) {
        let mut is_lost = false;
        while !self.publish.is_closed() {
            let lasted = match self.client.event_subscribe().await {
                Ok(events) => {
                    let since = Instant::now();
                    self.follow(events).await;
                    since.elapsed()
                }
                // It is not said to be down yet: after an upgrade it is back in a moment.
                Err(Error::Connect(_)) if is_lost => Duration::ZERO,
                Err(Error::Connect(_)) => {
                    if self.handle_not_running().await {
                        continue;
                    }
                    Duration::ZERO
                }
                Err(error) => {
                    self.refused(&error);
                    Duration::ZERO
                }
            };
            self.snapshot.state.note = RECONNECTING.into();
            self.send();
            // The first try after a connection was lost is made at once, unless vibestd ended it as soon as it was there.
            is_lost = lasted >= self.retry;
            if !is_lost {
                tokio::time::timeout(self.retry, self.wake.notified()).await.ok();
            }
        }
    }

    /// Handles a connection failure on startup: installs bundled Vibest silently when absent, or tells when the one that
    /// is there is older than the app. Returns `true` when first-start setup succeeded and the loop should reconnect at
    /// once.
    async fn handle_not_running(&mut self) -> bool {
        let Some(host) = self.host.clone() else {
            self.snapshot.problem = Some(Problem::NotRunning);
            return false;
        };
        if self.checked_first_start {
            if self.snapshot.problem != Some(Problem::VibestTooOld) {
                self.snapshot.problem = Some(Problem::NotRunning);
            }
            return false;
        }
        self.checked_first_start = true;
        let probe_host = host.clone();
        let installed = tokio::task::spawn_blocking(move || probe_host.probe_installed())
            .await
            .unwrap_or(Probe::Unknown);
        match installed {
            Probe::Missing if host.bundled_version().is_some() => {
                self.snapshot.problem = Some(Problem::SettingUp);
                self.snapshot.state.note.clear();
                self.send();
                let result = tokio::task::spawn_blocking(move || host.install_and_start())
                    .await
                    .unwrap_or_else(|error| Err(error.to_string()));
                match result {
                    Ok(()) => true,
                    Err(why) => {
                        self.snapshot.problem = Some(Problem::Refused {
                            message: format!("Couldn't set up Vibest: {why}"),
                            action: None,
                        });
                        false
                    }
                }
            }
            installed => {
                self.snapshot.is_vibest_older = matches!(
                    installed,
                    Probe::Installed(LocalVibest { version: Some(version), .. }) if is_older(&version, self.app_version())
                );
                self.snapshot.problem = Some(Problem::NotRunning);
                false
            }
        }
    }

    /// Takes why vibestd refused.
    fn refused(&mut self, error: &Error) {
        self.snapshot.problem = problem_of(error);
        // One that is stopping, such as for its update, says nothing of its version.
        let is_stopping = matches!(error, Error::Api { tag, .. } if tag == "ServerStopping");
        match self.snapshot.problem {
            Some(Problem::VibestTooOld) => self.snapshot.is_vibest_older = true,
            Some(Problem::AppTooOld | Problem::Refused { .. }) if !is_stopping => self.snapshot.is_vibest_older = false,
            _ => {}
        }
        // Who refuses is installed: when it stops, such as for its update, nothing is set up.
        self.checked_first_start = true;
    }

    fn app_version(&self) -> &str {
        let bundled = self.host.as_deref().and_then(|host| host.bundled_version());
        bundled.unwrap_or(vibest_api::APP_VERSION)
    }

    async fn is_vibestd_older(&self) -> bool {
        let ping = self.client.server_ping().await;
        ping.is_ok_and(|ping| is_older(&ping.version, self.app_version()))
    }

    async fn follow(&mut self, mut events: Events) {
        let mut tasks = Tasks::new();
        self.reads = Reads::default();
        let mut ready = false;
        let mut checking_harnesses = false;
        let mut was_missing_harnesses = false;
        let harness_sleep = tokio::time::sleep(self.harness_poll);
        tokio::pin!(harness_sleep);
        loop {
            let missing_harnesses = ready.then(|| local_missing_harnesses(&self.snapshot.state)).flatten();
            let now_missing = missing_harnesses.is_some();
            if now_missing && !was_missing_harnesses {
                harness_sleep.as_mut().reset(Instant::now() + self.harness_poll);
            }
            was_missing_harnesses = now_missing;
            let poll_harnesses = now_missing && !checking_harnesses;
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
                                self.snapshot.is_vibest_older = self.is_vibestd_older().await;
                                self.checked_first_start = true;
                                ready = true;
                            }
                            Err(error) => {
                                self.refused(&error);
                                return;
                            }
                        }
                    }
                    for news in [news_of(&event), runs_news_of(&event)].into_iter().flatten() {
                        self.news.send(news).ok();
                    }
                    self.reads.arrive(&event);
                    changed |= self.apply(&event, &mut tasks);
                    changed
                }
                Some(environment_id) = self.asked.recv(), if ready => {
                    self.read_projects_once(environment_id, &mut tasks);
                    false
                }
                () = &mut harness_sleep, if poll_harnesses => {
                    if let Some((environment_id, ids)) = missing_harnesses {
                        checking_harnesses = true;
                        harness_sleep.as_mut().reset(Instant::now() + self.harness_poll);
                        self.refresh_harnesses(environment_id, ids, &mut tasks);
                    }
                    false
                }
                () = self.check_harnesses.notified(), if poll_harnesses => {
                    if let Some((environment_id, ids)) = missing_harnesses {
                        checking_harnesses = true;
                        harness_sleep.as_mut().reset(Instant::now() + self.harness_poll);
                        self.refresh_harnesses(environment_id, ids, &mut tasks);
                    }
                    false
                }
                Some(done) = tasks.join_next() => {
                    let mut changed = false;
                    let mut done = Some(done);
                    // The lists that are there by now show together.
                    while let Some(ended) = done {
                        #[expect(clippy::expect_used, reason = "a read has nothing that panics")]
                        let ended = ended.expect("a read does not panic");
                        if matches!(ended, Done::Harnesses(..)) {
                            checking_harnesses = false;
                            harness_sleep.as_mut().reset(Instant::now() + self.harness_poll);
                        }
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

    fn refresh_harnesses(&self, environment_id: String, ids: Vec<String>, tasks: &mut Tasks) {
        let client = self.client.clone();
        tasks.spawn(async move {
            let target = Target::environment(&environment_id);
            let mut infos = Vec::with_capacity(ids.len());
            for id in ids {
                if let Ok(info) = client.harness_get(&target, &id).await {
                    infos.push(info);
                }
            }
            Done::Harnesses(environment_id, infos)
        });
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
        let (client, environment_id) = (self.client.clone(), environment_id.to_string());
        tasks.spawn(async move {
            tokio::time::sleep(wait).await;
            let rows = read_list(&client, &environment_id, &list, beside).await;
            Done::List {
                environment_id,
                list,
                read,
                rows,
            }
        });
    }

    /// Reads the projects of a machine once more, and only once: what the client has stays when that fails.
    fn read_projects_once(&mut self, environment_id: String, tasks: &mut Tasks) {
        if self.reads.is_under_way(&environment_id, List::Projects) {
            return;
        }
        let read = self.reads.start(&environment_id, List::Projects);
        let client = self.client.clone();
        tasks.spawn(async move {
            let rows = read_list(&client, &environment_id, &List::Projects, Beside::Nothing)
                .await
                .map(|(put, _)| put);
            Done::Asked(environment_id, read, rows)
        });
    }

    /// Asks again for a machine that herdr-core here does not show yet: it joins after vibestd has connected to it, and
    /// nothing tells when.
    fn read_joining(&self, environment_id: &str, reads: usize, tasks: &mut Tasks) {
        let mut machines = self.snapshot.state.environments.iter();
        let machine = machines.find(|e| e.environment_id.as_str() == environment_id);
        let is_joining = machine.is_some_and(|machine| {
            let mut here = machine.here.iter().flatten();
            vibest_state::is_connected(machine) && here.any(|shown| shown.runtime == "hc" && !shown.visible)
        });
        let Some(&factor) = is_joining.then(|| JOIN_WAITS.get(reads)).flatten() else {
            return;
        };
        let (client, environment_id) = (self.client.clone(), environment_id.to_string());
        let wait = self.retry.saturating_mul(factor);
        tasks.spawn(async move {
            tokio::time::sleep(wait).await;
            let machine = listed(&client, &environment_id).await;
            Done::Joined(environment_id, reads + 1, machine)
        });
    }

    /// Updates the state for a computer and reads its sessions once more when herdr-core turns visible while hc
    /// sessions of that computer are still unplaced (or still being read).
    fn watch_hc(
        &mut self,
        environment_id: &str,
        wait: Duration,
        tasks: &mut Tasks,
        change: impl FnOnce(&mut Watched) -> bool,
    ) -> bool {
        let was_visible = hc_visible(&self.snapshot.state, environment_id);
        let changed = change(&mut self.snapshot.state);
        if !was_visible
            && hc_visible(&self.snapshot.state, environment_id)
            && (self.reads.is_under_way(environment_id, List::Sessions)
                || has_unplaced_hc(&self.snapshot.state, environment_id))
        {
            let read = self.reads.start(environment_id, List::Sessions);
            self.read(environment_id, List::Sessions, read, wait, tasks);
        }
        changed
    }

    /// Applies a read that ended, then what happened while it was under way: whether it changed the snapshot.
    fn settle(&mut self, done: Done, tasks: &mut Tasks) -> bool {
        match done {
            Done::List {
                environment_id,
                list,
                read,
                rows: Ok((put, machine)),
            } => {
                let Some(since) = self.reads.settle(&environment_id, list.clone(), read) else {
                    return false;
                };
                put(&mut self.snapshot);
                for event in &since {
                    self.apply(event, tasks);
                }
                read_ended(&mut self.snapshot.state, &environment_id, list.clone(), Ok(()));
                if let Some(machine) = machine {
                    self.watch_hc(&environment_id, CACHE_WAIT, tasks, |state| placed(state, *machine));
                }
                if list == List::Sessions {
                    self.read_joining(&environment_id, 0, tasks);
                    self.start(&environment_id, List::Statuses, tasks);
                    self.start(&environment_id, List::Earlier, tasks);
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
            Done::Asked(environment_id, read, rows) => {
                let Some(since) = self.reads.settle(&environment_id, List::Projects, read) else {
                    return false;
                };
                let Ok(put) = rows else { return false };
                put(&mut self.snapshot);
                for event in &since {
                    self.apply(event, tasks);
                }
                true
            }
            Done::Joined(environment_id, reads, machine) => {
                let changed = machine.is_some_and(|machine| {
                    self.watch_hc(&environment_id, Duration::ZERO, tasks, |state| placed(state, *machine))
                });
                self.read_joining(&environment_id, reads, tasks);
                changed
            }
            Done::Harnesses(environment_id, infos) => {
                let before = self.snapshot.state.harnesses.clone();
                for info in &infos {
                    harness_changed(&mut self.snapshot.state, &environment_id, info);
                }
                self.snapshot.state.harnesses != before
            }
        }
    }

    /// Applies an event: whether it changed the snapshot.
    fn apply(&mut self, event: &Event, tasks: &mut Tasks) -> bool {
        let changed = self.apply_rows(event, tasks);
        let state_changed = match event {
            Event::EnvironmentUpdated(e) => {
                self.watch_hc(&e.data.environment.environment_id, Duration::ZERO, tasks, |state| {
                    apply_event(state, event, now())
                })
            }
            _ => apply_event(&mut self.snapshot.state, event, now()),
        };
        state_changed || changed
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
                    List::Issues,
                ] {
                    self.start(at, list, tasks);
                }
                false
            }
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
                self.snapshot.issues.remove(e.data.environment_id.as_str());
                true
            }
            _ => false,
        }
    }
}

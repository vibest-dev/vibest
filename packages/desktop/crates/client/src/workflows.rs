//! The runs of workflows that a page shows. vibestd announces no run, so a run is read again when something is said that
//! can change it (`News::Runs`), and a run that ended is never read again.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use tokio::sync::broadcast::error::RecvError;
use tokio::sync::mpsc;
use vibest_api::types::WorkflowRun;
use vibest_api::{Error, Target};
use vibest_state::model::environment_down;
use vibest_state::panel_tabs::{PanelTab, WorkflowRef};
use vibest_state::watch::News;
use vibest_state::workflow::{Run, Status, sort};

use crate::live::now;
use crate::store::Store;
use crate::work::Job;

/// The times of what runs are drawn again so often.
const SECOND: Duration = Duration::from_secs(1);

/// An environment, and a session or a run on it.
type Key = (String, String);

struct Read<T> {
    /// Something was said that can have changed it since it was asked for last.
    is_stale: bool,
    job: Option<Job<Result<T, Error>>>,
    value: Option<T>,
    problem: Option<String>,
}

impl<T> Default for Read<T> {
    fn default() -> Self {
        Self {
            is_stale: true,
            job: None,
            value: None,
            problem: None,
        }
    }
}

impl<T> Read<T> {
    fn is_due(&self) -> bool {
        self.is_stale && self.job.is_none()
    }

    fn start(&mut self, job: Job<Result<T, Error>>) {
        (self.is_stale, self.job) = (false, Some(job));
    }

    /// What came, if something did.
    fn take(&mut self) -> Option<&T> {
        let found = self.job.as_mut().and_then(Job::take)?;
        self.job = None;
        match found {
            Ok(value) => {
                self.problem = None;
                Some(self.value.insert(value))
            }
            Err(error) => {
                self.problem = Some(error.message());
                None
            }
        }
    }
}

/// The news, as long as this is kept.
struct Hearing {
    /// None for news that was missed.
    told: mpsc::UnboundedReceiver<Option<News>>,
    _job: Job<()>,
}

impl Hearing {
    fn new(store: &Store) -> Self {
        let (mut news, wake) = (store.hear_news(), store.work().wake());
        let (tell, told) = mpsc::unbounded_channel();
        let job = store.work().start(async move {
            loop {
                let heard = match news.recv().await {
                    Ok(heard @ (News::Runs { .. } | News::Connected(_))) => Some(heard),
                    Ok(News::Said(_) | News::Asked(_)) => continue,
                    Err(RecvError::Lagged(_)) => None,
                    Err(RecvError::Closed) => return,
                };
                if tell.send(heard).is_err() {
                    return;
                }
                wake();
            }
        });
        Self { told, _job: job }
    }
}

#[derive(Default)]
pub struct Workflows {
    lists: HashMap<Key, Read<Vec<Run>>>,
    runs: HashMap<Key, Read<Run>>,
    stops: Vec<(Key, Job<Result<Run, Error>>)>,
    second: Option<Job<()>>,
    hearing: Option<Hearing>,
    /// The machines that are gone, and since when: nothing is read there, and no time goes on.
    gone: HashMap<String, i64>,
}

/// The open tabs that have a run, shown or not, and the conversation in use: what is read is kept for these alone.
/// None for the runs while no project is in use: its tabs are not known.
fn kept(store: &Store) -> (Option<HashSet<Key>>, Option<Key>) {
    let runs = store.group().map(|_| {
        let tabs = store.panel().layout.places.values().flat_map(|place| &place.tabs);
        let runs = tabs.filter_map(|item| item.file()?.workflow.as_deref());
        runs.map(|at| (at.environment_id.clone(), at.run_id.clone())).collect()
    });
    let session = store.session();
    let list = session.map(|session| (session.environment_id().to_string(), session.id().to_string()));
    (runs, list)
}

/// What is on screen.
struct Wanted {
    /// The runs of the conversation in use, for Overview.
    list: Option<Key>,
    /// The runs whose pages show.
    pages: Vec<Key>,
}

fn wanted(store: &Store) -> Wanted {
    let session = store.session().filter(|_| store.shows(PanelTab::Overview));
    let list = session.map(|session| (session.environment_id().to_string(), session.id().to_string()));
    let shown = store.panel_visible().then(|| store.panel().layout.visible());
    let runs = shown
        .into_iter()
        .flatten()
        .filter_map(|item| item.file()?.workflow.as_deref());
    let pages = runs.map(|at| (at.environment_id.clone(), at.run_id.clone())).collect();
    Wanted { list, pages }
}

/// The generated run as the pages read it.
fn plain(run: WorkflowRun) -> Result<Run, Error> {
    serde_json::to_value(run)
        .and_then(serde_json::from_value)
        .map_err(Error::Decode)
}

impl Workflows {
    /// The runs that a session started, running first and then the newest; none until they were read.
    pub fn of(&self, environment_id: &str, session_id: &str) -> &[Run] {
        let key = (environment_id.to_string(), session_id.to_string());
        let list = self.lists.get(&key).and_then(|read| read.value.as_deref());
        list.unwrap_or_default()
    }

    pub fn run(&self, at: &WorkflowRef) -> Option<&Run> {
        self.runs
            .get(&(at.environment_id.clone(), at.run_id.clone()))?
            .value
            .as_ref()
    }

    /// Until when the times of an environment go: now, or when it went.
    pub fn time_on(&self, environment_id: &str) -> i64 {
        self.gone.get(environment_id).copied().unwrap_or_else(now)
    }

    /// Why a run could not be read the last time.
    pub fn problem(&self, at: &WorkflowRef) -> Option<&str> {
        let read = self.runs.get(&(at.environment_id.clone(), at.run_id.clone()))?;
        read.problem.as_deref()
    }

    /// Puts made-up runs there, for a story.
    pub fn put(&mut self, environment_id: &str, session_id: &str, runs: Vec<Run>) {
        for run in &runs {
            self.keep(environment_id, run.clone());
        }
        let key = (environment_id.to_string(), session_id.to_string());
        let read = self.lists.entry(key).or_default();
        (read.is_stale, read.value) = (false, Some(runs));
    }

    fn keep(&mut self, environment_id: &str, run: Run) {
        let key = (environment_id.to_string(), run.workflow_run_id.clone());
        let read = self.runs.entry(key).or_default();
        (read.is_stale, read.value) = (false, Some(run));
    }

    pub fn stop(&mut self, store: &Store, at: &WorkflowRef) {
        let (client, target) = (store.client().clone(), Target::environment(&at.environment_id));
        let run_id = at.run_id.clone();
        let job = store
            .work()
            .start(async move { client.workflow_stop(&target, &run_id).await.and_then(plain) });
        self.stops.push(((at.environment_id.clone(), at.run_id.clone()), job));
    }

    /// Every run of an environment that was read, on a page or in a list.
    fn known<'a>(&'a self, environment_id: &'a str) -> impl Iterator<Item = &'a Run> {
        let alone = self.runs.iter().filter(move |(key, _)| key.0 == environment_id);
        let alone = alone.filter_map(|(_, read)| read.value.as_ref());
        let listed = self.lists.iter().filter(move |(key, _)| key.0 == environment_id);
        let listed = listed.filter_map(|(_, read)| read.value.as_ref()).flatten();
        alone.chain(listed)
    }

    /// Marks what something that was said can have changed. A run that ended is left as it is.
    fn hear(&mut self, news: Option<News>) {
        let (runs, list) = match news {
            Some(News::Runs {
                environment_id,
                creator_session_id,
                session_id,
            }) => {
                let theirs = || {
                    let known = self.known(&environment_id);
                    known.filter(|run| run.creator_session_id == creator_session_id)
                };
                let has = |run: &&Run| run.steps.iter().any(|step| step.session_id == session_id);
                let owner = session_id.as_ref().and_then(|_| theirs().find(has));
                let is_running = |run: &&Run| run.status == Status::Running;
                // The run that has the agent; all that run when none is known to have it.
                let runs: Vec<String> = theirs()
                    .filter(|run| owner.is_none_or(|owner| owner.workflow_run_id == run.workflow_run_id))
                    .filter(is_running)
                    .map(|run| run.workflow_run_id.clone())
                    .collect();
                // An agent that no run is known to have can be the first of a new one; so can a message, when none runs.
                let is_new = owner.is_none() && (session_id.is_some() || runs.is_empty());
                let runs: Vec<Key> = runs.into_iter().map(|run| (environment_id.clone(), run)).collect();
                (runs, is_new.then_some((environment_id, creator_session_id)))
            }
            Some(News::Connected(environment_id)) => {
                return self.hear_all(Some(&environment_id));
            }
            None => return self.hear_all(None),
            Some(News::Said(_) | News::Asked(_)) => return,
        };
        for key in runs {
            self.runs.entry(key).or_default().is_stale = true;
        }
        if let Some(read) = list.and_then(|key| self.lists.get_mut(&key)) {
            read.is_stale = true;
        }
    }

    /// Marks all of a machine, or of every one: what happened is not known.
    fn hear_all(&mut self, on: Option<&str>) {
        let is_on = |key: &Key| on.is_none_or(|on| key.0 == on);
        for (_, read) in self.lists.iter_mut().filter(|(key, _)| is_on(key)) {
            read.is_stale = true;
        }
        for (_, read) in self.runs.iter_mut().filter(|(key, _)| is_on(key)) {
            read.is_stale = read.value.as_ref().is_none_or(|run| run.status == Status::Running);
        }
    }

    /// What is to be read now. This alone says so.
    fn due(&self, wanted: &Wanted) -> Wanted {
        let is_here = |key: &Key| !self.gone.contains_key(&key.0);
        let is_due = |key: &Key| is_here(key) && self.runs.get(key).is_none_or(Read::is_due);
        let list = wanted.list.clone().filter(is_here);
        let list = list.filter(|key| self.lists.get(key).is_none_or(Read::is_due));
        // A run of the list that changed is read alone.
        let listed = wanted.list.as_ref().and_then(|key| {
            let runs = self.lists.get(key)?.value.as_ref()?;
            let keys = runs.iter().map(|run| (key.0.clone(), run.workflow_run_id.clone()));
            Some(keys.filter(|key| is_here(key) && self.runs.get(key).is_some_and(Read::is_due)))
        });
        let mut pages: Vec<Key> = wanted.pages.iter().filter(|key| is_due(key)).cloned().collect();
        let listed: Vec<Key> = listed
            .into_iter()
            .flatten()
            .filter(|key| !pages.contains(key))
            .collect();
        pages.extend(listed);
        Wanted { list, pages }
    }

    /// Whether something is kept that nothing shows any more.
    fn holds_more(&self, (runs, list): &(Option<HashSet<Key>>, Option<Key>)) -> bool {
        let other = |key: &Key| list.as_ref().is_some_and(|list| list != key);
        let left = |runs: &HashSet<Key>| self.runs.keys().any(|key| !runs.contains(key) && !self.is_listed(key));
        self.lists.keys().any(other) || runs.as_ref().is_some_and(left)
    }

    fn is_listed(&self, (environment_id, run_id): &Key) -> bool {
        let lists = self.lists.iter().filter(|(key, _)| key.0 == *environment_id);
        let mut runs = lists.filter_map(|(_, read)| read.value.as_ref()).flatten();
        runs.any(|run| run.workflow_run_id == *run_id)
    }

    /// Drops what nothing shows any more, and ends what is still read of it.
    fn drop_left(&mut self, (runs, list): &(Option<HashSet<Key>>, Option<Key>)) {
        if let Some(list) = list {
            self.lists.retain(|key, _| key == list);
        }
        let Some(runs) = runs else { return };
        let mut read = std::mem::take(&mut self.runs);
        read.retain(|key, _| runs.contains(key) || self.is_listed(key));
        self.runs = read;
    }

    /// The machines of what is read, where one went or came back since the last time.
    fn moved(&self, store: &Store, wanted: &Wanted) -> Vec<String> {
        let state = &store.snapshot().state;
        let keys = self.lists.keys().chain(self.runs.keys());
        let keys = keys.chain(&wanted.list).chain(&wanted.pages);
        let moved = keys.map(|key| key.0.as_str()).filter(|environment_id| {
            environment_down(state, environment_id).is_some() != self.gone.contains_key(*environment_id)
        });
        let moved: HashSet<&str> = moved.collect();
        moved.into_iter().map(String::from).collect()
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        let wanted = wanted(store);
        let due = self.due(&wanted);
        let came = self
            .lists
            .values()
            .any(|read| read.job.as_ref().is_some_and(Job::is_ready))
            || self
                .runs
                .values()
                .any(|read| read.job.as_ref().is_some_and(Job::is_ready))
            || self.stops.iter().any(|(_, job)| job.is_ready())
            || self.second.as_ref().is_some_and(Job::is_ready)
            || self.hearing.as_ref().is_none_or(|hearing| !hearing.told.is_empty());
        let is_due = due.list.is_some() || !due.pages.is_empty();
        let has_moved = !self.moved(store, &wanted).is_empty();
        is_due || came || has_moved || self.holds_more(&kept(store)) || (self.second.is_none() && self.counts(&wanted))
    }

    /// Whether a time on screen goes on.
    fn counts(&self, wanted: &Wanted) -> bool {
        let runs = |run: &Run| run.status == Status::Running;
        let is_here = |key: &&Key| !self.gone.contains_key(&key.0);
        let list = wanted.list.as_ref().filter(is_here);
        let list = list.and_then(|key| self.lists.get(key)?.value.as_ref());
        list.is_some_and(|list| list.iter().any(runs))
            || wanted.pages.iter().filter(is_here).any(|key| {
                self.runs
                    .get(key)
                    .and_then(|read| read.value.as_ref())
                    .is_some_and(runs)
            })
    }

    /// Puts a run that was read into the lists that have it.
    fn relist(&mut self, environment_id: &str, run: &Run) {
        let lists = self.lists.iter_mut().filter(|(key, _)| key.0 == environment_id);
        for list in lists.filter_map(|(_, read)| read.value.as_mut()) {
            if let Some(row) = list.iter_mut().find(|row| row.workflow_run_id == run.workflow_run_id) {
                row.clone_from(run);
                sort(list);
            }
        }
    }

    /// Takes what came.
    fn take(&mut self) -> Vec<String> {
        let mut refused = vec![];
        let stopped: Vec<_> = self.stops.extract_if(.., |(_, job)| job.is_ready()).collect();
        for (key, mut job) in stopped {
            match job.take() {
                Some(Ok(run)) => {
                    self.relist(&key.0, &run);
                    self.keep(&key.0, run);
                }
                Some(Err(error)) => refused.push(error.message()),
                None => {}
            }
        }
        for read in self.lists.values_mut() {
            // A vibestd that cannot list them has no section.
            read.take();
        }
        let mut read_alone = vec![];
        for (key, read) in &mut self.runs {
            let Some(run) = read.take() else { continue };
            read_alone.push((key.0.clone(), run.clone()));
            // What was said while it was read is over with it.
            read.is_stale &= run.status == Status::Running;
        }
        for (environment_id, run) in read_alone {
            self.relist(&environment_id, &run);
        }
        refused
    }

    /// Reads what is due. Answers why a run could not be stopped.
    pub fn poll(&mut self, store: &Store) -> Vec<String> {
        let hearing = self.hearing.get_or_insert_with(|| Hearing::new(store));
        let heard: Vec<_> = std::iter::from_fn(|| hearing.told.try_recv().ok()).collect();
        let refused = self.take();
        for news in heard {
            self.hear(news);
        }
        self.drop_left(&kept(store));
        let wanted = wanted(store);
        for environment_id in self.moved(store, &wanted) {
            if self.gone.remove(&environment_id).is_some() {
                self.hear_all(Some(&environment_id));
            } else {
                self.gone.insert(environment_id, now());
            }
        }
        let due = self.due(&wanted);
        if let Some(key) = due.list {
            let (client, target) = (store.client().clone(), Target::environment(&key.0));
            let session_id = key.1.clone();
            self.lists.entry(key).or_default().start(store.work().start(async move {
                let listed = client.workflow_list(&target, &session_id).await?;
                let mut runs = listed.into_iter().map(plain).collect::<Result<Vec<_>, _>>()?;
                sort(&mut runs);
                Ok::<_, Error>(runs)
            }));
        }
        for key in due.pages {
            let (client, target) = (store.client().clone(), Target::environment(&key.0));
            let run_id = key.1.clone();
            self.runs.entry(key).or_default().start(
                store
                    .work()
                    .start(async move { client.workflow_get(&target, &run_id).await.and_then(plain) }),
            );
        }
        if self.second.as_mut().and_then(Job::take).is_some() {
            self.second = None;
        }
        if self.second.is_none() && self.counts(&wanted) {
            // Inside the future: a sleep is made on the runtime that runs it.
            self.second = Some(store.work().start(async { tokio::time::sleep(SECOND).await }));
        }
        refused
    }
}

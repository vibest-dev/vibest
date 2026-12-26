//! The runs of workflows that a page shows. vibestd announces no run, so what is on screen is read again when the
//! sessions around it say something: see `Snapshot::stirred`.

use std::collections::HashMap;
use std::time::Duration;

use vibest_api::types::WorkflowRun;
use vibest_api::{Error, Target};
use vibest_state::model::session_key;
use vibest_state::panel_tabs::{PanelTab, WorkflowRef};
use vibest_state::workflow::{Run, Status, sort};

use crate::live::Snapshot;
use crate::store::Store;
use crate::work::Job;

/// The times of what runs are drawn again so often.
const SECOND: Duration = Duration::from_secs(1);

/// An environment, and a session or a run on it.
type Key = (String, String);

struct Read<T> {
    /// What had been said when it was asked for last; None once the page left the screen.
    heard: Option<u64>,
    job: Option<Job<Result<T, Error>>>,
    value: Option<T>,
    problem: Option<String>,
}

impl<T> Default for Read<T> {
    fn default() -> Self {
        Self {
            heard: None,
            job: None,
            value: None,
            problem: None,
        }
    }
}

impl<T> Read<T> {
    fn is_due(&self, heard: u64) -> bool {
        self.job.is_none() && self.heard != Some(heard)
    }

    fn take(&mut self) -> Option<Error> {
        let found = self.job.as_mut().and_then(Job::take)?;
        self.job = None;
        match found {
            Ok(value) => {
                (self.value, self.problem) = (Some(value), None);
                None
            }
            Err(error) => {
                self.problem = Some(error.message());
                Some(error)
            }
        }
    }
}

#[derive(Default)]
pub struct Workflows {
    lists: HashMap<Key, Read<Vec<Run>>>,
    runs: HashMap<Key, Read<Run>>,
    stops: Vec<(Key, Job<Result<Run, Error>>)>,
    second: Option<Job<()>>,
}

/// What is on screen.
struct Wanted {
    /// The runs of the conversation in use, for Overview.
    list: Option<(Key, u64)>,
    /// The runs whose pages show, each with the session that started it.
    pages: Vec<(Key, u64)>,
}

fn heard(snapshot: &Snapshot, environment_id: &str, creator: &str) -> u64 {
    let count = |key: &str| snapshot.stirred.get(key).copied().unwrap_or_default();
    count(environment_id) + count(&session_key(environment_id, creator))
}

fn wanted(store: &Store) -> Wanted {
    let snapshot = store.snapshot();
    let session = store.session().filter(|_| store.shows(PanelTab::Overview));
    let list = session.map(|session| {
        let (environment_id, id) = (session.environment_id(), session.id());
        let key = (environment_id.to_string(), id.to_string());
        (key, heard(snapshot, environment_id, id))
    });
    let shown = store.panel_visible().then(|| store.panel().layout.visible());
    let runs = shown
        .into_iter()
        .flatten()
        .filter_map(|item| item.file()?.workflow.as_deref());
    let pages = runs
        .map(|at| {
            let heard = heard(snapshot, &at.environment_id, &at.creator_session_id);
            ((at.environment_id.clone(), at.run_id.clone()), heard)
        })
        .collect();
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

    /// Why a run could not be read the last time.
    pub fn problem(&self, at: &WorkflowRef) -> Option<&str> {
        let read = self.runs.get(&(at.environment_id.clone(), at.run_id.clone()))?;
        read.problem.as_deref()
    }

    /// Puts made-up runs there, for a story.
    pub fn put(&mut self, environment_id: &str, session_id: &str, runs: Vec<Run>) {
        for run in &runs {
            let key = (environment_id.to_string(), run.workflow_run_id.clone());
            self.runs.entry(key).or_default().value = Some(run.clone());
        }
        let key = (environment_id.to_string(), session_id.to_string());
        self.lists.entry(key).or_default().value = Some(runs);
    }

    pub fn stop(&mut self, store: &Store, at: &WorkflowRef) {
        let (client, target) = (store.client().clone(), Target::environment(&at.environment_id));
        let run_id = at.run_id.clone();
        let job = store
            .work()
            .start(async move { client.workflow_stop(&target, &run_id).await.and_then(plain) });
        self.stops.push(((at.environment_id.clone(), at.run_id.clone()), job));
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        let wanted = wanted(store);
        let list = wanted.list.as_ref();
        let due = list.is_some_and(|(key, heard)| self.lists.get(key).is_none_or(|read| read.is_due(*heard)))
            || wanted
                .pages
                .iter()
                .any(|(key, heard)| self.runs.get(key).is_none_or(|read| read.is_due(*heard)));
        let came = self
            .lists
            .values()
            .any(|read| read.job.as_ref().is_some_and(Job::is_ready))
            || self
                .runs
                .values()
                .any(|read| read.job.as_ref().is_some_and(Job::is_ready))
            || self.stops.iter().any(|(_, job)| job.is_ready())
            || self.second.as_ref().is_some_and(Job::is_ready);
        let left = self
            .lists
            .iter()
            .any(|(key, read)| read.heard.is_some() && list.is_none_or(|(wanted, _)| wanted != key))
            || self
                .runs
                .iter()
                .any(|(key, read)| read.heard.is_some() && !wanted.pages.iter().any(|(wanted, _)| wanted == key));
        due || came || left || (self.second.is_none() && self.counts(&wanted))
    }

    /// Whether a time on screen goes on.
    fn counts(&self, wanted: &Wanted) -> bool {
        let runs = |run: &Run| run.status == Status::Running;
        let list = wanted
            .list
            .as_ref()
            .and_then(|(key, _)| self.lists.get(key)?.value.as_ref());
        list.is_some_and(|list| list.iter().any(runs))
            || wanted.pages.iter().any(|(key, _)| {
                self.runs
                    .get(key)
                    .and_then(|read| read.value.as_ref())
                    .is_some_and(runs)
            })
    }

    /// Reads what is due. Answers why a run could not be stopped.
    pub fn poll(&mut self, store: &Store) -> Vec<String> {
        let wanted = wanted(store);
        let mut refused = vec![];
        for (key, mut job) in self.stops.extract_if(.., |(_, job)| job.is_ready()) {
            match job.take() {
                Some(Ok(run)) => self.runs.entry(key).or_default().value = Some(run),
                Some(Err(error)) => refused.push(error.message()),
                None => {}
            }
        }
        for read in self.lists.values_mut() {
            // A vibestd that cannot list them has no section.
            read.take();
        }
        for read in self.runs.values_mut() {
            read.take();
        }
        for (key, read) in &mut self.lists {
            if wanted.list.as_ref().is_none_or(|(wanted, _)| wanted != key) {
                read.heard = None;
            }
        }
        for (key, read) in &mut self.runs {
            if !wanted.pages.iter().any(|(wanted, _)| wanted == key) {
                read.heard = None;
            }
        }
        if let Some((key, heard)) = &wanted.list {
            let read = self.lists.entry(key.clone()).or_default();
            if read.is_due(*heard) {
                let (client, target) = (store.client().clone(), Target::environment(&key.0));
                let session_id = key.1.clone();
                read.job = Some(store.work().start(async move {
                    let listed = client.workflow_list(&target, &session_id).await?;
                    let mut runs = listed.into_iter().map(plain).collect::<Result<Vec<_>, _>>()?;
                    sort(&mut runs);
                    Ok::<_, Error>(runs)
                }));
                read.heard = Some(*heard);
            }
        }
        for (key, heard) in &wanted.pages {
            let read = self.runs.entry(key.clone()).or_default();
            if read.is_due(*heard) {
                let (client, target) = (store.client().clone(), Target::environment(&key.0));
                let run_id = key.1.clone();
                read.job = Some(
                    store
                        .work()
                        .start(async move { client.workflow_get(&target, &run_id).await.and_then(plain) }),
                );
                read.heard = Some(*heard);
            }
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

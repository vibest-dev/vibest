//! Bounded on-demand cache of files, project folders and pull requests for hover quick-looks and Attention-page
//! evidence previews.

use std::collections::{HashMap, VecDeque};

use vibest_api::types::ProjectFolder;
use vibest_api::{Error, Target};
use vibest_state::groups::ProjectGroup;
use vibest_state::panel_tabs::PanelFile;
use vibest_state::pulls::PullDetail;

use crate::preview::{Content, read_file};
use crate::store::Store;
use crate::work::Job;

const MAX_ENTRIES: usize = 32;

pub enum Load<T> {
    Loading(Job<T>),
    Ready(T),
}

impl<T> Load<T> {
    fn is_ready(&self) -> bool {
        matches!(self, Self::Loading(job) if job.is_ready())
    }

    fn poll(&mut self) -> bool {
        let Self::Loading(job) = self else { return false };
        let Some(value) = job.take() else { return false };
        *self = Self::Ready(value);
        true
    }

    pub fn value(&self) -> Option<&T> {
        match self {
            Self::Ready(value) => Some(value),
            Self::Loading(_) => None,
        }
    }
}

pub struct PullCacheEntry {
    pub detail: Load<Result<PullDetail, String>>,
    pub patch: Option<Load<Result<Option<String>, String>>>,
}

#[derive(Default)]
pub struct EvidenceCache {
    folders: HashMap<(String, String), Load<Result<ProjectFolder, String>>>,
    files: HashMap<(Option<String>, String), Load<Content>>,
    file_order: VecDeque<(Option<String>, String)>,
    pulls: HashMap<(String, u64), PullCacheEntry>,
    pull_order: VecDeque<(String, u64)>,
}

impl EvidenceCache {
    pub fn has_news(&self) -> bool {
        self.folders.values().any(Load::is_ready)
            || self.files.values().any(Load::is_ready)
            || self
                .pulls
                .values()
                .any(|entry| entry.detail.is_ready() || entry.patch.as_ref().is_some_and(Load::is_ready))
    }

    pub fn poll(&mut self) -> bool {
        let mut changed = false;
        for load in self.folders.values_mut() {
            changed |= load.poll();
        }
        for load in self.files.values_mut() {
            changed |= load.poll();
        }
        for entry in self.pulls.values_mut() {
            changed |= entry.detail.poll();
            if let Some(patch) = &mut entry.patch {
                changed |= patch.poll();
            }
        }
        changed
    }

    pub fn folder(&self, environment_id: &str, project_id: &str) -> Option<&Result<ProjectFolder, String>> {
        self.folders
            .get(&(environment_id.to_owned(), project_id.to_owned()))
            .and_then(Load::value)
    }

    pub fn ensure_folder(&mut self, store: &Store, environment_id: &str, project_id: &str) {
        let key = (environment_id.to_owned(), project_id.to_owned());
        if self.folders.contains_key(&key) {
            return;
        }
        let client = store.client().clone();
        let target = Target::project(environment_id, project_id);
        let job = store.work().start(async move {
            client
                .project_current(&target)
                .await
                .map_err(|error: Error| error.message())
        });
        self.folders.insert(key, Load::Loading(job));
    }

    pub fn file(&self, on: Option<&str>, path: &str) -> Option<&Content> {
        self.files
            .get(&(on.map(str::to_owned), path.to_owned()))
            .and_then(Load::value)
    }

    pub fn ensure_file(&mut self, store: &Store, on: Option<&str>, path: &str) {
        let key = (on.map(str::to_owned), path.to_owned());
        if self.files.contains_key(&key) {
            return;
        }
        while self.file_order.len() >= MAX_ENTRIES {
            if let Some(old) = self.file_order.pop_front() {
                self.files.remove(&old);
            }
        }
        let file = PanelFile {
            path: path.to_owned(),
            on: on.map(str::to_owned),
            ..PanelFile::default()
        };
        let job = store.work().start(read_file(store.exec(), &file));
        self.files.insert(key.clone(), Load::Loading(job));
        self.file_order.push_back(key);
    }

    pub fn pull(&self, repository: &str, number: u64) -> Option<&PullCacheEntry> {
        self.pulls.get(&(repository.to_ascii_lowercase(), number))
    }

    pub fn ensure_pull(&mut self, store: &Store, group: &ProjectGroup, repository: &str, number: u64) {
        let key = (repository.to_ascii_lowercase(), number);
        if self.pulls.contains_key(&key) {
            return;
        }
        let Some(github) = store.github_for(group) else {
            return;
        };
        while self.pull_order.len() >= MAX_ENTRIES {
            if let Some(old) = self.pull_order.pop_front() {
                self.pulls.remove(&old);
            }
        }
        let exec = store.exec().clone();
        let repo = repository.to_owned();
        let job = store
            .work()
            .start(async move { github.pull(&exec, &repo, number).await.map(|now| now.detail) });
        self.pulls.insert(
            key.clone(),
            PullCacheEntry {
                detail: Load::Loading(job),
                patch: None,
            },
        );
        self.pull_order.push_back(key);
    }

    pub fn ensure_diff(&mut self, store: &Store, group: &ProjectGroup, repository: &str, number: u64) {
        self.ensure_pull(store, group, repository, number);
        let key = (repository.to_ascii_lowercase(), number);
        let Some(entry) = self.pulls.get_mut(&key) else {
            return;
        };
        if entry.patch.is_some() {
            return;
        }
        let Some(github) = store.github_for(group) else {
            return;
        };
        let exec = store.exec().clone();
        let repo = repository.to_owned();
        let job = store
            .work()
            .start(async move { github.diff(&exec, &repo, number).await });
        entry.patch = Some(Load::Loading(job));
    }
}

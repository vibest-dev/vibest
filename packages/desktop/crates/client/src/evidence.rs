//! Bounded on-demand cache of project folders, files and pull requests for hover quick-looks and artifact path
//! resolution.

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

type PullKey = (String, String, String, u64);

#[derive(Default)]
pub struct EvidenceCache {
    folders: HashMap<(String, String), Load<Result<ProjectFolder, String>>>,
    files: HashMap<(Option<String>, String), Load<Content>>,
    file_order: VecDeque<(Option<String>, String)>,
    pulls: HashMap<PullKey, Load<Result<PullDetail, String>>>,
    pull_order: VecDeque<PullKey>,
}

impl EvidenceCache {
    pub fn has_news(&self) -> bool {
        self.folders.values().any(Load::is_ready)
            || self.files.values().any(Load::is_ready)
            || self.pulls.values().any(Load::is_ready)
    }

    pub fn poll(&mut self) -> bool {
        let mut changed = false;
        for load in self.folders.values_mut() {
            changed |= load.poll();
        }
        for load in self.files.values_mut() {
            changed |= load.poll();
        }
        for load in self.pulls.values_mut() {
            changed |= load.poll();
        }
        changed
    }

    pub fn folder(&self, environment_id: &str, project_id: &str) -> Option<&Result<ProjectFolder, String>> {
        self.folders
            .get(&(environment_id.to_owned(), project_id.to_owned()))
            .and_then(Load::value)
    }

    pub fn ensure_folder(&mut self, store: &Store, environment_id: &str, project_id: &str, retry_err: bool) {
        let key = (environment_id.to_owned(), project_id.to_owned());
        if let Some(existing) = self.folders.get(&key) {
            if !retry_err || !matches!(existing, Load::Ready(Err(_))) {
                return;
            }
            self.folders.remove(&key);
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

    pub fn ensure_file(&mut self, store: &Store, on: Option<&str>, path: &str, refresh: bool) {
        let key = (on.map(str::to_owned), path.to_owned());
        if let Some(existing) = self.files.get(&key) {
            if !refresh || matches!(existing, Load::Loading(_)) {
                return;
            }
            self.files.remove(&key);
            self.file_order.retain(|k| k != &key);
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

    pub fn pull(
        &self,
        environment_id: &str,
        project_id: &str,
        repository: &str,
        number: u64,
    ) -> Option<&Result<PullDetail, String>> {
        self.pulls
            .get(&(
                environment_id.to_owned(),
                project_id.to_owned(),
                repository.to_ascii_lowercase(),
                number,
            ))
            .and_then(Load::value)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn ensure_pull(
        &mut self,
        store: &Store,
        group: &ProjectGroup,
        environment_id: &str,
        project_id: &str,
        repository: &str,
        number: u64,
        refresh: bool,
    ) {
        let key = (
            environment_id.to_owned(),
            project_id.to_owned(),
            repository.to_ascii_lowercase(),
            number,
        );
        if let Some(existing) = self.pulls.get(&key) {
            if !refresh || matches!(existing, Load::Loading(_)) {
                return;
            }
            self.pulls.remove(&key);
            self.pull_order.retain(|k| k != &key);
        }
        while self.pull_order.len() >= MAX_ENTRIES {
            if let Some(old) = self.pull_order.pop_front() {
                self.pulls.remove(&old);
            }
        }
        let load = match store.github_for(group, environment_id, project_id) {
            Ok(Some(github)) => {
                let exec = store.exec().clone();
                let repo = repository.to_owned();
                let job = store
                    .work()
                    .start(async move { github.pull(&exec, &repo, number).await.map(|now| now.detail) });
                Load::Loading(job)
            }
            Ok(None) => Load::Ready(Err("No GitHub remote for this project.".into())),
            Err(why) => Load::Ready(Err(why)),
        };
        self.pulls.insert(key.clone(), load);
        self.pull_order.push_back(key);
    }
}

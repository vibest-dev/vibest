//! Public and crate-internal data types for [`super::PullsPage`].

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::time::{Duration, Instant};

use vibest_state::finish::{Act, Errand, PullNext};
use vibest_state::panel_tabs::FilePull;
use vibest_state::pulls::{Connection, Folds, Loaded, PullDetail, PullFilter, PullList, PullRow, PullState};
use vibest_state::worktrees::Worktree;

use super::REFRESH;
use crate::github::{GitHub, PullNow};
use crate::work::Job;

/// What was asked from GitHub, and why the last question had no answer.
pub struct Asked<T> {
    pub value: Option<T>,
    pub notice: String,
    /// When it was asked the last time.
    pub at: Option<Instant>,
    /// Incremented each time a new value is loaded.
    pub version: u64,
}

impl<T> Default for Asked<T> {
    fn default() -> Self {
        Asked {
            value: None,
            notice: String::new(),
            at: None,
            version: 0,
        }
    }
}

impl<T> Asked<T> {
    pub(crate) fn answered(&mut self, answer: Result<T, String>) {
        self.at = Some(Instant::now());
        match answer {
            Ok(value) => {
                self.version = crate::prose_files::next_revision();
                self.value = Some(value);
                self.notice.clear();
            }
            Err(notice) => self.notice = notice,
        }
    }

    /// How long until it is asked again.
    pub(crate) fn rest(&self) -> Duration {
        self.at
            .map_or(Duration::ZERO, |at| REFRESH.saturating_sub(at.elapsed()))
    }
}

/// The list of one project.
#[derive(Default)]
pub struct ProjectPulls {
    pub list: Asked<PullList>,
    /// The words of its search, and what the filter menu chose.
    pub filter: PullFilter,
    pub folds: Folds,
}

impl ProjectPulls {
    pub fn search(&mut self, words: &str) {
        self.filter.query = words.into();
        self.folds.search.clear();
    }

    pub fn fold(&mut self, group: PullState) {
        let folds = &mut self.folds;
        let changed = match self.filter.query.trim().is_empty() {
            true => &mut folds.expanded,
            false => &mut folds.search,
        };
        toggle(changed, group);
    }
}

/// Takes the value out, or puts it in.
pub fn toggle<T: Hash + Eq>(set: &mut HashSet<T>, value: T) {
    if !set.remove(&value) {
        set.insert(value);
    }
}

/// A part of a pull request's page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Section {
    #[default]
    Description,
    Changes,
    Commits,
    Checks,
    Reviews,
}

/// In the order of their tabs.
pub const SECTIONS: [Section; 5] = [
    Section::Description,
    Section::Changes,
    Section::Commits,
    Section::Checks,
    Section::Reviews,
];

/// The changes of a pull request.
#[derive(Default)]
pub enum Patch {
    #[default]
    Unread,
    Reading(Job<Result<Option<String>, String>>),
    Read(String),
    /// It cannot be previewed; the files are listed.
    Missing,
    /// Why GitHub did not give them; the files are listed.
    Failed(String),
}

/// The page of one pull request.
#[derive(Default)]
pub struct PullPage {
    pub detail: Asked<PullDetail>,
    /// True when the pull request's head branch lives in a fork repository.
    pub is_fork: bool,
    pub next: Option<PullNext>,
    /// What has an agent follow it until it is merged.
    pub follow: Option<Errand>,
    /// Those of its repository.
    pub(super) worktrees: Vec<Worktree>,
    /// Whether GitHub is doing what is next for this pull request.
    pub(super) acting: bool,
    /// Why GitHub did not do it.
    pub refused: Option<String>,
    pub section: Section,
    pub patch: Patch,
}

impl PullPage {
    /// Whether GitHub is doing what is next.
    pub fn is_acting(&self) -> bool {
        self.acting
    }
}

/// An open pull request.
#[derive(Clone, PartialEq)]
pub struct Pull {
    pub url: String,
    /// `owner/name`.
    pub repository: String,
    pub tab: FilePull,
}

#[derive(Default)]
pub struct PullUpdate {
    pub states: HashMap<String, PullState>,
    /// An action moved a pull request to another group in the project's list.
    pub regroup: bool,
    /// Refusals of actions whose pull request is no longer the one open on screen: (title, reason).
    pub refused: Vec<(String, String)>,
}

/// Why a pull request page is asked for now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullsWatch {
    /// The PRs page (or an open pull request / Issues) is on screen: keep refreshing on its timer.
    Live,
    /// Overview needs pull request states for this key: read once, no timer.
    Once(u64),
}

pub(super) struct Acting {
    pub act: Act,
    /// Notice title if GitHub refuses after the person moved to another pull request.
    pub failed: String,
    pub job: Job<Result<Result<PullNow, String>, String>>,
}

pub(super) struct Refused {
    pub act: Act,
    pub why: String,
}

#[derive(Clone, Default, PartialEq)]
pub(super) struct Shown {
    /// The project on screen for the PRs list, by its `Place.project`; None when it is not on GitHub.
    pub project: Option<(String, GitHub)>,
    /// Exact `(environment_id, project_id, GitHub)` for the opened pull request, which may live on another computer.
    pub pull_project: Option<(String, String, GitHub)>,
    /// Why the opened pull request's exact computer cannot be read right now.
    pub pull_unavailable: Option<String>,
    /// Whether this page owns the list (the PRs tab, not a kept pull request tab).
    pub wants_list: bool,
    /// Whether the open pull request is on screen and should ask GitHub.
    pub wants_pull: bool,
    /// None shows only the list.
    pub pull: Option<Pull>,
    pub environment_id: Option<String>,
}

impl Shown {
    /// Whether this asks GitHub about the same project and repositories for the list,
    /// ignoring `GitHub.owners` (which changes with live sessions) and any hidden open pull request.
    pub fn same_list_target(&self, other: &Self) -> bool {
        self.wants_list == other.wants_list
            && self.environment_id == other.environment_id
            && match (&self.project, &other.project) {
                (None, None) => true,
                (Some((a_id, a)), Some((b_id, b))) => {
                    a_id == b_id && a.on == b.on && a.root == b.root && a.repositories == b.repositories
                }
                _ => false,
            }
    }

    pub fn pull_target_key(&self) -> Option<(&str, &str, Option<&str>, &str)> {
        self.pull_project
            .as_ref()
            .map(|(env, proj, github)| (env.as_str(), proj.as_str(), github.on.as_deref(), github.root.as_str()))
    }
}

/// What GitHub has in one connection.
pub(super) type Listed = (Connection, Vec<PullRow>, Loaded);

pub(super) enum ListAsking {
    /// Until the list is asked again.
    Resting(Job<()>),
    /// Each connection on its own, so that the open ones do not wait for the others.
    Running {
        jobs: Vec<Job<Result<Listed, String>>>,
        /// Why one of them has no answer.
        notice: String,
    },
}

impl ListAsking {
    pub fn is_ready(&self) -> bool {
        match self {
            ListAsking::Resting(job) => job.is_ready(),
            ListAsking::Running { jobs, .. } => jobs.iter().any(Job::is_ready),
        }
    }
}

pub(super) enum PageAsking {
    /// Until the open pull request is asked again.
    Resting(Job<()>),
    Running(Job<Result<PullNow, String>>),
}

impl PageAsking {
    pub fn is_ready(&self) -> bool {
        match self {
            PageAsking::Resting(job) => job.is_ready(),
            PageAsking::Running(job) => job.is_ready(),
        }
    }
}

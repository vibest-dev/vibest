//! Public and crate-internal data types for [`super::PullsPage`].

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::time::{Duration, Instant};

use vibest_state::finish::{Errand, PullNext};
use vibest_state::panel_tabs::FilePull;
use vibest_state::pulls::{Folds, PullDetail, PullFilter, PullList, PullState};
use vibest_state::worktrees::Worktree;

use super::REFRESH;
use crate::work::Job;

/// What was asked from GitHub, and why the last question had no answer.
pub struct Asked<T> {
    pub value: Option<T>,
    pub notice: String,
    /// When it was asked the last time.
    pub at: Option<Instant>,
}

impl<T> Default for Asked<T> {
    fn default() -> Self {
        Asked {
            value: None,
            notice: String::new(),
            at: None,
        }
    }
}

impl<T> Asked<T> {
    pub(crate) fn answered(&mut self, answer: Result<T, String>) {
        self.at = Some(Instant::now());
        match answer {
            Ok(value) => {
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

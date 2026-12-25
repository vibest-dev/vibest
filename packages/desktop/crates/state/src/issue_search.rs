//! What a window looks for among the issues: the words, the statuses, the match it stands at, and the issue something
//! led to. Each project keeps its own words and statuses.

use std::collections::{HashMap, HashSet};

use vibest_api::types::{IssueInfo, IssueStatus};

use crate::issues::IssueFilter;
use crate::panel_state::PanelState;

#[derive(Debug, Default)]
pub struct IssueSearch {
    /// The project on screen, by environment and id.
    pub project: (String, String),
    pub query: String,
    /// Empty shows every status.
    pub statuses: HashSet<IssueStatus>,
    /// Which match is the current one.
    pub hit: usize,
    /// The issue that something led to, until the person looks for others.
    pub marked: Option<String>,
    /// The groups a click opened or folded during this search; those without one are the project's.
    flipped: HashSet<String>,
    /// The words and the statuses the other projects were left with.
    left: HashMap<(String, String), (String, HashSet<IssueStatus>)>,
}

impl IssueSearch {
    /// Goes to a project, with what was looked for there. Says whether it is another one than before.
    pub fn enter(&mut self, project: (String, String)) -> bool {
        if self.project == project {
            return false;
        }
        let mut left = std::mem::take(&mut self.left);
        let (query, statuses) = left.remove(&project).unwrap_or_default();
        let before = std::mem::take(self);
        left.insert(before.project, (before.query, before.statuses));
        *self = IssueSearch {
            project,
            query,
            statuses,
            left,
            ..IssueSearch::default()
        };
        true
    }

    pub fn filter(&self, panel: &PanelState) -> IssueFilter {
        let query = self.query.trim().to_string();
        IssueFilter {
            flipped: match query.is_empty() {
                true => panel.flipped.iter().cloned().collect(),
                false => self.flipped.clone(),
            },
            query,
            statuses: self.statuses.clone(),
            view: panel.issues_view,
        }
    }

    pub fn search(&mut self, query: &str) {
        self.query = query.into();
        self.flipped.clear();
        self.hit = 0;
        self.marked = None;
    }

    pub fn toggle_status(&mut self, status: IssueStatus) {
        if !self.statuses.remove(&status) {
            self.statuses.insert(status);
        }
        self.hit = 0;
        self.marked = None;
    }

    /// Goes to the next or the previous match, and round at the end.
    pub fn step(&mut self, back: bool, hits: usize) {
        if hits > 0 {
            self.hit = (self.hit + if back { hits - 1 } else { 1 }) % hits;
        }
    }

    /// Folds or opens a group: during a search for as long as that lasts, else for the project.
    pub fn toggle(&mut self, key: &str, panel: &mut PanelState) {
        if !self.query.trim().is_empty() {
            if !self.flipped.remove(key) {
                self.flipped.insert(key.into());
            }
        } else if let Some(at) = panel.flipped.iter().position(|each| each == key) {
            panel.flipped.remove(at);
        } else {
            panel.flipped.push(key.into());
        }
    }

    /// Shows an issue, also one that the words, the statuses or a fold leave out.
    pub fn lead_to(&mut self, issue: &IssueInfo, panel: &mut PanelState) {
        self.search("");
        self.statuses.clear();
        let (key, folded) = self.filter(panel).fold(issue.status, false);
        if folded {
            self.toggle(&key, panel);
        }
        self.marked = Some(issue.issue_id.to_string());
    }
}

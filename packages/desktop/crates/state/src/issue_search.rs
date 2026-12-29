//! What a window looks for among the issues, and how it shows them: the words, the statuses, the match it stands at, the
//! view and the columns in sight. Each project keeps its own words and statuses.

use std::collections::{HashMap, HashSet};

use vibest_api::types::IssueStatus;

use crate::issues::IssueFilter;
use crate::panel_state::{IssuesView, PanelState};

#[derive(Debug, Default)]
pub struct IssueSearch {
    /// The project on screen, by environment and id.
    pub project: (String, String),
    pub query: String,
    /// Empty shows every status.
    pub statuses: HashSet<IssueStatus>,
    /// Which issue of those that were found is the current one.
    pub hit: usize,
    /// How many whole columns there is room for; 0 before the page was drawn.
    pub columns: usize,
    /// The first of the open columns in sight.
    pub first: usize,
    /// What was chosen where two columns fit. The window forgets it.
    here: Option<IssuesView>,
    /// How many times more of a group was asked for.
    more: HashMap<IssueStatus, usize>,
    /// The groups a click opened or folded while the list is narrowed; else they are the project's.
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
            columns: before.columns,
            here: before.here,
            left,
            ..IssueSearch::default()
        };
        true
    }

    /// One column alone is a list. Two are one until the person chooses the board, and from three on it is what the project
    /// was left with.
    pub fn view(&self, columns: usize, panel: &PanelState) -> IssuesView {
        match columns {
            0 | 1 => IssuesView::List,
            2 => self.here.unwrap_or(IssuesView::List),
            _ => panel.issues_view,
        }
    }

    /// Turns from the list to the board or back.
    pub fn turn(&mut self, panel: &mut PanelState) {
        let other = match self.view(self.columns, panel) {
            IssuesView::Board => IssuesView::List,
            IssuesView::List => IssuesView::Board,
        };
        match self.columns {
            0..3 => self.here = Some(other),
            _ => panel.issues_view = other,
        }
    }

    pub fn filter(&self, columns: usize, panel: &PanelState) -> IssueFilter {
        let mut filter = IssueFilter {
            flipped: self.flipped.clone(),
            query: self.query.trim().to_string(),
            statuses: self.statuses.clone(),
            view: self.view(columns, panel),
            more: self.more.clone(),
        };
        if !filter.is_narrowed() {
            filter.flipped = panel.flipped.iter().cloned().collect();
        }
        filter
    }

    pub fn search(&mut self, query: &str) {
        self.query = query.into();
        self.flipped.clear();
        self.hit = 0;
        self.first = 0;
    }

    pub fn toggle_status(&mut self, status: IssueStatus) {
        if !self.statuses.remove(&status) {
            self.statuses.insert(status);
        }
        self.flipped.clear();
        self.hit = 0;
        self.first = 0;
    }

    /// The next or the previous of so many issues that were found, and round at the end.
    pub fn beside(&self, back: bool, hits: usize) -> usize {
        (self.hit + if back { hits.saturating_sub(1) } else { 1 }) % hits.max(1)
    }

    /// Shows twenty more of a group.
    pub fn show_more(&mut self, status: IssueStatus) {
        *self.more.entry(status).or_default() += 1;
    }

    /// Moves the board just far enough to have the open column at this place in sight.
    pub fn bring(&mut self, at: usize) {
        let earliest = (at + 1).saturating_sub(self.columns.max(1));
        self.first = self.first.clamp(earliest, at);
    }

    /// Folds or opens a group: of a narrowed list for as long as that lasts, else for the project.
    pub fn toggle(&mut self, columns: usize, status: IssueStatus, panel: &mut PanelState) {
        let filter = self.filter(columns, panel);
        let key = filter.key(status);
        if filter.is_narrowed() {
            if !self.flipped.remove(&key) {
                self.flipped.insert(key);
            }
        } else if let Some(at) = panel.flipped.iter().position(|each| *each == key) {
            panel.flipped.remove(at);
        } else {
            panel.flipped.push(key);
        }
    }
}

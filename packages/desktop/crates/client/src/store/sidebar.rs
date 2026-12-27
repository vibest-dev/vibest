//! A row keeps its place at home even while it is shown elsewhere.

use serde::{Deserialize, Serialize};
use vibest_state::identity::{ProjectKey, RowId};

use super::{SIDEBAR_WIDTH, Store};
use vibest_state::project_tabs::Inventory;

#[derive(Serialize, Deserialize)]
pub(super) struct Sidebar {
    pub open: bool,
    pub width: f32,
    pub projects: Vec<Home>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Home {
    pub project: ProjectKey,
    pub open: bool,
    pub rows: Vec<RowId>,
}

impl Default for Sidebar {
    fn default() -> Self {
        Self {
            open: true,
            width: SIDEBAR_WIDTH,
            projects: vec![],
        }
    }
}

impl Sidebar {
    pub fn home(&self, project: &ProjectKey) -> Option<&Home> {
        self.projects.iter().find(|home| &home.project == project)
    }

    pub fn ensure(&mut self, project: &ProjectKey) -> &mut Home {
        if let Some(index) = self.projects.iter().position(|home| &home.project == project) {
            return &mut self.projects[index];
        }
        let index = self.projects.len();
        let open = index == 0;
        self.projects.push(Home {
            project: project.clone(),
            open,
            rows: vec![],
        });
        &mut self.projects[index]
    }

    pub fn hand_over(&mut self, from: &RowId, to: &RowId) {
        for home in &mut self.projects {
            if home.rows.contains(from) {
                home.rows.retain(|row| row != to);
                for row in home.rows.iter_mut().filter(|row| *row == from) {
                    row.clone_from(to);
                }
            }
        }
    }

    pub fn follow_rows(&mut self, inventory: &Inventory) {
        for home in &mut self.projects {
            let Some(list) = inventory.by_project.get(&home.project) else {
                home.rows.clear();
                continue;
            };
            let entries = list
                .rows
                .iter()
                .chain(&list.away)
                .filter(|entry| entry.top_level || entry.row.address().is_some());
            let mut remaining: std::collections::HashSet<_> = entries.clone().map(|entry| &entry.row).collect();
            home.rows.retain(|row| remaining.remove(row));
            home.rows.extend(
                entries
                    .filter(|entry| remaining.contains(&entry.row))
                    .map(|entry| entry.key()),
            );
            home.rows.sort_by_key(|entry| entry.address().is_some());
        }
    }

    pub fn follow(&mut self, from: &ProjectKey, to: &ProjectKey) {
        if let Some(at) = self.projects.iter().position(|home| &home.project == from) {
            if self.home(to).is_some() {
                let old = self.projects.remove(at);
                self.ensure(to).rows.extend(old.rows);
            } else {
                self.projects[at].project = to.clone();
            }
        }
    }
}

impl Store {
    pub fn expanded(&self, project: &ProjectKey) -> bool {
        self.sidebar.home(project).is_some_and(|home| home.open)
    }

    pub fn set_expanded(&mut self, project: &ProjectKey, open: bool) {
        self.sidebar.ensure(project).open = open;
    }
}

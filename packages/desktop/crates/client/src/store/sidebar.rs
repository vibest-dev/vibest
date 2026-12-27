//! A row keeps its place at home even while it is shown elsewhere.

use serde::{Deserialize, Serialize};
use vibest_state::identity::{ProjectKey, RowId};

use super::{SIDEBAR_WIDTH, Store};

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

//! A row keeps its place at home even while it is shown elsewhere.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::{AgentStatus, loudest};
use vibest_state::splits::{Item, Split};

/// A project's slot in sidebar order. Mixed views precede it even when the heading itself disappears.
#[derive(Debug, PartialEq)]
pub struct Section {
    pub project: ProjectKey,
    pub mixed: Vec<Item>,
    pub local: Vec<Item>,
    pub single: bool,
    pub visible: bool,
}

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
        });
        &mut self.projects[index]
    }

    pub fn follow(&mut self, from: &ProjectKey, to: &ProjectKey) {
        if let Some(at) = self.projects.iter().position(|home| &home.project == from) {
            if self.home(to).is_some() {
                self.projects.remove(at);
            } else {
                self.projects[at].project = to.clone();
            }
        }
    }
}

impl Store {
    pub fn item_entry<'a>(&'a self, item: &Item) -> Option<(&'a ProjectKey, &'a vibest_state::project_tabs::TabEntry)> {
        self.inventory.find(match item {
            Item::Row(row) => row,
            Item::Split { .. } => &self.item_split(item)?.anchor,
        })
    }

    pub fn sidebar_item(&self) -> Option<Item> {
        self.shown_key()?;
        Some(self.item_of(self.focused_row()?))
    }

    pub fn item_split(&self, item: &Item) -> Option<&Split> {
        let Item::Split { split_id } = item else { return None };
        self.splits.get(*split_id)
    }

    pub fn item_rows<'a>(&'a self, item: &'a Item) -> Vec<&'a RowId> {
        match item {
            Item::Row(row) => vec![row],
            Item::Split { .. } => self
                .item_split(item)
                .into_iter()
                .flat_map(|split| split.layout.panes().into_iter().map(|(row, _)| row))
                .collect(),
        }
    }

    pub fn item_projects(&self, item: &Item) -> Vec<&vibest_state::groups::ProjectGroup> {
        let owners: HashSet<_> = self
            .item_rows(item)
            .into_iter()
            .filter_map(|row| self.inventory.find(row).map(|(owner, _)| owner))
            .collect();
        self.groups.iter().filter(|group| owners.contains(&group.key)).collect()
    }

    /// The loudest of what an item stands for. A helper that waits calls from the row of its starter, unless it has a
    /// pane of its own to call from.
    pub fn item_status(&self, item: &Item) -> AgentStatus {
        loudest(self.item_rows(item).into_iter().filter_map(|row| {
            let mut waiting = self.doing.waiting_under(row).iter();
            match waiting.any(|helper| self.split_of(helper).is_none()) {
                true => Some(AgentStatus::Blocked),
                false => self.status_of(row),
            }
        }))
    }

    /// The full order, independent of disclosure and scrolling. An item stands only at its anchor.
    pub fn sidebar_rows(&self) -> Vec<Section> {
        let mixed: HashSet<_> = self
            .splits
            .iter()
            .filter(|split| self.item_projects(&split.item()).len() > 1)
            .map(|split| split.id)
            .collect();
        self.groups
            .iter()
            .map(|group| {
                let mut section = Section {
                    project: group.key.clone(),
                    mixed: vec![],
                    local: vec![],
                    single: false,
                    visible: true,
                };
                let rows = self.group_rows(&group.key);
                section.single = rows.len() == 1 && self.split_of(&rows[0].row).is_none();
                section.visible = rows.is_empty();
                for tab in rows {
                    match self.split_of(&tab.row) {
                        Some(split) if mixed.contains(&split.id) => {
                            if split.anchor == tab.row {
                                section.mixed.push(split.item());
                            }
                        }
                        Some(split) if split.anchor != tab.row => {}
                        _ => {
                            section.visible = true;
                            section.local.push(self.item_of(&tab.row));
                        }
                    }
                }
                section
            })
            .collect()
    }

    pub(super) fn navigation_rows(&self) -> Vec<RowId> {
        let mut rows = vec![];
        for section in self.sidebar_rows() {
            for item in section.mixed.into_iter().chain(section.local) {
                match item {
                    Item::Row(row) => rows.push(row),
                    Item::Split { .. } => rows.extend(self.item_rows(&item).into_iter().cloned()),
                }
            }
        }
        rows
    }

    pub fn expanded(&self, project: &ProjectKey) -> bool {
        self.sidebar.home(project).is_some_and(|home| home.open)
    }

    pub fn set_expanded(&mut self, project: &ProjectKey, open: bool) {
        self.sidebar.ensure(project).open = open;
    }
}

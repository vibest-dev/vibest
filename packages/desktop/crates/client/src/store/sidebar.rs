//! A row keeps its place at home even while it is shown elsewhere.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use vibest_state::identity::{ProjectKey, RowId};

use super::{SIDEBAR_WIDTH, Store};
use vibest_state::project_tabs::Inventory;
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

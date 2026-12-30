//! A row keeps its place at home even while it is shown elsewhere.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::{AgentStatus, loudest};
use vibest_state::pins::Pins;
use vibest_state::splits::{Item, Split};

/// A line that stands for an item of its own. A project with one entry is that entry's line.
#[derive(Clone, Debug, PartialEq)]
pub enum Row {
    Project(ProjectKey, Item),
    Mixed(Item),
    Item(Item),
}

impl Row {
    pub fn item(&self) -> &Item {
        match self {
            Self::Project(_, item) | Self::Mixed(item) | Self::Item(item) => item,
        }
    }

    pub fn key(&self) -> String {
        match self {
            Self::Project(project, _) => project_key(project),
            Self::Mixed(item) | Self::Item(item) => item_key(item),
        }
    }
}

pub fn project_key(project: &ProjectKey) -> String {
    format!("project-{project}")
}

pub fn item_key(item: &Item) -> String {
    match item {
        Item::Row(row) => format!("session-row-{row}"),
        Item::Split { split_id } => format!("split-row-{split_id}"),
    }
}

/// A project's slot in sidebar order. Mixed views precede it even when the heading itself disappears.
#[derive(Debug, PartialEq)]
pub struct Section {
    pub project: ProjectKey,
    pub mixed: Vec<Row>,
    pub local: Vec<Row>,
    pub visible: bool,
}

/// Every row once: under Pinned or in its project.
pub struct SidebarRows {
    pub pinned: Vec<Row>,
    pub projects: Vec<Section>,
}

impl SidebarRows {
    pub fn all(&self) -> impl Iterator<Item = &Row> {
        let loose = self.projects.iter();
        let loose = loose.flat_map(|section| section.mixed.iter().chain(&section.local));
        self.pinned.iter().chain(loose)
    }
}

use super::{SIDEBAR_WIDTH, Store};

#[derive(Serialize, Deserialize)]
pub(super) struct Sidebar {
    pub open: bool,
    pub width: f32,
    pub projects: Vec<Home>,
    #[serde(default)]
    pub pinned: Pins,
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
            pinned: Pins::default(),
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
        self.projects.push(Home {
            project: project.clone(),
            open: true,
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
        self.inventory.find(self.anchor(item)?)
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

    /// Whether `pane` already owns its own row or split pane in the sidebar.
    fn owns_sidebar_row(&self, pane: &RowId) -> bool {
        self.split_of(pane).is_some() || self.inventory.find(pane).is_some_and(|(_, tab)| tab.in_sidebar())
    }

    /// The loudest of what an item stands for. A helper that waits calls from the row of its starter, and a helper that
    /// works shows Working while its starter rests (Needs you, Error, and the starter's own unread Done stay ahead),
    /// unless the helper owns a row or pane of its own in the sidebar.
    pub fn item_status(&self, item: &Item) -> AgentStatus {
        loudest(self.item_rows(item).into_iter().filter_map(|row| {
            let mut waiting = self.doing.waiting_under(row).iter();
            if waiting.any(|helper| !self.owns_sidebar_row(helper)) {
                return Some(AgentStatus::Blocked);
            }
            let own = self.status_of(row);
            if matches!(own, None | Some(AgentStatus::Idle | AgentStatus::Unknown))
                && self
                    .doing
                    .working_under(row)
                    .iter()
                    .any(|helper| !self.owns_sidebar_row(helper))
            {
                return Some(AgentStatus::Working);
            }
            own
        }))
    }

    /// The sole local item of a project when every sidebar row of it stands in that one entry.
    pub fn sole_item(&self, project: &ProjectKey) -> Option<Item> {
        self.sole_in(&self.group_rows(project))
    }

    fn sole_in(&self, rows: &[&vibest_state::project_tabs::TabEntry]) -> Option<Item> {
        let first = rows.first()?;
        let item = self.item_of(&first.row);
        if matches!(item, Item::Row(_)) {
            return (rows.len() == 1).then_some(item);
        }
        let all_in_one = rows.iter().all(|tab| self.item_of(&tab.row) == item);
        (all_in_one && self.item_projects(&item).len() == 1).then_some(item)
    }

    /// The full order, independent of disclosure and scrolling. An item stands only at its anchor.
    pub fn sidebar_rows(&self) -> SidebarRows {
        let mut pinned = vec![];
        let sections = self.groups.iter().map(|group| {
            let rows = self.group_rows(&group.key);
            let sole = self.sole_in(&rows);
            let mut section = Section {
                project: group.key.clone(),
                mixed: vec![],
                local: vec![],
                visible: rows.is_empty(),
            };
            for tab in &rows {
                if self.split_of(&tab.row).is_some_and(|split| split.anchor != tab.row) {
                    continue;
                }
                let row = match self.item_of(&tab.row) {
                    item if sole.as_ref() == Some(&item) => Row::Project(group.key.clone(), item),
                    item @ Item::Split { .. } if self.item_projects(&item).len() > 1 => Row::Mixed(item),
                    item => Row::Item(item),
                };
                let pin = self.sidebar.pinned.iter().position(|pin| *pin == tab.row);
                section.visible |= match row {
                    Row::Project(..) => pin.is_none(),
                    Row::Mixed(_) => false,
                    Row::Item(_) => true,
                };
                match pin {
                    Some(at) => pinned.push((at, row)),
                    None if matches!(row, Row::Mixed(_)) => section.mixed.push(row),
                    None => section.local.push(row),
                }
            }
            section
        });
        let projects = sections.collect();
        pinned.sort_by_key(|(at, _)| *at);
        SidebarRows {
            pinned: pinned.into_iter().map(|(_, row)| row).collect(),
            projects,
        }
    }

    /// The key of the line where an item is to be seen: its own, or the one of its project while that hides it.
    pub fn sidebar_line(&self, item: &Item) -> Option<String> {
        let item = match item {
            Item::Row(row) => self.item_of(row),
            Item::Split { .. } => item.clone(),
        };
        let project = self.item_entry(&item)?.0;
        let is_alone = self.sole_item(project).as_ref() == Some(&item);
        let is_shown = self.is_pinned(&item)
            || self.expanded(project)
            || self.sidebar_item().as_ref() == Some(&item)
            || self.item_projects(&item).len() > 1;
        Some(match is_shown && !is_alone {
            true => item_key(&item),
            false => project_key(project),
        })
    }

    pub(super) fn navigation_rows(&self) -> Vec<RowId> {
        let rows = self.sidebar_rows();
        let panes = rows.all().flat_map(|row| self.item_rows(row.item()));
        panes.cloned().collect()
    }

    pub fn expanded(&self, project: &ProjectKey) -> bool {
        self.sidebar.home(project).is_some_and(|home| home.open)
    }

    pub fn set_expanded(&mut self, project: &ProjectKey, open: bool) {
        self.sidebar.ensure(project).open = open;
    }

    /// A fold goes with its list: when a second row comes, both are in sight.
    pub(super) fn forget_folds(&mut self) {
        let mut projects = std::mem::take(&mut self.sidebar.projects);
        for home in &mut projects {
            if !home.open {
                let rows = self.group_rows(&home.project);
                home.open = rows.is_empty() || self.sole_in(&rows).is_some();
            }
        }
        self.sidebar.projects = projects;
    }
}

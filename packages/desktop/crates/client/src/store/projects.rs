//! The current item, its tree and the project of the focused leaf. Other items keep their trees untouched.

use std::collections::HashSet;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::project_tabs::Change;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_state::splits::{Item, Split};

use super::{Page, PanelMode, Store};

impl Store {
    pub(super) fn sort_groups(&mut self) {
        self.groups.sort_by_cached_key(|group| {
            self.sidebar
                .projects
                .iter()
                .position(|home| home.project == group.key)
                .unwrap_or(usize::MAX)
        });
    }

    pub fn place_group(&mut self, project: &ProjectKey, target: &ProjectKey, after: bool) {
        let mut order: Vec<_> = self
            .groups
            .iter()
            .filter(|g| &g.key != project)
            .map(|g| g.key.clone())
            .collect();
        if let Some(at) = order.iter().position(|key| key == target) {
            if self.page == Page::Home
                && let Some(shown) = self.group()
            {
                self.page = Page::Project(shown.key.clone());
            }
            order.insert(at + usize::from(after), project.to_owned());
            self.sidebar
                .projects
                .sort_by_cached_key(|home| order.iter().position(|key| key == &home.project).unwrap_or(usize::MAX));
            self.sort_groups();
        }
    }

    pub fn focused_row(&self) -> Option<&RowId> {
        match &self.page {
            Page::Item(item) => self.splits.focused(item),
            Page::Home | Page::Project(_) => Some(&self.inventory.last_active(&self.group()?.key)?.row),
            _ => None,
        }
    }

    pub fn split_of(&self, row: &RowId) -> Option<&Split> {
        self.splits.containing(row)
    }

    pub fn item_of(&self, row: &RowId) -> Item {
        self.splits.item(row)
    }

    pub fn active_split(&self) -> Option<&Split> {
        let Page::Item(Item::Split { split_id }) = &self.page else {
            return None;
        };
        self.splits.get(*split_id)
    }

    pub fn shown_layout(&self) -> Option<SplitLayout<RowId>> {
        if self.panel_mode == PanelMode::Panel {
            return None;
        }
        if !self.panel_mode.is_full()
            && let Some(split) = self.active_split()
        {
            return Some(split.layout.clone());
        }
        Some(SplitLayout::new(self.focused_row()?))
    }

    pub(super) fn together(&self) -> Vec<ProjectKey> {
        let Some(split) = self.active_split() else {
            return self.group().map(|g| g.key.clone()).into_iter().collect();
        };
        let mut projects = vec![];
        for row in split.layout.recent() {
            if let Some((project, _)) = self.inventory.find(row)
                && !projects.contains(project)
            {
                projects.push(project.clone());
            }
        }
        projects
    }

    pub fn shown_terminals(&self) -> Vec<RowId> {
        let Some(layout) = self.shown_layout() else {
            return vec![];
        };
        layout
            .shown()
            .into_iter()
            .filter_map(|(row, _)| {
                let (project, entry) = self.displayed(row)?;
                self.start_at(project, Some(row)).is_none().then(|| entry.key())
            })
            .collect()
    }

    /// A project header can offer a free row, not the other projects it may already stand beside.
    pub fn free_row(&self, project: &ProjectKey) -> Option<RowId> {
        let list = self.inventory.by_project.get(project)?;
        let shown = self.focused_row();
        list.recent
            .iter()
            .chain(list.rows.iter().map(|entry| &entry.row))
            .find(|row| {
                Some(*row) != shown
                    && self.split_of(row).is_none()
                    && list
                        .entry(row)
                        .is_some_and(|entry| entry.top_level || entry.row.address().is_some())
            })
            .cloned()
    }

    pub fn put_project(&mut self, project: &ProjectKey, target: &RowId, side: Option<Side>) {
        if let Some(row) = self.free_row(project) {
            self.put(Item::Row(row), target, side);
        }
    }

    pub fn show_item(&mut self, item: Item) {
        self.show_conversation();
        self.show(Page::Item(item));
    }

    pub fn focus_row(&mut self, row: &RowId) {
        if let Some(split) = self.splits.at(row) {
            split.layout.focus(row);
        }
        self.show_item(self.splits.item(row));
    }

    pub fn arrange_panes(&mut self, change: impl FnOnce(&mut SplitLayout<RowId>)) {
        let Some(before) = self.focused_row().cloned() else {
            return;
        };
        let Some(split) = self.splits.at(&before) else { return };
        change(&mut split.layout);
        if split.layout.focused() != &before {
            self.remember_focus();
            self.derive_project();
        }
    }

    pub(super) fn remember_focus(&mut self) {
        if let Some(row) = self.focused_row().cloned()
            && let Some((key, _)) = self.inventory.find(&row)
        {
            let project = key.clone();
            if let Some(list) = self.inventory.by_project.get_mut(&project) {
                list.select(row);
            }
        }
    }

    /// Only distinct projects crossing the same horizontal line need additional room.
    pub(super) fn columns(&self, split: &Split) -> usize {
        let panes = split.layout.panes();
        panes
            .iter()
            .map(|(_, at)| {
                panes
                    .iter()
                    .filter(|(_, area)| (area.y..area.y + area.height).contains(&at.y))
                    .filter_map(|(id, _)| self.inventory.find(id).map(|(project, _)| project))
                    .collect::<HashSet<_>>()
                    .len()
            })
            .max()
            .unwrap_or(1)
    }

    pub fn put(&mut self, source: Item, target: &RowId, side: Option<Side>) {
        if self.inventory.find(target).is_none() {
            return;
        }
        let before = self.split_of(target).map_or(1, |split| self.columns(split));
        let Some(item) = self.splits.put(source, target, side, self.main_share) else {
            return;
        };
        let Some(row) = self.splits.focused(&item).cloned() else {
            return;
        };
        if let Some(split) = self.split_of(&row)
            && self.columns(split) > before
            && let Some(split) = self.splits.at(&row)
        {
            split.makes_room = true;
        }
        if self.panel_mode.is_full() {
            self.panel_mode = PanelMode::Split;
        }
        self.show_item(item);
    }

    pub fn detach(&mut self, row: &RowId) {
        let shown = self.active_split().is_some_and(|split| split.holds(row));
        if let Some(next) = self.splits.detach(row)
            && shown
        {
            self.focus_row(&next);
        }
    }

    pub fn separate(&mut self, id: u64) {
        let active = self.active_split().is_some_and(|split| split.id == id);
        if let Some(next) = self.splits.separate(id)
            && active
        {
            self.focus_row(&next);
        }
    }

    pub(super) fn track(&mut self, changes: Vec<Change>) {
        for change in changes {
            let (row, next) = match change {
                Change::HandOver(from, to) => {
                    self.splits.hand_over(&from, &to);
                    self.sidebar.hand_over(&from, &to);
                    (from, Some(to))
                }
                Change::Gone(row) => {
                    let next = self.splits.detach(&row);
                    (row, next)
                }
            };
            for page in std::iter::once(&mut self.page).chain(self.last_work.iter_mut()) {
                let Page::Item(item) = page else { continue };
                if *item == Item::Row(row.clone()) || self.splits.focused(item).is_none() {
                    *page = next
                        .as_ref()
                        .map_or(Page::Home, |row| Page::Item(self.splits.item(row)));
                }
            }
            self.presenting.retain(|(root, helper)| root != &row && helper != &row);
        }
    }
}

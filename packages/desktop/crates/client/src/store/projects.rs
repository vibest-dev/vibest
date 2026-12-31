//! The current item, its tree and the project of the focused leaf. Other items keep their trees untouched.

use std::collections::{BTreeMap, HashSet};
use vibest_state::groups::folder_key;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::project_tabs::Change;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_state::splits::{Item, Split};

use super::{Event, Page, PanelMode, Store};

pub(super) enum Leave {
    Away,
    Remove,
}

impl Store {
    /// What was kept for a project goes on under its new key, once its repository has a remote.
    pub(super) fn follow_remotes(&mut self) {
        fn carry<T>(kept: &mut BTreeMap<ProjectKey, T>, from: &ProjectKey, to: &ProjectKey) -> bool {
            match kept.remove(from) {
                Some(value) => {
                    kept.entry(to.clone()).or_insert(value);
                    true
                }
                None => false,
            }
        }
        for group in &self.groups {
            for member in &group.members {
                let (from, to) = (folder_key(&member.project), &group.key);
                if from == *to {
                    continue;
                }
                let mut carried = carry(&mut self.inventory.by_project, &from, to);
                self.numbers.follow(&from, to);
                self.sidebar.follow(&from, to);
                carried |= carry(&mut self.colors, &from, to);
                carried |= carry(&mut self.panels, &from, to);
                carried |= carry(&mut self.last_agent, &from, to);
                if self.last_work.as_ref() == Some(&Page::Project(from.clone())) {
                    self.last_work = Some(Page::Project(to.clone()));
                    carried = true;
                }
                if self.page == Page::Project(from.clone()) {
                    self.page = Page::Project(to.clone());
                    carried = true;
                }
                if self.starts.iter().any(|start| start.request.key == from) {
                    carried = true;
                }
                self.drafts.follow(&from, to, carried);
            }
        }
    }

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

    pub(super) fn home_row(&self, project: &ProjectKey) -> Option<&RowId> {
        self.preferred_row(project, |_| true)
    }

    fn preferred_row(&self, project: &ProjectKey, accept: impl Fn(&RowId) -> bool) -> Option<&RowId> {
        let list = self.inventory.by_project.get(project)?;
        let usable = |tab: &&vibest_state::project_tabs::TabEntry| tab.in_sidebar() && accept(&tab.row);
        list.recent
            .iter()
            .filter_map(|row| list.entry(row))
            .find(usable)
            .or_else(|| list.rows.iter().find(usable))
            .map(|entry| &entry.row)
    }

    pub fn focused_row(&self) -> Option<&RowId> {
        match &self.page {
            Page::Item(item) => self.splits.focused(item),
            Page::Home | Page::Project(_) => self.home_row(&self.group()?.key),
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
        let shown = self.focused_row();
        self.preferred_row(project, |row| Some(row) != shown && self.split_of(row).is_none())
            .cloned()
    }

    pub fn show_item(&mut self, item: Item) {
        self.show_conversation();
        self.show(Page::Item(item));
    }

    pub fn open_project_on(&mut self, project: &ProjectKey, environment_id: &str) {
        let row = self
            .preferred_row(project, |row| row.environment_id() == environment_id)
            .cloned();
        if let Some(row) = row {
            self.close_page_in_use(project, Some(&row));
            self.focus_row(&row);
        } else {
            self.open_start(project, Some(environment_id));
        }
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
            if self.has_ended(&row) {
                self.views.show(&row, true);
            }
            if let Some(list) = self.inventory.by_project.get_mut(&project) {
                list.select(row);
            }
        }
    }

    /// Only distinct projects crossing the same horizontal line need additional room.
    fn columns(&self, split: &Split) -> usize {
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

    pub(super) fn proposed(&self, source: &Item, target: &RowId, side: Option<Side>) -> Option<Split> {
        self.inventory.find(target)?;
        let mut next = self.splits.propose(source, target, side, self.main_share)?;
        let before = self.split_of(target).map_or(1, |split| self.columns(split));
        next.makes_room |= self.columns(&next) > before;
        Some(next)
    }

    pub(super) fn least(&self, split: &Split) -> f32 {
        if split.makes_room {
            406. * self.columns(split) as f32
        } else {
            0.
        }
    }

    pub fn put(&mut self, source: Item, target: &RowId, side: Option<Side>) {
        if let Some(next) = self.proposed(&source, target, side) {
            self.settle(source, next);
        }
    }

    /// Shows this in the arrangement that `proposed` made for it.
    pub(super) fn settle(&mut self, source: Item, next: Split) {
        let item = self.splits.put(source, next);
        if self.panel_mode.is_full() {
            self.panel_mode = PanelMode::Split;
        }
        self.show_item(item);
    }

    // The same work can be on screen or waiting behind Attention, Settings or Automation.
    fn replace_work(&mut self, old: Item, next: Page) {
        if self.page == Page::Item(old.clone()) {
            self.page = next;
            self.remember_focus();
        } else if self.last_work.as_ref() == Some(&Page::Item(old)) {
            self.last_work = Some(next);
        }
    }

    fn show_survivor(&mut self, old: Item, next: &RowId) {
        let item = self.item_of(next);
        if self.page == Page::Item(old.clone()) {
            self.show_item(item);
        } else {
            self.replace_work(old, Page::Item(item));
        }
    }

    /// Change membership before choosing a survivor, so a batch cannot select another departing row.
    pub(super) fn leave(&mut self, rows: impl IntoIterator<Item = (ProjectKey, RowId)>, how: Leave) {
        let mut changes = vec![];
        for (project, row) in rows {
            match how {
                Leave::Away => self.inventory.put_away(&project, &row),
                Leave::Remove => {
                    self.inventory.remove(&project, &row);
                }
            }
            changes.push(Change::Gone(project, row));
        }
        self.track(changes);
    }

    pub fn put_away(&mut self, project: &ProjectKey, row: &RowId) {
        self.leave([(project.clone(), row.clone())], Leave::Away);
        self.refresh_project();
    }

    /// Only an acknowledged archive retires a project, never a missing machine.
    pub fn project_archived(&mut self, project: &ProjectKey) {
        let rows: Vec<_> = self
            .entries(project)
            .iter()
            .map(|entry| (project.clone(), entry.key()))
            .collect();
        let row_ids: Vec<RowId> = rows.iter().map(|(_, row)| row.clone()).collect();
        let (dirs, project_ids) = self.group_of(project).map_or((vec![], vec![]), |group| {
            let mut dirs: Vec<String> = group
                .members
                .iter()
                .map(|member| member.project.project.directory.clone())
                .collect();
            dirs.extend(group.sessions.iter().map(|session| session.session.directory.clone()));
            let ids: Vec<String> = group
                .members
                .iter()
                .map(|member| member.project.id().to_owned())
                .collect();
            (dirs, ids)
        });
        self.leave(rows, Leave::Remove);
        self.drop_project_drafts(project, &row_ids);
        self.drop_project_reviews(&row_ids, &dirs, &project_ids);
        let retired = Page::Project(project.clone());
        if self.last_work.as_ref() == Some(&retired) {
            self.last_work = Some(Page::Home);
        }
        if self.page == retired {
            self.open(Page::Home);
        } else {
            self.refresh_project();
        }
    }

    pub fn detach(&mut self, row: &RowId) {
        let old = self.item_of(row);
        if let Some(next) = self.splits.detach(row) {
            self.show_survivor(old, &next);
        }
    }

    pub fn separate(&mut self, id: u64) {
        if let Some(next) = self.splits.separate(id) {
            self.show_survivor(Item::Split { split_id: id }, &next);
        }
    }

    pub(super) fn track(&mut self, changes: Vec<Change>) {
        for change in changes {
            let (row, old, next) = match change {
                Change::HandOver(from, to) => {
                    let old = self.item_of(&from);
                    self.splits.hand_over(&from, &to);
                    self.sidebar.pinned.hand_over(&from, &to);
                    (from, old, Page::Item(self.item_of(&to)))
                }
                Change::Gone(project, row) => {
                    if self.focused_row() == Some(&row) {
                        self.events.push(Event::TerminalChosen);
                    }
                    let old = self.item_of(&row);
                    let next = self
                        .splits
                        .detach(&row)
                        .or_else(|| self.home_row(&project).cloned())
                        .map_or(Page::Project(project), |row| Page::Item(self.item_of(&row)));
                    (row, old, next)
                }
            };
            self.replace_work(old, next);
            self.presenting.retain(|(root, helper)| root != &row && helper != &row);
        }
        self.drop_departed_pins();
    }
}

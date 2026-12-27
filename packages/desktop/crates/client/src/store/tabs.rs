//! Opening a session or a terminal. A helper normally takes its starter's place until the person goes back.

use vibest_state::groups::ProjectGroup;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::Session;
use vibest_state::project_tabs::{Change, TabEntry};
use vibest_state::split_layout::Side;
use vibest_state::terminal_tabs::CoreTerminals;

use super::{Beside, Event, PanelMode, Store, pane_of, session_of};

impl Store {
    pub fn tabs(&self, project: &ProjectKey) -> &[TabEntry] {
        self.inventory
            .by_project
            .get(project)
            .map_or(&[], |list| list.rows.as_slice())
    }

    pub fn all_tabs(&self, project: &ProjectKey) -> impl Iterator<Item = &TabEntry> {
        self.tabs(project).iter()
    }

    pub fn group_rows(&self, project: &ProjectKey) -> Vec<&TabEntry> {
        let Some(home) = self.sidebar.home(project) else {
            return vec![];
        };
        let tabs = self.tabs(project);
        home.rows
            .iter()
            .filter_map(|row| tabs.iter().find(|entry| &entry.row == row))
            .collect()
    }

    /// A helper is represented by the row of the conversation that started it.
    pub fn group_row_key(&self, pane: RowId) -> RowId {
        self.session_at(&pane)
            .and_then(|session| self.snapshot().state.root_of(session))
            .map_or(pane, pane_of)
    }

    pub fn place_group_row(&mut self, project: &ProjectKey, key: &RowId, target: &RowId, after: bool) {
        let order = &mut self.sidebar.ensure(project).rows;
        let Some(from) = order.iter().position(|entry| entry == key) else {
            return;
        };
        let Some(at) = order.iter().position(|entry| entry == target) else {
            return;
        };
        if from != at && key.address().is_some() == target.address().is_some() {
            let row = order.remove(from);
            order.insert(at - usize::from(from < at) + usize::from(after), row);
        }
    }

    pub fn away(&self, project: &ProjectKey) -> &[TabEntry] {
        self.inventory
            .by_project
            .get(project)
            .map_or(&[], |list| list.away.as_slice())
    }

    pub fn displayed(&self, row: &RowId) -> Option<(&ProjectKey, &TabEntry)> {
        let visible = self
            .presenting
            .iter()
            .find(|(root, _)| root == row)
            .map(|(_, helper)| helper);
        visible
            .and_then(|helper| self.inventory.find(helper))
            .or_else(|| self.inventory.find(row))
    }

    pub fn leaf(&self, pane: &RowId) -> RowId {
        self.presenting
            .iter()
            .find(|(_, helper)| helper == pane)
            .map_or(pane, |(root, _)| root)
            .clone()
    }

    pub fn tab(&self) -> Option<&TabEntry> {
        if self.start().is_some() {
            return None;
        }
        Some(self.displayed(self.focused_row()?)?.1)
    }

    pub fn tab_in(&self, project: &ProjectKey) -> Option<&TabEntry> {
        let row = self.row_in(project)?;
        if self.start_at(project, Some(row)).is_some() {
            return None;
        }
        Some(self.displayed(row)?.1)
    }

    pub(super) fn row_in(&self, project: &ProjectKey) -> Option<&RowId> {
        self.focused_row()
            .filter(|row| self.inventory.find(row).is_some_and(|(owner, _)| owner == project))
            .or_else(|| self.inventory.last_active(project).map(|entry| &entry.row))
    }

    pub fn terminals(&self) -> Option<&CoreTerminals> {
        self.terminals.as_ref()
    }

    pub fn shown_key(&self) -> Option<RowId> {
        self.tab()
            .filter(|_| self.panel_mode != PanelMode::Panel)
            .map(TabEntry::key)
    }

    pub fn terminal_at(&self, pane: &RowId) -> Option<(&ProjectKey, String)> {
        self.inventory
            .find(pane)
            .map(|(project, entry)| (project, entry.label().to_owned()))
    }

    pub fn beside(&self, side: Side) -> Option<Beside> {
        Some(Beside {
            project: self.group()?.key.clone(),
            pane: self.shown_key()?,
            side,
        })
    }

    pub fn session(&self) -> Option<&Session> {
        self.session_in(self.group()?, self.tab()?)
    }

    pub fn session_in<'g>(&self, group: &'g ProjectGroup, tab: &TabEntry) -> Option<&'g Session> {
        session_of(group, &tab.key())
    }

    /// Shows a session and gives it the keyboard, in the panel that holds it or the last one used.
    pub fn open_session(&mut self, environment_id: &str, session_id: &str) {
        if let Some((project, entry)) = self.reveal_session(environment_id, session_id) {
            self.activate(project, entry);
        }
    }

    /// The project of a session and its tab there, which may be a new one.
    pub(super) fn reveal_session(&mut self, environment_id: &str, session_id: &str) -> Option<(ProjectKey, TabEntry)> {
        let (group, session) = self.groups.iter().find_map(|group| {
            let session = group.listed().find(|s| s.is(environment_id, session_id))?;
            Some((group, session))
        })?;
        let entry = TabEntry {
            row: session.key(),
            title: session.session.title.clone(),
            name: None,
            top_level: group.tops.iter().any(|top| top.is(environment_id, session_id))
                || !session.is_live() && self.snapshot.state.starter(session).is_none(),
            running: session.is_live(),
        };
        let (project, key) = (group.key.clone(), entry.key());
        if !session.is_live() {
            self.views.show(&key, true);
        }
        Some((project, entry))
    }
    pub fn open_terminal(&mut self, project: &ProjectKey, key: &RowId) {
        self.select_tab(project, key);
    }

    pub fn focus_terminal(&mut self, key: &RowId) {
        self.focus_row(&self.leaf(key));
    }

    pub fn show_place(&mut self, to: &Beside) {
        self.focus_terminal(&to.pane);
    }

    pub fn seat(&mut self, pane: &RowId, to: &Beside) {
        let target = self.leaf(&to.pane);
        if self.inventory.find(&target).is_none() {
            return;
        }
        if self.inventory.find(pane).is_none() {
            let Some((on, id)) = pane.session_ids() else { return };
            let Some((project, entry)) = self.reveal_session(on, id) else {
                return;
            };
            self.inventory.activate(&project, entry);
        }
        self.presenting.retain(|(_, helper)| helper != pane);
        self.put(self.item_of(pane), &target, Some(to.side));
    }

    pub(super) fn activate(&mut self, project: ProjectKey, entry: TabEntry) {
        let key = entry.key();
        let root = if self.split_of(&key).is_some() {
            key.clone()
        } else {
            self.group_row_key(key.clone())
        };
        self.inventory.activate(&project, entry);
        self.presenting.retain(|(was, _)| was != &root);
        if root != key {
            self.presenting.push((root.clone(), key));
        }
        self.focus_row(&root);
        self.close_page_in_use(&project);
        self.derive_project();
    }

    /// Makes room for the conversation beside a panel in full screen.
    pub(super) fn show_conversation(&mut self) {
        if self.panel_mode == PanelMode::Panel {
            self.panel_mode = PanelMode::Split;
        }
    }

    /// Shows an open tab, by its key.
    pub fn select_tab(&mut self, project: &ProjectKey, key: &RowId) {
        let list = self.inventory.by_project.get(project);
        if let Some(entry) = list.and_then(|list| list.entry(key)).cloned() {
            if key.session_ids().is_some() && self.has_ended(key) {
                self.views.show(key, true);
            }
            self.activate(project.clone(), entry);
        }
    }

    /// Move within the sessions or within the terminals, just like dragging a sidebar row.
    pub fn move_group_row(&mut self, by: isize) {
        let Some((group, tab)) = self.group().zip(self.tab()) else {
            return;
        };
        let project = group.key.clone();
        let key = self.group_row_key(tab.key());
        let keys: Vec<_> = self
            .group_rows(&project)
            .into_iter()
            .filter(|other| std::mem::discriminant(&other.row) == std::mem::discriminant(&tab.row))
            .map(TabEntry::key)
            .collect();
        if let Some(at) = keys.iter().position(|k| k == &key) {
            let to = (at as isize + by).rem_euclid(keys.len() as isize) as usize;
            self.place_group_row(&project, &key, &keys[to], to > at);
        }
    }

    /// Takes a tab out of the row until the person chooses it again, or something in it waits for them. What is in it
    /// runs on.
    pub fn put_away(&mut self, project: &ProjectKey, key: &RowId) {
        let shown = self.focused_row() == Some(key);
        self.inventory.put_away(project, key);
        self.track(vec![Change::Gone(project.clone(), key.clone())]);
        self.offer_start();
        self.derive_project();
        if shown {
            self.events.push(Event::TerminalChosen);
        }
    }

    /// Cycle through the rows in sidebar order, including rows shown in other panels.
    pub fn step_group_row(&mut self, by: isize) {
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        let keys: Vec<_> = self.group_rows(&project).into_iter().map(TabEntry::key).collect();
        let shown = self.tab().map(|tab| self.group_row_key(tab.key()));
        let next = match keys.iter().position(|key| Some(key) == shown.as_ref()) {
            Some(at) => (at as isize + by).rem_euclid(keys.len() as isize) as usize,
            None => 0,
        };
        if let Some(key) = keys.get(next) {
            self.select_tab(&project, key);
        }
    }

    /// Closes the tab of a session, which runs on. The tab of a running main session stays.
    pub fn close_tab(&mut self, project: &ProjectKey, key: &RowId) {
        if !self
            .tabs(project)
            .iter()
            .any(|entry| &entry.row == key && entry.closable())
        {
            return;
        }
        let shown = self.focused_row() == Some(key);
        self.inventory.remove(project, key);
        self.track(vec![Change::Gone(project.clone(), key.clone())]);
        if shown {
            self.events.push(Event::TerminalChosen);
        }
        self.offer_start();
        self.derive_project();
    }

    /// Gives a tab the person's name for it; None takes it back.
    pub fn rename_tab(&mut self, project: &ProjectKey, key: &RowId, name: Option<String>) {
        self.inventory.rename(project, key, name);
    }
}

//! Opening a session or a terminal. A helper normally takes its starter's place until the person goes back.

use std::collections::HashSet;

use vibest_state::groups::{ProjectGroup, by_creation};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::Session;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::Side;
use vibest_state::splits::Item;
use vibest_state::terminal_tabs::CoreTerminals;
use vibest_ui::apps::{Row, program, row_of};

use super::{Beside, PanelMode, Store, session_of};

/// What runs in a pane.
pub fn app_of(store: &Store, group: &ProjectGroup, pane: &RowId) -> &'static Row {
    if pane.address().is_some() {
        return terminal_app(store, pane);
    }
    row_of(session_of(group, pane).map_or("", |session| session.session.harness.as_str()))
}

/// What runs in the pane of a terminal without a session.
pub fn terminal_app(store: &Store, pane: &RowId) -> &'static Row {
    let argv = store.terminals().zip(pane.address());
    program(
        argv.and_then(|(terminals, address)| terminals.argv(address))
            .unwrap_or_default(),
    )
}

fn entry_of(group: &ProjectGroup, session: &Session) -> TabEntry {
    TabEntry {
        away: false,
        row: session.key(),
        title: session.session.title.clone(),
        name: None,
        top_level: group.is_main(session),
        running: session.is_live(),
    }
}

impl Store {
    pub(super) fn entries(&self, project: &ProjectKey) -> &[TabEntry] {
        self.inventory
            .by_project
            .get(project)
            .map_or(&[], |list| list.rows.as_slice())
    }

    pub fn all_tabs(&self, project: &ProjectKey) -> impl Iterator<Item = &TabEntry> {
        self.entries(project).iter().filter(|tab| !tab.away)
    }

    pub fn group_rows(&self, project: &ProjectKey) -> Vec<&TabEntry> {
        self.all_tabs(project)
            .filter(|tab| tab.in_sidebar() || self.split_of(&tab.row).is_some_and(|split| split.anchor == tab.row))
            .collect()
    }

    /// A helper is represented by the row of the conversation that started it, and by itself while that one was never
    /// opened.
    pub fn group_row_key(&self, pane: RowId) -> RowId {
        self.session_at(&pane)
            .and_then(|session| self.snapshot().state.root_of(session))
            .map(Session::key)
            .filter(|root| self.has_place(root))
            .unwrap_or(pane)
    }

    /// The rows that are not pinned change places among themselves, a joined one by its anchor.
    pub fn place_group_row(&mut self, project: &ProjectKey, key: &RowId, target: &RowId, after: bool) {
        let entries = self.entries(project).iter().enumerate();
        let (places, mut order): (Vec<_>, Vec<_>) = entries
            .filter(|(_, entry)| !self.keeps_place(&entry.row))
            .map(|(at, entry)| (at, entry.clone()))
            .unzip();
        let Some(from) = order.iter().position(|entry| &entry.row == key) else {
            return;
        };
        let Some(at) = order.iter().position(|entry| &entry.row == target) else {
            return;
        };
        if from != at && key.address().is_some() == target.address().is_some() {
            let row = order.remove(from);
            order.insert(at - usize::from(from < at) + usize::from(after), row);
        }
        if let Some(list) = self.inventory.by_project.get_mut(project) {
            for (place, entry) in places.into_iter().zip(order) {
                list.rows[place] = entry;
            }
        }
    }

    /// What the person put away, and what had ended before it got a row.
    pub fn away(&self, project: &ProjectKey) -> impl Iterator<Item = TabEntry> {
        let away = self.entries(project).iter().filter(|entry| entry.away);
        let away = away.filter(|entry| entry.has_row() || entry.running).cloned();
        let ended = self.group_of(project).into_iter().flat_map(move |group| {
            let ended = group.earlier.iter().filter(move |session| group.is_main(session));
            let without_row = ended.filter(move |session| !self.has_place(&session.key()));
            without_row.map(move |session| entry_of(group, session))
        });
        away.chain(ended)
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
        let entry = entry_of(group, session);
        let (project, key) = (group.key.clone(), entry.key());
        if !session.is_live() {
            self.views.show(&key, true);
        }
        if entry.top_level && !self.has_place(&key) {
            let later = group.listed().filter(|other| by_creation(session, other).is_lt());
            let later: HashSet<RowId> = later.map(Session::key).collect();
            let is_later = |tab: &TabEntry| tab.top_level && later.contains(&tab.row);
            self.inventory.place(&project, entry.clone(), is_later);
        }
        Some((project, entry))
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
        self.close_page_in_use(&project, Some(&root));
        self.focus_row(&root);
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
            self.activate(project.clone(), entry);
        } else if let Some((on, id)) = key.session_ids() {
            self.open_session(on, id);
        }
    }

    /// Move among the pinned rows, or within the sessions or the terminals, just like dragging a sidebar row.
    pub fn move_group_row(&mut self, by: isize) {
        let Some(row) = self.focused_row().filter(|_| self.tab().is_some()).cloned() else {
            return;
        };
        let item = match self.item_of(&row) {
            Item::Row(row) => self.item_of(&self.group_row_key(row)),
            split => split,
        };
        let goes = |at: usize, len: usize| (at as isize + by).rem_euclid(len as isize) as usize;
        let pinned = self.sidebar_rows().pinned;
        if let Some(at) = pinned.iter().position(|row| *row.item() == item) {
            let to = goes(at, pinned.len());
            self.place_pin(&item, pinned[to].item(), to > at);
            return;
        }
        let Some((project, entry)) = self.item_entry(&item) else {
            return;
        };
        let (project, key) = (project.clone(), entry.key());
        let keys: Vec<_> = self
            .group_rows(&project)
            .into_iter()
            .filter(|other| std::mem::discriminant(&other.row) == std::mem::discriminant(&key))
            .filter(|other| !self.keeps_place(&other.row))
            .map(TabEntry::key)
            .collect();
        if let Some(at) = keys.iter().position(|k| k == &key) {
            let to = goes(at, keys.len());
            self.place_group_row(&project, &key, &keys[to], to > at);
        }
    }

    /// Cycle through the rows in sidebar order, including rows shown in other panels.
    pub fn step_group_row(&mut self, by: isize) {
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        let keys: Vec<_> = self
            .navigation_rows()
            .into_iter()
            .filter(|key| self.inventory.find(key).is_some_and(|(owner, _)| *owner == project))
            .collect();
        let shown = self.focused_row();
        let next = match keys.iter().position(|key| Some(key) == shown) {
            Some(at) => (at as isize + by).rem_euclid(keys.len() as isize) as usize,
            None => 0,
        };
        if let Some(key) = keys.get(next) {
            self.select_tab(&project, key);
        }
    }

    /// Gives a tab the person's name for it; None takes it back.
    pub fn rename_tab(&mut self, project: &ProjectKey, key: &RowId, name: Option<String>) {
        self.inventory.rename(project, key, name);
    }
}

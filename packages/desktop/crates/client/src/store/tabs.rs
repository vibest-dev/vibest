//! From apps/vibest-desktop/crates/app/src/store/mod.rs; changed: this part in a file of its own.
//!
//! The panels of a project and their tabs.

use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;
use vibest_state::places::{Moved, TabDrop};
use vibest_state::project_tabs::{PROJECT_TABS_MAX, TabEntry, TerminalLayout};
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_state::terminal_tabs::CoreTerminals;

use super::{Beside, Event, Page, PanelMode, Store, session_of};

impl Store {
    pub fn terminal_layout(&self, project: &str) -> Option<&TerminalLayout> {
        Some(&self.tabs.by_project.get(project)?.layout)
    }
    pub fn focused_row(&self, project: &str) -> &str {
        self.terminal_layout(project)
            .map_or(vibest_state::places::FIRST, |layout| layout.tree.focused())
    }
    pub fn tabs(&self, project: &str) -> &[TabEntry] {
        self.terminal_layout(project)
            .map_or(&[], |layout| layout.focused().tabs.as_slice())
    }
    pub fn all_tabs(&self, project: &str) -> impl Iterator<Item = &TabEntry> {
        self.tabs
            .by_project
            .get(project)
            .into_iter()
            .flat_map(|list| list.entries())
    }
    /// The project's sidebar is independent of how its panels happen to be split.
    pub fn group_rows(&self, project: &str) -> Vec<&TabEntry> {
        let order = self
            .kept::<Vec<String>>(&format!("groupOrder-{project}"))
            .unwrap_or_default();
        let mut rows: Vec<_> = self
            .all_tabs(project)
            .filter(|tab| match tab {
                TabEntry::Session { top_level, .. } => {
                    *top_level && !self.session_at(&tab.key()).is_some_and(Session::is_helper)
                }
                TabEntry::Terminal { .. } => true,
            })
            .collect();
        rows.sort_by_cached_key(|tab| {
            let key = tab.key();
            (
                matches!(tab, TabEntry::Terminal { .. }),
                order.iter().position(|used| used == &key).unwrap_or(usize::MAX),
            )
        });
        rows
    }

    pub fn place_group_row(&mut self, project: &str, key: &str, target: &str, after: bool) {
        let mut order: Vec<_> = self.group_rows(project).into_iter().map(TabEntry::key).collect();
        order.retain(|entry| entry != key);
        if let Some(at) = order.iter().position(|entry| entry == target) {
            order.insert(at + usize::from(after), key.to_owned());
            self.keep(&format!("groupOrder-{project}"), order);
        }
    }

    pub fn row_of(&self, project: &str, key: &str) -> Option<&str> {
        self.tabs.by_project.get(project)?.place(key)
    }

    /// The tabs of a project that the person put away.
    pub fn away(&self, project: &str) -> &[TabEntry] {
        self.tabs
            .by_project
            .get(project)
            .map_or(&[], |list| list.away.as_slice())
    }

    /// The tab on screen; None while the start page is, and in a project without tabs.
    pub fn tab(&self) -> Option<&TabEntry> {
        self.tab_in(&self.group()?.key)
    }

    /// The tab that this project shows; None while its start page is there, and without tabs.
    pub fn tab_in(&self, project: &str) -> Option<&TabEntry> {
        let tab = self.tabs.last_active(project);
        tab.filter(|_| self.start_in(project).is_none())
    }

    pub fn terminals(&self) -> Option<&CoreTerminals> {
        self.terminals.as_ref()
    }

    pub fn shown_layout(&self) -> Option<&SplitLayout> {
        self.tab().filter(|_| self.panel_mode != PanelMode::Panel)?;
        Some(&self.terminal_layout(&self.group()?.key)?.tree)
    }
    pub fn shown_key(&self) -> Option<String> {
        self.tab()
            .filter(|_| self.panel_mode != PanelMode::Panel)
            .map(TabEntry::key)
    }
    pub fn terminal_at(&self, pane: &str) -> Option<(&str, String)> {
        self.tabs
            .by_project
            .iter()
            .find_map(|(project, list)| Some((project.as_str(), list.entry(pane)?.label().to_string())))
    }
    pub fn beside(&self, side: Side) -> Option<Beside> {
        Some(Beside {
            project: self.group()?.key.clone(),
            pane: self.tab()?.key(),
            side,
        })
    }

    /// The conversation of the selected terminal.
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
    pub(super) fn reveal_session(&mut self, environment_id: &str, session_id: &str) -> Option<(String, TabEntry)> {
        let (group, session) = self.groups.iter().find_map(|group| {
            let session = group.listed().find(|s| s.is(environment_id, session_id))?;
            Some((group, session))
        })?;
        let entry = TabEntry::Session {
            environment_id: environment_id.into(),
            session_id: session_id.into(),
            title: session.session.title.clone(),
            name: None,
            top_level: group.tops.iter().any(|top| top.is(environment_id, session_id)),
            running: session.is_live(),
        };
        let (project, key) = (group.key.clone(), entry.key());
        if !session.is_live() {
            self.views.show(&key, true);
        }
        Some((project, entry))
    }
    pub fn open_terminal(&mut self, project: &str, key: &str) {
        self.select_tab(project, key);
    }

    pub fn focus_terminal(&mut self, key: &str) {
        if let Some(project) = self.group().map(|g| g.key.clone())
            && let Some(id) = self.row_of(&project, key).map(str::to_owned)
        {
            self.arrange_panes(|tree| tree.focus(&id));
        }
    }
    pub fn arrange_panes(&mut self, change: impl FnOnce(&mut SplitLayout)) {
        if let Some(project) = self.group().map(|g| g.key.clone())
            && let Some(list) = self.tabs.by_project.get_mut(&project)
        {
            let before = list.layout.tree.focused().to_string();
            change(&mut list.layout.tree);
            if list.layout.tree.focused() != before {
                self.derive_project();
            }
        }
    }
    pub fn show_place(&mut self, to: &Beside) {
        self.select_tab(&to.project, &to.pane);
    }
    pub fn seat(&mut self, pane: &str, to: &Beside) {
        let Some(target) = self.row_of(&to.project, &to.pane).map(str::to_owned) else {
            return;
        };
        if self.row_of(&to.project, pane).is_none()
            && let Some(session) = self.session_at(pane).cloned()
        {
            self.open_session(session.environment_id(), session.id());
            self.show_place(to);
        }
        if let Some(tab) = self
            .tabs
            .by_project
            .get(&to.project)
            .and_then(|list| list.entry(pane))
            .cloned()
        {
            self.drop_terminal(&to.project, &Moved::Tab(tab), &target, Some(to.side));
        }
    }
    pub fn close_terminal_panel(&mut self, project: &str, id: &str) {
        if let Some(list) = self.tabs.by_project.get_mut(project)
            && list.layout.tree.is_split()
        {
            list.close_panel(id);
            self.open(Page::Project(project.into()));
        } else {
            self.take_out_project(project);
        }
    }

    pub fn drop_terminal(&mut self, project: &str, moved: &Moved<TabEntry>, target: &str, side: Option<Side>) {
        if let Some(list) = self.tabs.by_project.get_mut(project) {
            if let (Moved::Tab(tab), None) = (moved, side)
                && list.layout.place_of(tab) == Some(target)
            {
                self.select_tab(project, &tab.key());
                return;
            }
            list.layout.drop_on(moved, target, side);
            list.layout.focused_mut().options.arranged = true;
            self.open(Page::Project(project.into()));
        }
    }
    pub fn put_tab(&mut self, project: &str, tab: &TabEntry, target: &str, at: usize) {
        if let Some(list) = self.tabs.by_project.get_mut(project) {
            list.layout.move_tab(tab, target, TabDrop::Row(at));
            list.layout.focused_mut().options.arranged = true;
            self.open(Page::Project(project.into()));
        }
    }

    pub(super) fn activate(&mut self, project: String, entry: TabEntry) {
        self.tabs.activate(&project, entry, PROJECT_TABS_MAX);
        self.show_conversation();
        self.open(Page::Project(project));
    }

    /// Makes room for the conversation beside a panel in full screen.
    pub(super) fn show_conversation(&mut self) {
        if self.panel_mode == PanelMode::Panel {
            self.panel_mode = PanelMode::Split;
        }
    }

    /// Shows an open tab, by its key.
    pub fn select_tab(&mut self, project: &str, key: &str) {
        let list = self.tabs.by_project.get(project);
        if let Some(entry) = list.and_then(|list| list.entry(key)).cloned() {
            self.activate(project.into(), entry);
        }
    }

    /// Moves a tab to this place in the row, from 0.
    pub fn place_tab(&mut self, project: &str, key: &str, to: usize) {
        self.tabs.place(project, key, to);
    }

    /// Moves the tab on screen by `by` places in the row, and on at its other end.
    pub fn move_tab(&mut self, by: isize) {
        let Some((project, key)) = self.group().zip(self.tab()).map(|(g, tab)| (g.key.clone(), tab.key())) else {
            return;
        };
        let tabs = self.tabs(&project);
        if let Some(at) = tabs.iter().position(|tab| tab.key() == key) {
            let to = (at as isize + by).rem_euclid(tabs.len() as isize) as usize;
            self.place_tab(&project, &key, to);
        }
    }

    /// Takes a tab out of the row until the person chooses it again, or something in it waits for them. What is in it
    /// runs on.
    pub fn put_away(&mut self, project: &str, key: &str) {
        let shown = self.tab().is_some_and(|tab| tab.key() == key);
        self.tabs.put_away(project, key);
        self.offer_start();
        self.derive_project();
        if shown {
            self.events.push(Event::TerminalChosen);
        }
    }

    /// Shows the tab that is `by` places further in the row, and goes on at its other end.
    pub fn step_tab(&mut self, by: isize) {
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        let keys: Vec<String> = self.tabs(&project).iter().map(TabEntry::key).collect();
        let shown = self.tab().map(TabEntry::key);
        let next = match keys.iter().position(|key| Some(key) == shown.as_ref()) {
            Some(at) => (at as isize + by).rem_euclid(keys.len() as isize) as usize,
            None => 0,
        };
        if let Some(key) = keys.get(next) {
            self.select_tab(&project, key);
        }
    }

    /// Closes the tab of a session, which runs on. The tab of a running main session stays.
    pub fn close_tab(&mut self, project: &str, key: &str) {
        if self.tabs.close(project, key).is_some() {
            self.events.push(Event::TerminalChosen);
        }
        self.offer_start();
        self.derive_project();
    }

    /// Gives a tab the person's name for it; None takes it back.
    pub fn rename_tab(&mut self, project: &str, key: &str, name: Option<String>) {
        self.tabs.rename(project, key, name);
    }
}

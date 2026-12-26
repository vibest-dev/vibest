//! From apps/vibest-desktop/crates/app/src/store/mod.rs; changed: this part in a file of its own.
//!
//! The tabs of each project, the panes in them, and what is on screen of them.

use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;
use vibest_state::project_tabs::{PROJECT_TABS_MAX, TabEntry};
use vibest_state::split_layout::{Side, SplitLayout, Splits};
use vibest_state::terminal_tabs::CoreTerminals;

use super::{Beside, Event, Page, PanelMode, Store, session_of};

impl Store {
    pub fn tabs(&self, project: &str) -> &[TabEntry] {
        self.tabs
            .by_project
            .get(project)
            .map_or(&[], |list| list.entries.as_slice())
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

    pub fn splits(&self) -> &Splits {
        &self.splits
    }

    /// How the panes on screen are arranged. None while no tab is, as on a page over the whole window.
    pub fn shown_layout(&self) -> Option<SplitLayout> {
        let tab = self.tab().filter(|_| self.panel_mode != PanelMode::Panel)?;
        Some(self.splits.of(&tab.key()))
    }

    /// What a pane is called: by the person, else by its session or its program.
    pub fn pane_title<'a>(&'a self, layout: &'a SplitLayout, pane: &str) -> &'a str {
        let session = || self.groups.iter().find_map(|group| session_of(group, pane));
        layout
            .name(pane)
            .or_else(|| Some(session()?.session.title.as_str()))
            .or_else(|| self.titles.get(pane).map(String::as_str))
            .unwrap_or_default()
    }

    /// The project of a terminal without a session and what its tab or its pane is called; None once it has neither.
    pub fn terminal_at(&self, pane: &str) -> Option<(&str, String)> {
        let tab = self.splits.tab_of(pane).unwrap_or(pane);
        let mut lists = self.tabs.by_project.iter();
        let (project, entry) = lists.find_map(|(project, list)| Some((project, list.entry(tab)?)))?;
        let title = match tab == pane {
            true => entry.label().into(),
            false => self.pane_title(&self.splits.of(tab), pane).into(),
        };
        Some((project.as_str(), title))
    }

    /// The place on this side of the pane with the keyboard.
    pub fn beside(&self, side: Side) -> Option<Beside> {
        let (project, tab) = (self.group()?.key.clone(), self.tab()?.key());
        let pane = self.splits.of(&tab).focused().to_string();
        Some(Beside {
            project,
            tab,
            pane,
            side,
        })
    }

    /// The conversation on screen: of the pane with the keyboard, else of the one in its tab that had it last.
    pub fn session(&self) -> Option<&Session> {
        self.session_in(self.group()?, self.tab()?)
    }

    /// The conversation of a tab: of the pane with the keyboard, else of the one that had it last.
    pub fn session_in<'g>(&self, group: &'g ProjectGroup, tab: &TabEntry) -> Option<&'g Session> {
        let layout = self.splits.of(&tab.key());
        layout.recent().find_map(|pane| session_of(group, pane))
    }

    /// Shows a session and gives it the keyboard, in its tab, which opens when there is none, or in its pane of another.
    pub fn open_session(&mut self, environment_id: &str, session_id: &str) {
        if let Some((project, entry)) = self.reveal_session(environment_id, session_id) {
            self.activate(project, entry);
        }
    }

    /// The project of a session and its tab there, which may be a new one. In a tab with others it gets the keyboard.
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
        let tab = self.splits.reveal(&key).filter(|tab| *tab != key);
        let open = |tab| self.tabs.by_project.get(&project)?.entry(tab).cloned();
        let entry = match tab {
            Some(tab) => open(tab)?,
            None => entry,
        };
        Some((project, entry))
    }

    /// Shows a terminal and gives it the keyboard, in its tab or in its pane of another.
    pub fn open_terminal(&mut self, project: &str, key: &str) {
        let tab = self.splits.reveal(key).unwrap_or(key).to_string();
        self.select_tab(project, &tab);
    }

    /// Moves the panes of the tab on screen, gives them other sizes, or gives one the keyboard. They stay the same ones,
    /// so only another conversation makes the panel's data new, and not each move of the pointer.
    pub fn arrange_panes(&mut self, change: impl FnOnce(&mut SplitLayout)) {
        if let Some(tab) = self.tab().map(TabEntry::key) {
            let before = self.session().map(Session::key);
            self.splits.change(&tab, change);
            if self.session().map(Session::key) != before {
                self.derive_project();
            }
        }
    }

    /// Gives a tab another pane, or takes one from it.
    pub fn change_splits(&mut self, change: impl FnOnce(&mut Splits)) {
        change(&mut self.splits);
        self.derive();
    }

    /// Shows the tab that is about to get another pane.
    pub fn show_place(&mut self, to: &Beside) {
        if self.tab().is_none_or(|tab| tab.key() != to.tab) {
            self.select_tab(&to.project, &to.tab);
        }
    }

    /// Puts a session or a terminal beside a pane, where it has the keyboard, instead of in a tab of its own.
    pub fn seat(&mut self, pane: &str, to: &Beside) {
        self.change_splits(|splits| splits.change(&to.tab, |layout| layout.split(&to.pane, to.side, pane)));
        if self.tab().is_some_and(|tab| tab.key() == to.tab) {
            self.events.push(Event::TerminalChosen);
        }
    }

    /// Puts a tab with all its panes beside a pane of another tab, and shows it there.
    pub fn join_tab(&mut self, key: &str, to: &Beside) {
        let list = self.tabs.by_project.get(&to.project);
        if let Some(entry) = list.and_then(|list| list.entry(key)).cloned() {
            self.change_splits(|splits| splits.join(&entry, &to.tab, &to.pane, to.side));
            self.select_tab(&to.project, &to.tab);
        }
    }

    /// Takes a pane out of its tab and shows it in one of its own, at this place in the row, or else after the tab it was
    /// in.
    pub fn own_tab(&mut self, project: &str, pane: &str, at: Option<usize>) {
        let Some(tab) = self.splits.tab_of(pane).map(String::from) else {
            return;
        };
        let row = self.tabs(project);
        let after = row
            .iter()
            .position(|entry| entry.key() == tab)
            .map_or(row.len(), |at| at + 1);
        let name = self.splits.of(&tab).name(pane).map(String::from);
        let session = self.session_at(pane).cloned();
        self.change_splits(|splits| {
            splits.change(&tab, |layout| {
                layout.close(pane);
            });
        });
        match session {
            Some(session) => self.open_session(session.environment_id(), session.id()),
            None => self.select_tab(project, pane),
        }
        self.place_tab(project, pane, at.unwrap_or(after));
        if name.is_some() {
            self.rename_tab(project, pane, name);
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

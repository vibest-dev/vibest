//! project-tabs.ts: the tabs of each project: its sessions, and the terminals opened in it without a session.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::identity::{ProjectKey, RowId};
use crate::places::{Places, Row, Tab, TabDrop};

pub const PROJECT_TABS_MAX: usize = 12;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabEntry {
    pub row: RowId,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub top_level: bool,
    pub running: bool,
}

impl TabEntry {
    pub fn key(&self) -> RowId {
        self.row.clone()
    }

    pub fn environment_id(&self) -> &str {
        self.row.environment_id()
    }

    pub fn label(&self) -> &str {
        self.name.as_deref().unwrap_or(&self.title)
    }

    pub fn name(&self) -> Option<&str> {
        self.name.as_deref()
    }

    pub fn closable(&self) -> bool {
        !(self.top_level && self.running)
    }

    fn update(&mut self, mut now: TabEntry) {
        if now.title.is_empty() {
            now.title = std::mem::take(&mut self.title);
        }
        now.name = now.name.or_else(|| self.name.take());
        *self = now;
    }
}

impl Tab for TabEntry {
    fn matches(&self, other: &Self) -> bool {
        self.row == other.row
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Order {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub arranged: bool,
}

pub type TerminalRow = Row<TabEntry, Order>;
pub type TerminalLayout = Places<TabEntry, Order>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProjectTabList {
    pub layout: TerminalLayout,
    pub mru: Vec<RowId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub away: Vec<TabEntry>,
}

impl Default for ProjectTabList {
    fn default() -> Self {
        Self {
            layout: TerminalLayout::single(Row {
                tabs: vec![],
                selected: 0,
                options: Order::default(),
            }),
            mru: vec![],
            away: vec![],
        }
    }
}

/// A session as the tabs follow it.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSession {
    pub environment_id: String,
    pub session_id: String,
    pub project_key: ProjectKey,
    pub title: String,
    pub is_top: bool,
    pub running: bool,
    pub parent_id: Option<String>,
    /// The machine of the parent, when it is another one.
    #[serde(default)]
    pub parent_environment_id: Option<String>,
}

/// A terminal of a project, as its core lists it.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveTerminal {
    pub environment_id: String,
    pub project_key: ProjectKey,
    pub terminal_id: String,
    pub title: String,
    /// The session that was started in it.
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSessions {
    pub sessions: Vec<LiveSession>,
    /// None until they were read.
    pub terminals: Option<Vec<LiveTerminal>>,
    /// The machines that are still being read; None while the client is not connected.
    pub pending_environments: Option<HashSet<String>>,
    pub down_environments: HashSet<String>,
}

impl TerminalRow {
    pub fn current(&self) -> Option<&TabEntry> {
        self.tabs.get(self.selected)
    }

    fn choose(&mut self, key: &RowId) {
        if let Some(at) = self.tabs.iter().position(|tab| &tab.row == key) {
            self.selected = at;
        }
    }

    /// The main sessions come before the others until the person moves a tab. A terminal keeps its place.
    fn tops_first(&mut self) {
        if self.options.arranged {
            return;
        }
        let selected = self.current().map(TabEntry::key);
        let is_session = |entry: &TabEntry| entry.row.session_ids().is_some();
        let mut sessions: Vec<TabEntry> = self.tabs.iter().filter(|entry| is_session(entry)).cloned().collect();
        sessions.sort_by_key(|entry| !entry.top_level);
        let places = self.tabs.iter_mut().filter(|entry| is_session(entry));
        places.zip(sessions).for_each(|(place, session)| *place = session);
        if let Some(key) = selected {
            self.choose(&key);
        }
    }
}

impl ProjectTabList {
    pub fn entries(&self) -> impl Iterator<Item = &TabEntry> {
        self.layout.places.values().flat_map(|row| &row.tabs)
    }
    fn entries_mut(&mut self) -> impl Iterator<Item = &mut TabEntry> {
        self.layout.places.values_mut().flat_map(|row| &mut row.tabs)
    }
    pub fn entry(&self, key: &RowId) -> Option<&TabEntry> {
        self.entries().chain(&self.away).find(|tab| &tab.row == key)
    }
    pub fn place(&self, key: &RowId) -> Option<&str> {
        self.layout
            .places
            .iter()
            .find(|(_, row)| row.tabs.iter().any(|tab| &tab.row == key))
            .map(|(id, _)| id.as_str())
    }
    fn is_empty(&self) -> bool {
        self.layout.focused().tabs.is_empty() && self.away.is_empty()
    }
    fn take(&mut self, key: &RowId) -> Option<TabEntry> {
        let id = self.place(key)?.to_owned();
        let at = self.layout.places[&id].tabs.iter().position(|tab| &tab.row == key)?;
        self.mru.retain(|used| used != key);
        Some(self.layout.take(&id, at))
    }
    fn bring_back(&mut self, key: &RowId) {
        if let Some(at) = self.away.iter().position(|entry| &entry.row == key) {
            let row = self.layout.focused_mut();
            row.tabs.push(self.away.remove(at));
            row.tops_first();
        }
    }
    fn add(&mut self, tab: TabEntry) {
        if self.entry(&tab.key()).is_none() {
            self.layout.focused_mut().tabs.push(tab);
        }
    }
    fn reveal(&mut self, key: &RowId) {
        if let Some(id) = self.place(key).map(str::to_owned) {
            if let Some(shown) = self
                .layout
                .tree
                .zoomed()
                .filter(|shown| **shown != id)
                .map(str::to_owned)
            {
                self.layout.tree.toggle_zoom(&shown);
            }
            self.layout.tree.focus(&id);
            self.layout.focused_mut().choose(key);
        }
    }
    /// A drop chooses its panel. A click keeps a visible conversation in place and puts a hidden one in the current panel.
    pub fn select(&mut self, key: RowId, target: Option<&str>) {
        let Some(from) = self.place(&key) else { return };
        let row = &self.layout.places[from];
        let visible = row.current().is_some_and(|tab| tab.row == key);
        let target = target.unwrap_or(if visible { from } else { self.layout.tree.focused() });
        if from != target
            && let Some(tab) = self.entry(&key).cloned()
        {
            let target = target.to_owned();
            let at = self.layout.places[&target].tabs.len();
            self.layout.move_tab(&tab, &target, TabDrop::Row(at));
        }
        self.reveal(&key);
        self.mru.retain(|used| *used != key);
        self.mru.insert(0, key);
    }
    /// Closing a panel changes only the layout. Even its hidden tabs must survive going back to the old client.
    pub fn close_panel(&mut self, id: &str) {
        if self.layout.tree.is_split()
            && let Some(row) = self.layout.places.remove(id)
        {
            self.layout.tree.close(id);
            self.layout.focused_mut().tabs.extend(row.tabs);
        }
    }

    fn cap(&mut self, max: usize) {
        while self.entries().count() > max.max(1) {
            let oldest = self
                .layout
                .places
                .values()
                .flat_map(|row| {
                    row.tabs
                        .iter()
                        .enumerate()
                        .filter(move |(at, tab)| {
                            *at != row.selected && tab.row.session_ids().is_some() && tab.closable()
                        })
                        .map(|(_, tab)| tab.key())
                })
                .rev()
                .max_by_key(|key| self.mru.iter().position(|used| used == key).unwrap_or(usize::MAX));
            let Some(key) = oldest else { break };
            self.take(&key);
        }
    }
    fn prune(&mut self, project_key: &ProjectKey, live: &LiveSessions) {
        let active = self.layout.focused().current().map(TabEntry::key);
        // The parent of the selected session, when that session is a helper again.
        let mut nested_under = None;
        let mut stays = |entry: &mut TabEntry| {
            let TabEntry {
                row,
                title,
                top_level,
                running,
                ..
            } = entry;
            match &*row {
                RowId::Session {
                    environment_id,
                    session_id,
                } => {
                    if live.down_environments.contains(environment_id) {
                        *running = false;
                        return true;
                    }
                    let Some(now) = live
                        .sessions
                        .iter()
                        .find(|s| s.environment_id == *environment_id && s.session_id == *session_id)
                    else {
                        // It ended. The person closes its tab.
                        *running &= live.is_pending(environment_id);
                        return true;
                    };
                    if &now.project_key != project_key || !now.running {
                        return false;
                    }
                    if *top_level && !now.is_top {
                        if active.as_ref() == Some(row) {
                            let machine = now.parent_environment_id.as_deref().unwrap_or(environment_id);
                            nested_under = now.parent_id.as_ref().map(|parent| RowId::session(machine, parent));
                        }
                        return false;
                    }
                    if !now.title.is_empty() {
                        title.clone_from(&now.title);
                    }
                    *top_level = now.is_top;
                    *running = true;
                    true
                }
                RowId::Terminal {
                    environment_id,
                    terminal_id,
                } => {
                    let Some(terminals) = &live.terminals else { return true };
                    let Some(now) = terminals.iter().find(|terminal| {
                        terminal.environment_id == *environment_id && terminal.terminal_id == *terminal_id
                    }) else {
                        return live.down_environments.contains(environment_id) || live.is_pending(environment_id);
                    };
                    if !now.title.is_empty() {
                        title.clone_from(&now.title);
                    }
                    &now.project_key == project_key
                }
            }
        };
        let mut gone = vec![];
        for tab in self.entries_mut() {
            if !stays(tab) {
                gone.push(tab.key());
            }
        }
        self.away.retain_mut(stays);
        for key in gone {
            self.take(&key);
        }
        for top in live.running_tops().filter(|top| &top.project_key == project_key) {
            self.add(top.entry());
        }
        for terminal in live
            .terminals
            .iter()
            .flatten()
            .filter(|terminal| &terminal.project_key == project_key)
        {
            match &terminal.session_id {
                None => self.add(terminal.entry()),
                Some(session) => {
                    let key = terminal.key();
                    if self.entry(&key).is_some()
                        && let Some(now) = live.sessions.iter().find(|s| {
                            s.running && s.environment_id == terminal.environment_id && s.session_id == *session
                        })
                    {
                        self.hand_over(&key, now.entry());
                    }
                }
            }
        }
        for row in self.layout.places.values_mut() {
            row.tops_first();
        }
        if let Some(parent) = nested_under {
            self.reveal(&parent);
        } else if active.is_some_and(|key| self.place(&key).is_none()) {
            let row = self.layout.focused_mut();
            if let Some(key) = self.mru.iter().find(|key| row.tabs.iter().any(|tab| tab.row == **key)) {
                row.choose(key);
            }
        }
    }
    fn hand_over(&mut self, key: &RowId, mut to: TabEntry) {
        let new = to.key();
        self.take(&new);
        self.away.retain(|entry| entry.row != new);
        let entries = self.layout.places.values_mut().flat_map(|row| &mut row.tabs);
        if let Some(old) = entries.chain(&mut self.away).find(|entry| &entry.row == key) {
            to.name = old.name.take();
            *old = to;
        }
        for used in &mut self.mru {
            if used == key {
                used.clone_from(&new);
            }
        }
    }
}

impl LiveSession {
    pub fn key(&self) -> RowId {
        RowId::session(&self.environment_id, &self.session_id)
    }

    pub fn entry(&self) -> TabEntry {
        TabEntry {
            row: self.key(),
            title: self.title.clone(),
            name: None,
            top_level: self.is_top,
            running: self.running,
        }
    }
}

impl LiveTerminal {
    pub fn key(&self) -> RowId {
        RowId::terminal(&self.environment_id, &self.terminal_id)
    }

    pub fn entry(&self) -> TabEntry {
        TabEntry {
            row: self.key(),
            top_level: false,
            running: true,
            title: self.title.clone(),
            name: None,
        }
    }
}

impl LiveSessions {
    /// Whether the machine may still have what is not listed.
    pub(crate) fn is_pending(&self, environment_id: &str) -> bool {
        self.pending_environments
            .as_ref()
            .is_none_or(|pending| pending.contains(environment_id))
    }

    fn running_tops(&self) -> impl Iterator<Item = &LiveSession> {
        self.sessions
            .iter()
            .filter(move |s| s.is_top && s.running && !self.down_environments.contains(&s.environment_id))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ProjectTabs {
    #[serde(with = "crate::identity::by_project")]
    pub by_project: BTreeMap<ProjectKey, ProjectTabList>,
}

impl ProjectTabs {
    /// Opens the session's tab, or selects it when it is open; over `max` the tab used longest ago closes.
    pub fn activate(&mut self, project_key: &ProjectKey, entry: TabEntry, max: usize) {
        let list = self.by_project.entry(project_key.clone()).or_default();
        let key = entry.key();
        list.bring_back(&key);
        if let Some(id) = list.place(&key).map(str::to_owned) {
            let row = list.layout.places.get_mut(&id).unwrap();
            let at = row.position(&entry).unwrap();
            row.tabs[at].update(entry);
        } else {
            list.layout.focused_mut().tabs.push(entry);
        }
        list.select(key, None);
        list.layout.focused_mut().tops_first();
        list.cap(max);
    }

    pub fn rename(&mut self, project: &ProjectKey, key: &RowId, to: Option<String>) {
        if let Some(list) = self.by_project.get_mut(project)
            && let Some(tab) = list.entries_mut().find(|tab| &tab.row == key)
        {
            tab.name = to;
        }
    }

    pub fn put_away(&mut self, project: &ProjectKey, key: &RowId) {
        if let Some(list) = self.by_project.get_mut(project)
            && let Some(entry) = list.take(key)
        {
            list.away.push(entry);
        }
    }

    /// Puts a tab that was put away back into the row. The selected one stays.
    pub fn bring_back(&mut self, project_key: &ProjectKey, key: &RowId) {
        if let Some(list) = self.by_project.get_mut(project_key) {
            list.bring_back(key);
        }
    }

    /// Closes a tab, one that was put away too. When it was the selected one, gives the tab that is selected now.
    pub fn close(&mut self, project_key: &ProjectKey, key: &RowId) -> Option<TabEntry> {
        self.remove_matching(project_key, key, true)
    }

    /// Removes a tab unconditionally, such as when its session is archived, one that was put away too. When it was the
    /// selected one, gives the tab that is selected now.
    pub fn remove(&mut self, project_key: &ProjectKey, key: &RowId) -> Option<TabEntry> {
        self.remove_matching(project_key, key, false)
    }

    fn remove_matching(&mut self, project_key: &ProjectKey, key: &RowId, only_closable: bool) -> Option<TabEntry> {
        let list = self.by_project.get_mut(project_key)?;
        let goes = |entry: &TabEntry| &entry.row == key && (!only_closable || entry.closable());
        list.away.retain(|entry| !goes(entry));
        let shown = list.layout.focused().current().is_some_and(|tab| &tab.row == key);
        if list.entry(key).is_some_and(goes) {
            list.take(key);
        }
        if list.is_empty() {
            self.by_project.remove(project_key);
            return None;
        }
        let next = list
            .layout
            .focused()
            .current()
            .filter(|tab| shown && &tab.row != key)?
            .clone();
        list.select(next.key(), None);
        Some(next)
    }

    pub fn previous(&self, project_key: &ProjectKey) -> Option<&TabEntry> {
        let list = self.by_project.get(project_key)?;
        let active = list.layout.focused().current()?.key();
        list.mru
            .iter()
            .filter(|key| **key != active)
            .find_map(|key| list.entry(key))
            .or_else(|| list.entries().find(|tab| tab.row != active))
    }

    pub fn last_active(&self, project_key: &ProjectKey) -> Option<&TabEntry> {
        self.by_project.get(project_key)?.layout.focused().current()
    }

    /// The project in which the session has a tab.
    pub fn project_of(&self, environment_id: &str, session_id: &str) -> Option<&ProjectKey> {
        let key = RowId::session(environment_id, session_id);
        self.by_project
            .iter()
            .find(|(_, list)| list.entry(&key).is_some())
            .map(|(project_key, _)| project_key)
    }

    /// Makes the tabs follow the sessions and terminals: every running main session and every terminal has one. The tab
    /// of a terminal goes when it ends; that of a session stays until the person closes it.
    pub fn prune(&mut self, live: &LiveSessions) {
        let terminals = live.terminals.iter().flatten().map(|terminal| &terminal.project_key);
        for project_key in live.running_tops().map(|top| &top.project_key).chain(terminals) {
            self.by_project.entry(project_key.clone()).or_default();
        }
        self.by_project.retain(|project_key, list| {
            list.prune(project_key, live);
            !list.is_empty()
        });
    }
}

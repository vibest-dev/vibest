//! project-tabs.ts: the tabs of each project: its sessions, and the terminals opened in it without a session.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::model::session_key;
use crate::places::{Places, Row, Tab, TabDrop};
use crate::split_layout::{Side, SplitLayout, environment_of, terminal_of};

pub const PROJECT_TABS_MAX: usize = 12;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TabEntry {
    Session {
        environment_id: String,
        session_id: String,
        title: String,
        /// What the person calls its tab, on this computer only.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        top_level: bool,
        running: bool,
    },
    Terminal {
        environment_id: String,
        terminal_id: String,
        /// What its program calls it.
        title: String,
        /// What the person calls it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
}

pub fn session_tab_key(environment_id: &str, session_id: &str) -> String {
    format!("session:{}", session_key(environment_id, session_id))
}

pub fn terminal_tab_key(environment_id: &str, terminal_id: &str) -> String {
    format!("terminal:{environment_id}/{terminal_id}")
}

impl TabEntry {
    pub fn key(&self) -> String {
        match self {
            TabEntry::Session {
                environment_id,
                session_id,
                ..
            } => session_tab_key(environment_id, session_id),
            TabEntry::Terminal {
                environment_id,
                terminal_id,
                ..
            } => terminal_tab_key(environment_id, terminal_id),
        }
    }

    pub fn environment_id(&self) -> &str {
        match self {
            TabEntry::Session { environment_id, .. } | TabEntry::Terminal { environment_id, .. } => environment_id,
        }
    }

    pub fn label(&self) -> &str {
        match self {
            TabEntry::Session { title, name, .. } | TabEntry::Terminal { title, name, .. } => {
                name.as_deref().unwrap_or(title)
            }
        }
    }

    /// What the person calls it.
    pub fn name(&self) -> Option<&str> {
        match self {
            TabEntry::Session { name, .. } | TabEntry::Terminal { name, .. } => name.as_deref(),
        }
    }

    /// What its program calls it, and what the person does.
    pub(crate) fn names(&mut self) -> (&mut String, &mut Option<String>) {
        match self {
            TabEntry::Session { title, name, .. } | TabEntry::Terminal { title, name, .. } => (title, name),
        }
    }

    /// A running main session keeps its tab.
    pub fn closable(&self) -> bool {
        !matches!(
            self,
            TabEntry::Session {
                top_level: true,
                running: true,
                ..
            }
        )
    }

    fn is_main(&self) -> bool {
        matches!(self, TabEntry::Session { top_level: true, .. })
    }

    /// Takes what is known now; an empty title and a missing name say nothing.
    fn update(&mut self, mut now: TabEntry) {
        let (old_title, old_name) = self.names();
        let (title, name) = now.names();
        if title.is_empty() {
            *title = std::mem::take(old_title);
        }
        *name = name.take().or(old_name.take());
        *self = now;
    }
}

impl Tab for TabEntry {
    fn matches(&self, other: &Self) -> bool {
        self.key() == other.key()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Order {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub arranged: bool,
}

pub type TerminalRow = Row<TabEntry, Order>;
pub type TerminalLayout = Places<TabEntry, Order>;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ProjectTabList {
    pub layout: TerminalLayout,
    pub mru: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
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
    pub project_key: String,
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
    pub project_key: String,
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

    fn choose(&mut self, key: &str) {
        if let Some(at) = self.tabs.iter().position(|tab| tab.key() == key) {
            self.selected = at;
        }
    }

    /// The main sessions come before the others until the person moves a tab. A terminal keeps its place.
    fn tops_first(&mut self) {
        if self.options.arranged {
            return;
        }
        let selected = self.current().map(TabEntry::key);
        let is_session = |entry: &TabEntry| matches!(entry, TabEntry::Session { .. });
        let mut sessions: Vec<TabEntry> = self.tabs.iter().filter(|entry| is_session(entry)).cloned().collect();
        sessions.sort_by_key(|entry| !entry.is_main());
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
    pub fn entry(&self, key: &str) -> Option<&TabEntry> {
        self.entries().chain(&self.away).find(|tab| tab.key() == key)
    }
    pub fn place(&self, key: &str) -> Option<&str> {
        self.layout
            .places
            .iter()
            .find(|(_, row)| row.tabs.iter().any(|tab| tab.key() == key))
            .map(|(id, _)| id.as_str())
    }
    fn is_empty(&self) -> bool {
        self.layout.focused().tabs.is_empty() && self.away.is_empty()
    }
    fn take(&mut self, key: &str) -> Option<TabEntry> {
        let id = self.place(key)?.to_owned();
        let at = self.layout.places[&id].tabs.iter().position(|tab| tab.key() == key)?;
        self.mru.retain(|used| used != key);
        Some(self.layout.take(&id, at))
    }
    fn bring_back(&mut self, key: &str) {
        if let Some(at) = self.away.iter().position(|entry| entry.key() == key) {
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
    fn reveal(&mut self, key: &str) {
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
    pub fn select(&mut self, key: String, target: Option<&str>) {
        let Some(from) = self.place(&key) else { return };
        let row = &self.layout.places[from];
        let visible = row.current().is_some_and(|tab| tab.key() == key);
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
                            *at != row.selected && matches!(tab, TabEntry::Session { .. }) && tab.closable()
                        })
                        .map(|(_, tab)| tab.key())
                })
                .rev()
                .max_by_key(|key| self.mru.iter().position(|used| used == key).unwrap_or(usize::MAX));
            let Some(key) = oldest else { break };
            self.take(&key);
        }
    }
    fn prune(&mut self, project_key: &str, live: &LiveSessions) {
        let active = self.layout.focused().current().map(TabEntry::key);
        // The parent of the selected session, when that session is a helper again.
        let mut nested_under = None;
        let mut stays = |entry: &mut TabEntry| {
            let key = entry.key();
            match entry {
                TabEntry::Session {
                    environment_id,
                    session_id,
                    title,
                    top_level,
                    running,
                    ..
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
                    if now.project_key != project_key || !now.running {
                        return false;
                    }
                    if *top_level && !now.is_top {
                        if active.as_ref() == Some(&key) {
                            let machine = now.parent_environment_id.as_deref().unwrap_or(environment_id);
                            nested_under = now.parent_id.as_ref().map(|parent| session_tab_key(machine, parent));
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
                TabEntry::Terminal {
                    environment_id, title, ..
                } => {
                    let Some(terminals) = &live.terminals else { return true };
                    let Some(now) = terminals.iter().find(|terminal| terminal.key() == key) else {
                        return live.down_environments.contains(environment_id) || live.is_pending(environment_id);
                    };
                    if !now.title.is_empty() {
                        title.clone_from(&now.title);
                    }
                    now.project_key == project_key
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
        for top in live.running_tops().filter(|top| top.project_key == project_key) {
            self.add(top.entry());
        }
        for terminal in live
            .terminals
            .iter()
            .flatten()
            .filter(|terminal| terminal.project_key == project_key)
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
            if let Some(key) = self
                .mru
                .iter()
                .find(|key| row.tabs.iter().any(|tab| tab.key() == **key))
            {
                row.choose(key);
            }
        }
    }
    fn hand_over(&mut self, key: &str, mut to: TabEntry) {
        let new = to.key();
        self.take(&new);
        self.away.retain(|entry| entry.key() != new);
        let entries = self.layout.places.values_mut().flat_map(|row| &mut row.tabs);
        if let Some(old) = entries.chain(&mut self.away).find(|entry| entry.key() == key) {
            *to.names().1 = old.names().1.take();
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
    pub fn key(&self) -> String {
        session_tab_key(&self.environment_id, &self.session_id)
    }

    pub fn entry(&self) -> TabEntry {
        TabEntry::Session {
            environment_id: self.environment_id.clone(),
            session_id: self.session_id.clone(),
            title: self.title.clone(),
            name: None,
            top_level: self.is_top,
            running: self.running,
        }
    }
}

impl LiveTerminal {
    pub fn key(&self) -> String {
        terminal_tab_key(&self.environment_id, &self.terminal_id)
    }

    pub fn entry(&self) -> TabEntry {
        TabEntry::Terminal {
            environment_id: self.environment_id.clone(),
            terminal_id: self.terminal_id.clone(),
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

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTabs {
    pub by_project: BTreeMap<String, ProjectTabList>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredTabs {
    by_project: BTreeMap<String, StoredList>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct StoredList {
    layout: Option<TerminalLayout>,
    entries: Vec<Value>,
    active_key: Option<String>,
    mru: Vec<String>,
    arranged: bool,
    away: Vec<Value>,
}

impl ProjectTabs {
    /// The tabs `serialize` wrote: an entry that cannot be read is left out, and other text gives no tabs.
    pub fn parse(stored: &str) -> ProjectTabs {
        let Ok(stored) = serde_json::from_str::<StoredTabs>(stored) else {
            return ProjectTabs::default();
        };
        let entries = |stored: Vec<Value>| -> Vec<TabEntry> {
            let entries = stored.into_iter();
            entries.filter_map(|entry| serde_json::from_value(entry).ok()).collect()
        };
        let mut by_project = BTreeMap::new();
        for (project_key, stored) in stored.by_project {
            let layout = stored.layout.unwrap_or_else(|| {
                let mut row = TerminalRow {
                    tabs: entries(stored.entries),
                    selected: 0,
                    options: Order {
                        arranged: stored.arranged,
                    },
                };
                if let Some(active) = stored.active_key.as_ref().or(stored.mru.first()) {
                    row.choose(active);
                }
                row.tops_first();
                TerminalLayout::single(row)
            });
            let mut list = ProjectTabList {
                layout,
                mru: stored.mru,
                away: entries(stored.away),
            };
            let open: HashSet<_> = list.entries().map(TabEntry::key).collect();
            list.mru.retain(|key| open.contains(key));
            list.cap(PROJECT_TABS_MAX);
            if !list.is_empty() {
                by_project.insert(project_key, list);
            }
        }
        ProjectTabs { by_project }
    }

    /// Before panels had rows, a tab owned the whole split. Keep its geometry, names and keyboard.
    pub fn restore_splits(&mut self, mut splits: BTreeMap<String, SplitLayout>) {
        for list in self.by_project.values_mut() {
            let mut old = list
                .entries()
                .filter_map(|tab| splits.remove(&tab.key()))
                .filter(SplitLayout::is_split)
                .collect::<Vec<_>>();
            let Some(mut tree) = old.pop() else { continue };
            for other in old {
                let target = tree.focused().to_string();
                tree.take_in(&target, Side::Left, other);
            }
            let mut entries = std::mem::take(&mut list.layout.focused_mut().tabs);
            let selected = list.layout.focused().selected;
            let active = entries.get(selected).map(TabEntry::key);
            let panes: Vec<_> = tree.panes().into_iter().map(|(key, _)| key.to_string()).collect();
            let split_active = active.as_ref().is_some_and(|key| panes.contains(key));
            let mut places = BTreeMap::new();
            for (i, key) in panes.iter().enumerate() {
                let id = i.to_string();
                let mut tab = match entries.iter().position(|tab| tab.key() == *key) {
                    Some(at) => entries.remove(at),
                    None => restored_tab(key),
                };
                if let Some(name) = tree.name(key) {
                    *tab.names().1 = Some(name.to_owned());
                    tree.give_name(key, None);
                }
                tree.rename(key, &id);
                places.insert(
                    id,
                    TerminalRow {
                        tabs: vec![tab],
                        selected: 0,
                        options: Order { arranged: true },
                    },
                );
            }
            let first = places.get_mut("0").unwrap();
            first.tabs.extend(entries);
            if !split_active && let Some(key) = active {
                tree.focus("0");
                first.choose(&key);
            }
            list.layout = Places { tree, places };
        }
    }

    pub fn serialize(&self) -> String {
        serde_json::to_string(self).expect("tabs as JSON")
    }

    /// Opens the session's tab, or selects it when it is open; over `max` the tab used longest ago closes.
    pub fn activate(&mut self, project_key: &str, entry: TabEntry, max: usize) {
        let list = self.by_project.entry(project_key.into()).or_default();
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

    pub fn rename(&mut self, project: &str, key: &str, to: Option<String>) {
        if let Some(list) = self.by_project.get_mut(project)
            && let Some(tab) = list.entries_mut().find(|tab| tab.key() == key)
        {
            *tab.names().1 = to;
        }
    }

    pub fn place(&mut self, project: &str, key: &str, to: usize) {
        let Some(list) = self.by_project.get_mut(project) else {
            return;
        };
        let row = list.layout.focused_mut();
        if let Some(from) = row.tabs.iter().position(|tab| tab.key() == key) {
            let selected = row.active().key();
            let tab = row.tabs.remove(from);
            row.tabs.insert(to.min(row.tabs.len()), tab);
            row.options.arranged = true;
            row.choose(&selected);
        }
    }

    pub fn put_away(&mut self, project: &str, key: &str) {
        if let Some(list) = self.by_project.get_mut(project)
            && let Some(entry) = list.take(key)
        {
            list.away.push(entry);
        }
    }

    /// Puts a tab that was put away back into the row. The selected one stays.
    pub fn bring_back(&mut self, project_key: &str, key: &str) {
        if let Some(list) = self.by_project.get_mut(project_key) {
            list.bring_back(key);
        }
    }

    /// Closes a tab, one that was put away too. When it was the selected one, gives the tab that is selected now.
    pub fn close(&mut self, project_key: &str, key: &str) -> Option<TabEntry> {
        self.remove_matching(project_key, key, true)
    }

    /// Removes a tab unconditionally, such as when its session is archived, one that was put away too. When it was the
    /// selected one, gives the tab that is selected now.
    pub fn remove(&mut self, project_key: &str, key: &str) -> Option<TabEntry> {
        self.remove_matching(project_key, key, false)
    }

    fn remove_matching(&mut self, project_key: &str, key: &str, only_closable: bool) -> Option<TabEntry> {
        let list = self.by_project.get_mut(project_key)?;
        let goes = |entry: &TabEntry| entry.key() == key && (!only_closable || entry.closable());
        list.away.retain(|entry| !goes(entry));
        let shown = list.layout.focused().current().is_some_and(|tab| tab.key() == key);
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
            .filter(|tab| shown && tab.key() != key)?
            .clone();
        list.select(next.key(), None);
        Some(next)
    }

    pub fn previous(&self, project_key: &str) -> Option<&TabEntry> {
        let list = self.by_project.get(project_key)?;
        let active = list.layout.focused().current()?.key();
        list.mru
            .iter()
            .filter(|key| **key != active)
            .find_map(|key| list.entry(key))
            .or_else(|| list.entries().find(|tab| tab.key() != active))
    }

    pub fn last_active(&self, project_key: &str) -> Option<&TabEntry> {
        self.by_project.get(project_key)?.layout.focused().current()
    }

    /// The project in which the session has a tab.
    pub fn project_of(&self, environment_id: &str, session_id: &str) -> Option<&str> {
        let key = session_tab_key(environment_id, session_id);
        self.by_project
            .iter()
            .find(|(_, list)| list.entry(&key).is_some())
            .map(|(project_key, _)| project_key.as_str())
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

fn restored_tab(key: &str) -> TabEntry {
    let environment_id = environment_of(key).unwrap_or_default().to_owned();
    match terminal_of(key) {
        Some(address) => TabEntry::Terminal {
            environment_id,
            terminal_id: address.into(),
            title: "Terminal".into(),
            name: None,
        },
        None => TabEntry::Session {
            environment_id,
            session_id: key.splitn(3, ':').nth(2).unwrap_or_default().into(),
            title: "Session".into(),
            name: None,
            top_level: false,
            running: false,
        },
    }
}

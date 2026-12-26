//! project-tabs.ts: the tabs of each project: its sessions, and the terminals opened in it without a session.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::model::session_key;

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

    /// Whether this pane of the tab can be closed: a running main session keeps its own.
    pub fn closes(&self, pane: &str) -> bool {
        self.closable() || pane != self.key()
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

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTabList {
    pub entries: Vec<TabEntry>,
    pub active_key: Option<String>,
    /// The keys of the tabs, the one used last first.
    pub mru: Vec<String>,
    /// The person moved a tab: the row keeps the order they gave it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub arranged: bool,
    /// The tabs the person put away. What is in them runs on.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub away: Vec<TabEntry>,
}

/// How many tabs of a row are out of sight before and after what shows of it. Tab after tab stands `step` further; the
/// row is `room` wide and scrolled by `offset`. One that shows with its larger half counts as seen.
pub fn out_of_sight(tabs: usize, step: f32, room: f32, offset: f32) -> (usize, usize) {
    let middle = |at: usize| (at as f32 + 0.5) * step - offset;
    let before = (0..tabs).filter(|at| middle(*at) < 0.).count();
    let after = (0..tabs).filter(|at| middle(*at) > room).count();
    (before, after)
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

impl ProjectTabList {
    /// An open tab, or one that was put away.
    pub fn entry(&self, key: &str) -> Option<&TabEntry> {
        self.entries.iter().chain(&self.away).find(|entry| entry.key() == key)
    }

    fn is_empty(&self) -> bool {
        self.entries.is_empty() && self.away.is_empty()
    }

    /// The main sessions come before the others until the person moves a tab. A terminal keeps its place.
    fn tops_first(&mut self) {
        if self.arranged {
            return;
        }
        let is_session = |entry: &TabEntry| matches!(entry, TabEntry::Session { .. });
        let mut sessions: Vec<TabEntry> = self.entries.iter().filter(|entry| is_session(entry)).cloned().collect();
        sessions.sort_by_key(|entry| !entry.is_main());
        let places = self.entries.iter_mut().filter(|entry| is_session(entry));
        places.zip(sessions).for_each(|(place, session)| *place = session);
    }

    /// Puts a tab that was put away back into the row.
    fn bring_back(&mut self, key: &str) {
        if let Some(at) = self.away.iter().position(|entry| entry.key() == key) {
            let entry = self.away.remove(at);
            self.entries.push(entry);
            self.tops_first();
        }
    }

    fn add(&mut self, entry: TabEntry) {
        if self.entry(&entry.key()).is_none() {
            self.entries.push(entry);
        }
    }

    fn select(&mut self, key: String) {
        self.mru.retain(|used| *used != key);
        self.mru.insert(0, key.clone());
        self.active_key = Some(key);
    }

    /// Closes the tabs used longest ago until `max` are left; `keep`, the running main sessions and the terminals stay.
    fn cap(&mut self, keep: Option<&str>, max: usize) {
        while self.entries.len() > max.max(1) {
            let last_used = |entry: &TabEntry| {
                let key = entry.key();
                self.mru.iter().position(|used| *used == key).unwrap_or(usize::MAX)
            };
            let oldest = self
                .entries
                .iter()
                .enumerate()
                .filter(|(_, entry)| {
                    matches!(entry, TabEntry::Session { .. }) && entry.closable() && Some(entry.key().as_str()) != keep
                })
                .rev()
                .max_by_key(|(_, entry)| last_used(entry))
                .map(|(at, _)| at);
            let Some(oldest) = oldest else { break };
            self.entries.remove(oldest);
        }
        let open: HashSet<String> = self.entries.iter().map(TabEntry::key).collect();
        self.mru.retain(|key| open.contains(key));
    }

    fn prune(&mut self, project_key: &str, live: &LiveSessions) {
        let active = self.active_key.take();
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
        self.entries.retain_mut(&mut stays);
        self.away.retain_mut(&mut stays);
        for top in live.running_tops().filter(|top| top.project_key == project_key) {
            self.add(top.entry());
        }
        let terminals = live.terminals.iter().flatten();
        for terminal in terminals.filter(|terminal| terminal.project_key == project_key) {
            self.add(terminal.entry());
        }
        self.tops_first();
        let open: Vec<String> = self.entries.iter().map(TabEntry::key).collect();
        self.mru.retain(|key| open.contains(key));
        self.active_key = [nested_under, active]
            .into_iter()
            .flatten()
            .find(|key| open.contains(key))
            .or_else(|| self.mru.first().or(open.first()).cloned());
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

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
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
        let entries = |stored: Vec<Value>| {
            let entries = stored.into_iter();
            entries.filter_map(|entry| serde_json::from_value(entry).ok()).collect()
        };
        let mut by_project = BTreeMap::new();
        for (project_key, stored) in stored.by_project {
            let mut list = ProjectTabList {
                entries: entries(stored.entries),
                active_key: None,
                mru: stored.mru,
                arranged: stored.arranged,
                away: entries(stored.away),
            };
            list.tops_first();
            list.cap(stored.active_key.as_deref(), PROJECT_TABS_MAX);
            list.active_key = stored
                .active_key
                .filter(|key| list.entry(key).is_some())
                .or_else(|| list.mru.first().cloned());
            if !list.is_empty() {
                by_project.insert(project_key, list);
            }
        }
        ProjectTabs { by_project }
    }

    pub fn serialize(&self) -> String {
        serde_json::to_string(self).expect("tabs as JSON")
    }

    /// Opens the session's tab, or selects it when it is open; over `max` the tab used longest ago closes.
    pub fn activate(&mut self, project_key: &str, entry: TabEntry, max: usize) {
        let list = self.by_project.entry(project_key.into()).or_default();
        let key = entry.key();
        list.bring_back(&key);
        match list.entries.iter_mut().find(|open| open.key() == key) {
            Some(open) => open.update(entry),
            None => list.entries.push(entry),
        }
        list.tops_first();
        list.select(key.clone());
        list.cap(Some(&key), max);
    }

    /// Gives a tab the person's name for it; None takes it back.
    pub fn rename(&mut self, project_key: &str, key: &str, to: Option<String>) {
        let list = self.by_project.get_mut(project_key);
        let entries = list.into_iter().flat_map(|list| &mut list.entries);
        for entry in entries.filter(|entry| entry.key() == key) {
            entry.names().1.clone_from(&to);
        }
    }

    /// Moves a tab to this place in the row, from 0.
    pub fn place(&mut self, project_key: &str, key: &str, to: usize) {
        let Some(list) = self.by_project.get_mut(project_key) else {
            return;
        };
        if let Some(from) = list.entries.iter().position(|entry| entry.key() == key) {
            let entry = list.entries.remove(from);
            list.entries.insert(to.min(list.entries.len()), entry);
            list.arranged = true;
        }
    }

    /// Takes a tab out of the row; what is in it runs on. When it was the selected one, the tab that takes its place is.
    pub fn put_away(&mut self, project_key: &str, key: &str) {
        let Some(list) = self.by_project.get_mut(project_key) else {
            return;
        };
        let Some(at) = list.entries.iter().position(|entry| entry.key() == key) else {
            return;
        };
        let entry = list.entries.remove(at);
        list.away.push(entry);
        list.mru.retain(|used| used != key);
        if list.active_key.as_deref() == Some(key) {
            list.active_key = None;
            if let Some(next) = list.entries.get(at).or(list.entries.last()).map(TabEntry::key) {
                list.select(next);
            }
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
        let Some(at) = list.entries.iter().position(goes) else {
            if list.is_empty() {
                self.by_project.remove(project_key);
            }
            return None;
        };
        list.entries.remove(at);
        list.mru.retain(|used| used != key);
        let Some(next) = list.entries.get(at).or(list.entries.last()).cloned() else {
            list.active_key = None;
            if list.is_empty() {
                self.by_project.remove(project_key);
            }
            return None;
        };
        if list.active_key.as_deref() != Some(key) {
            return None;
        }
        list.select(next.key());
        Some(next)
    }

    /// The tab used last before the selected one.
    pub fn previous(&self, project_key: &str) -> Option<&TabEntry> {
        let list = self.by_project.get(project_key)?;
        let selected = |key: &str| list.active_key.as_deref() == Some(key);
        list.mru
            .iter()
            .filter(|key| !selected(key))
            .find_map(|key| list.entry(key))
            .or_else(|| list.entries.iter().find(|entry| !selected(&entry.key())))
    }

    /// The tab a project opens on.
    pub fn last_active(&self, project_key: &str) -> Option<&TabEntry> {
        let list = self.by_project.get(project_key)?;
        list.active_key
            .iter()
            .chain(&list.mru)
            .find_map(|key| list.entry(key))
            .or(list.entries.first())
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

//! The inventory of a project. Where a row is shown and what it stands beside belong to the sidebar and splits.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::identity::{ProjectKey, RowId};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabEntry {
    pub row: RowId,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub top_level: bool,
    #[serde(skip)]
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
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Inventory {
    #[serde(with = "crate::identity::by_project")]
    pub by_project: BTreeMap<ProjectKey, Entries>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Entries {
    pub rows: Vec<TabEntry>,
    pub recent: Vec<RowId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub away: Vec<TabEntry>,
}

impl Entries {
    pub fn entries(&self) -> impl Iterator<Item = &TabEntry> {
        self.rows.iter()
    }
    pub fn entry(&self, key: &RowId) -> Option<&TabEntry> {
        self.entries().chain(&self.away).find(|entry| &entry.row == key)
    }

    fn selected(&self) -> Option<&TabEntry> {
        self.recent
            .first()
            .and_then(|key| self.entry(key))
            .or_else(|| self.rows.first())
    }

    pub fn select(&mut self, key: RowId) {
        self.recent.retain(|other| *other != key);
        self.recent.insert(0, key);
    }

    fn add(&mut self, entry: TabEntry) {
        if entry.top_level
            && let Some(at) = self
                .rows
                .iter()
                .position(|tab| !tab.top_level && tab.row.session_ids().is_some())
        {
            self.rows.insert(at, entry);
        } else {
            self.rows.push(entry);
        }
    }

    fn bring_back(&mut self, key: &RowId) {
        if let Some(at) = self.away.iter().position(|entry| &entry.row == key) {
            let entry = self.away.remove(at);
            self.add(entry);
        }
    }

    fn take(&mut self, key: &RowId) -> Option<TabEntry> {
        self.recent.retain(|used| used != key);
        let at = self.rows.iter().position(|entry| &entry.row == key)?;
        Some(self.rows.remove(at))
    }

    fn hand_over(&mut self, from: &RowId, mut to: TabEntry) {
        let new = to.key();
        self.take(&new);
        self.away.retain(|tab| tab.row != new);
        if let Some(old) = self
            .rows
            .iter_mut()
            .chain(&mut self.away)
            .find(|entry| &entry.row == from)
        {
            to.name = old.name.take();
            *old = to;
        }
        for used in &mut self.recent {
            if used == from {
                used.clone_from(&new);
            }
        }
    }

    fn follow(&mut self, project: &ProjectKey, live: &LiveSessions, changes: &mut Vec<Change>) {
        let active = self.selected().map(TabEntry::key);
        let mut parent = None;
        let mut stays = |tab: &mut TabEntry| {
            let on = tab.environment_id();
            if live.down_environments.contains(on) {
                tab.running = false;
                return true;
            }
            match &tab.row {
                RowId::Session { session_id, .. } => {
                    let Some(now) = live
                        .sessions
                        .iter()
                        .find(|s| s.environment_id == on && s.session_id == *session_id)
                    else {
                        // Only the archive decision after both lists have arrived may remove this session.
                        tab.running &= live.is_pending(on);
                        return true;
                    };
                    if &now.project_key != project {
                        return false;
                    }
                    if tab.top_level && !now.is_top {
                        if active.as_ref() == Some(&tab.row) {
                            let machine = now.parent_environment_id.as_deref().unwrap_or(on);
                            parent = now.parent_id.as_ref().map(|id| RowId::session(machine, id));
                        }
                        return false;
                    }
                    if !now.title.is_empty() {
                        tab.title.clone_from(&now.title);
                    }
                    tab.top_level = now.is_top;
                    tab.running = now.running;
                }
                RowId::Terminal { terminal_id, .. } => {
                    let Some(terminals) = &live.terminals else { return true };
                    let Some(now) = terminals
                        .iter()
                        .find(|t| t.environment_id == on && t.terminal_id == *terminal_id)
                    else {
                        return live.is_pending(on);
                    };
                    if !now.title.is_empty() {
                        tab.title.clone_from(&now.title);
                    }
                    tab.running = true;
                    return &now.project_key == project;
                }
            }
            true
        };
        let mut keep = |tab: &mut TabEntry| {
            if stays(tab) {
                return true;
            }
            self.recent.retain(|row| *row != tab.row);
            changes.push(Change::Gone(project.clone(), tab.key()));
            false
        };
        self.rows.retain_mut(&mut keep);
        self.away.retain_mut(keep);
        for top in live
            .sessions
            .iter()
            .filter(|s| s.is_top && &s.project_key == project && !live.down_environments.contains(&s.environment_id))
        {
            if self.entry(&top.key()).is_none() {
                self.add(top.entry());
            }
        }
        for terminal in live.terminals.iter().flatten().filter(|t| &t.project_key == project) {
            let key = terminal.key();
            match &terminal.session_id {
                None if self.entry(&key).is_none() => self.add(terminal.entry()),
                Some(id) if self.entry(&key).is_some() => {
                    if let Some(now) = live
                        .sessions
                        .iter()
                        .find(|s| s.running && s.environment_id == terminal.environment_id && s.session_id == *id)
                    {
                        self.hand_over(&key, now.entry());
                        changes.push(Change::HandOver(key, now.key()));
                    }
                }
                _ => {}
            }
        }
        if let Some(parent) = parent
            && self.rows.iter().any(|entry| entry.row == parent)
        {
            self.select(parent);
        }
    }
}

/// Changes of identity to follow in the sidebar, the current page and the split that owns a row.
pub enum Change {
    Gone(ProjectKey, RowId),
    HandOver(RowId, RowId),
}

impl Inventory {
    pub fn activate(&mut self, project: &ProjectKey, entry: TabEntry) {
        let list = self.by_project.entry(project.clone()).or_default();
        let key = entry.key();
        list.bring_back(&key);
        if let Some(old) = list.rows.iter_mut().find(|tab| tab.row == key) {
            old.update(entry);
        } else {
            list.add(entry);
        }
        list.select(key);
    }

    pub fn rename(&mut self, project: &ProjectKey, key: &RowId, name: Option<String>) {
        if let Some(list) = self.by_project.get_mut(project)
            && let Some(tab) = list.rows.iter_mut().find(|entry| &entry.row == key)
        {
            tab.name = name;
        }
    }

    pub fn put_away(&mut self, project: &ProjectKey, key: &RowId) {
        if let Some(list) = self.by_project.get_mut(project)
            && let Some(entry) = list.take(key)
        {
            list.away.push(entry);
        }
    }
    pub fn bring_back(&mut self, project: &ProjectKey, key: &RowId) {
        if let Some(list) = self.by_project.get_mut(project) {
            list.bring_back(key);
        }
    }

    pub fn close(&mut self, project: &ProjectKey, key: &RowId) -> Option<TabEntry> {
        if !self.by_project.get(project)?.entry(key)?.closable() {
            return None;
        }
        self.remove(project, key)
    }

    pub fn remove(&mut self, project: &ProjectKey, key: &RowId) -> Option<TabEntry> {
        let list = self.by_project.get_mut(project)?;
        let selected = list.selected().is_some_and(|entry| &entry.row == key);
        list.away.retain(|entry| &entry.row != key);
        list.take(key);
        if list.rows.is_empty() && list.away.is_empty() {
            self.by_project.remove(project);
            return None;
        }
        list.selected().filter(|_| selected).cloned()
    }

    pub fn previous(&self, project: &ProjectKey) -> Option<&TabEntry> {
        let list = self.by_project.get(project)?;
        let active = &list.selected()?.row;
        list.recent
            .iter()
            .find(|id| *id != active)
            .and_then(|id| list.entry(id))
            .or_else(|| list.entries().find(|tab| &tab.row != active))
    }
    pub fn last_active(&self, project: &ProjectKey) -> Option<&TabEntry> {
        self.by_project.get(project)?.selected()
    }

    pub fn find(&self, row: &RowId) -> Option<(&ProjectKey, &TabEntry)> {
        self.by_project
            .iter()
            .find_map(|(project, list)| Some((project, list.entry(row)?)))
    }

    pub fn prune(&mut self, live: &LiveSessions) -> Vec<Change> {
        let terminals = live.terminals.iter().flatten().map(|terminal| &terminal.project_key);
        for project in live
            .sessions
            .iter()
            .filter(|s| s.is_top)
            .map(|s| &s.project_key)
            .chain(terminals)
        {
            self.by_project.entry(project.clone()).or_default();
        }
        let mut changes = vec![];
        self.by_project.retain(|project, list| {
            list.follow(project, live, &mut changes);
            !list.rows.is_empty() || !list.away.is_empty()
        });
        changes
    }
}

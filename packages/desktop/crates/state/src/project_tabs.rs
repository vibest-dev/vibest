//! The inventory of a project. Where a row is shown and what it stands beside belong to the sidebar and splits.

use std::collections::{BTreeMap, HashMap, HashSet};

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
    pub away: bool,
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

    pub fn in_sidebar(&self) -> bool {
        !self.away && self.has_row()
    }

    /// Whether it can stand in the sidebar.
    pub fn has_row(&self) -> bool {
        self.top_level || self.row.address().is_some()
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
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiveSession {
    pub environment_id: String,
    pub session_id: String,
    pub project_key: ProjectKey,
    pub title: String,
    pub is_top: bool,
    pub running: bool,
    /// Whether an agent below it runs.
    pub has_agents: bool,
    pub parent_id: Option<String>,
    /// The machine of the parent, when it is another one.
    pub parent_environment_id: Option<String>,
}

/// A terminal of a project, as its core lists it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiveTerminal {
    pub environment_id: String,
    pub project_key: ProjectKey,
    pub terminal_id: String,
    pub title: String,
    /// The session that was started in it.
    pub session_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LiveSessions {
    /// Those that began first come first.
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
            away: false,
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
            away: false,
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
}

impl Entries {
    pub fn entries(&self) -> impl Iterator<Item = &TabEntry> {
        self.rows.iter().filter(|tab| !tab.away)
    }
    pub fn entry(&self, key: &RowId) -> Option<&TabEntry> {
        self.rows.iter().find(|entry| &entry.row == key)
    }

    fn selected(&self) -> Option<&TabEntry> {
        self.recent
            .first()
            .and_then(|key| self.entry(key))
            .filter(|tab| !tab.away)
            .or_else(|| self.entries().find(|tab| tab.in_sidebar()))
    }

    pub fn select(&mut self, key: RowId) {
        self.recent.retain(|other| *other != key);
        self.recent.insert(0, key);
    }

    /// A conversation comes after the last one, before the terminals. Agents of others can stand between them.
    fn add(&mut self, entry: TabEntry) {
        let last = self.rows.iter().rposition(|tab| tab.top_level);
        let at = match entry.top_level {
            true => last.map_or(0, |last| last + 1),
            false => self.rows.len(),
        };
        self.rows.insert(at, entry);
    }

    /// Puts a new row before the first one that began later.
    fn place(&mut self, entry: TabEntry, is_later: impl Fn(&TabEntry) -> bool) {
        match self.rows.iter().position(is_later) {
            Some(before) => self.rows.insert(before, entry),
            None => self.add(entry),
        }
    }

    fn take(&mut self, key: &RowId) {
        self.recent.retain(|used| used != key);
        self.rows.retain(|entry| &entry.row != key);
    }

    fn hand_over(&mut self, from: &RowId, mut to: TabEntry) {
        let new = to.key();
        self.take(&new);
        if let Some(old) = self.rows.iter_mut().find(|entry| &entry.row == from) {
            to.name = old.name.take();
            to.away = old.away;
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
                    // A remote starter may arrive later. Its helper keeps the same pane.
                    if tab.top_level && !now.is_top && active.as_ref() == Some(&tab.row) {
                        let machine = now.parent_environment_id.as_deref().unwrap_or(on);
                        parent = now.parent_id.as_ref().map(|id| RowId::session(machine, id));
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
        let keep = |tab: &mut TabEntry| {
            if stays(tab) {
                return true;
            }
            self.recent.retain(|row| *row != tab.row);
            changes.push(Change::Gone(project.clone(), tab.key()));
            false
        };
        self.rows.retain_mut(keep);
        let tops = live.sessions.iter().filter(|s| s.is_top && &s.project_key == project);
        let order: HashMap<RowId, usize> = tops.clone().map(LiveSession::key).zip(0..).collect();
        for (at, top) in tops.enumerate() {
            let entry = top.entry();
            // One that had ended gets a row once an agent below it runs, whenever the machine of that one is read.
            let may_come = !live.down_environments.contains(&top.environment_id) && (top.running || top.has_agents);
            if !may_come || self.entry(&entry.row).is_some() {
                continue;
            }
            // One that began earlier can be read later.
            let is_later = |tab: &TabEntry| order.get(&tab.row).is_some_and(|other| *other > at);
            self.place(entry, is_later);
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
            && self.entries().any(|entry| entry.row == parent)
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
    pub fn place(&mut self, project: &ProjectKey, entry: TabEntry, is_later: impl Fn(&TabEntry) -> bool) {
        let list = self.by_project.entry(project.clone()).or_default();
        list.place(entry, is_later);
    }

    pub fn activate(&mut self, project: &ProjectKey, mut entry: TabEntry) {
        let list = self.by_project.entry(project.clone()).or_default();
        let key = entry.key();
        entry.away = false;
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
            && let Some(entry) = list.rows.iter_mut().find(|entry| &entry.row == key)
        {
            entry.away = true;
            list.recent.retain(|row| row != key);
        }
    }

    pub fn bring_back(&mut self, project: &ProjectKey, key: &RowId) {
        if let Some(list) = self.by_project.get_mut(project)
            && let Some(entry) = list.rows.iter_mut().find(|entry| &entry.row == key)
        {
            entry.away = false;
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
        list.take(key);
        if list.rows.is_empty() {
            self.by_project.remove(project);
            return None;
        }
        list.selected().filter(|_| selected).cloned()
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
            !list.rows.is_empty()
        });
        changes
    }
}

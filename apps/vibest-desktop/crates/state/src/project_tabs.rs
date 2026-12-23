//! project-tabs.ts: the session tabs of each project.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::model::session_key;

pub const PROJECT_TABS_MAX: usize = 12;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename = "session", rename_all = "camelCase")]
pub struct TabEntry {
    pub environment_id: String,
    pub session_id: String,
    pub title: String,
    pub top_level: bool,
    pub running: bool,
}

pub fn session_tab_key(environment_id: &str, session_id: &str) -> String {
    format!("session:{}", session_key(environment_id, session_id))
}

impl TabEntry {
    pub fn key(&self) -> String {
        session_tab_key(&self.environment_id, &self.session_id)
    }

    /// A running main session keeps its tab.
    pub fn closable(&self) -> bool {
        !(self.top_level && self.running)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTabList {
    pub entries: Vec<TabEntry>,
    pub active_key: Option<String>,
    /// The keys of the tabs, the one used last first.
    pub mru: Vec<String>,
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
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSessions {
    pub sessions: Vec<LiveSession>,
    /// The machines that are still being read; None while the client is not connected.
    pub pending_environments: Option<HashSet<String>>,
    pub down_environments: HashSet<String>,
}

fn tops_first(entries: &mut [TabEntry]) {
    entries.sort_by_key(|entry| !entry.top_level);
}

impl ProjectTabList {
    fn entry(&self, key: &str) -> Option<&TabEntry> {
        self.entries.iter().find(|entry| entry.key() == key)
    }

    fn select(&mut self, key: String) {
        self.mru.retain(|used| *used != key);
        self.mru.insert(0, key.clone());
        self.active_key = Some(key);
    }

    /// Closes the tabs used longest ago until `max` are left; `keep` and the running main sessions stay.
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
                .filter(|(_, entry)| entry.closable() && Some(entry.key().as_str()) != keep)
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
        self.entries.retain_mut(|entry| {
            if live.down_environments.contains(&entry.environment_id) {
                entry.running = false;
                return true;
            }
            let Some(now) = live
                .sessions
                .iter()
                .find(|s| s.environment_id == entry.environment_id && s.session_id == entry.session_id)
            else {
                return live
                    .pending_environments
                    .as_ref()
                    .is_none_or(|pending| pending.contains(&entry.environment_id));
            };
            if now.project_key != project_key || !now.running {
                return false;
            }
            if entry.top_level && !now.is_top {
                if active.as_ref() == Some(&entry.key()) {
                    nested_under = now
                        .parent_id
                        .as_ref()
                        .map(|parent| session_tab_key(&entry.environment_id, parent));
                }
                return false;
            }
            if !now.title.is_empty() {
                entry.title.clone_from(&now.title);
            }
            entry.top_level = now.is_top;
            entry.running = true;
            true
        });
        for top in live.running_tops().filter(|top| top.project_key == project_key) {
            if self
                .entry(&session_tab_key(&top.environment_id, &top.session_id))
                .is_none()
            {
                self.entries.push(TabEntry {
                    environment_id: top.environment_id.clone(),
                    session_id: top.session_id.clone(),
                    title: top.title.clone(),
                    top_level: true,
                    running: true,
                });
            }
        }
        tops_first(&mut self.entries);
        let open: Vec<String> = self.entries.iter().map(TabEntry::key).collect();
        self.mru.retain(|key| open.contains(key));
        self.active_key = [nested_under, active]
            .into_iter()
            .flatten()
            .find(|key| open.contains(key))
            .or_else(|| self.mru.first().or(open.first()).cloned());
    }
}

impl LiveSessions {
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
}

impl ProjectTabs {
    /// The tabs `serialize` wrote: an entry that cannot be read is left out, and other text gives no tabs.
    pub fn parse(stored: &str) -> ProjectTabs {
        let Ok(stored) = serde_json::from_str::<StoredTabs>(stored) else {
            return ProjectTabs::default();
        };
        let mut by_project = BTreeMap::new();
        for (project_key, stored) in stored.by_project {
            let mut list = ProjectTabList {
                entries: stored
                    .entries
                    .into_iter()
                    .filter_map(|entry| serde_json::from_value(entry).ok())
                    .collect(),
                active_key: None,
                mru: stored.mru,
            };
            tops_first(&mut list.entries);
            list.cap(stored.active_key.as_deref(), PROJECT_TABS_MAX);
            list.active_key = stored
                .active_key
                .filter(|key| list.entry(key).is_some())
                .or_else(|| list.mru.first().cloned());
            if !list.entries.is_empty() {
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
        match list.entries.iter_mut().find(|open| open.key() == key) {
            Some(open) if entry.title.is_empty() => {
                *open = TabEntry {
                    title: std::mem::take(&mut open.title),
                    ..entry
                }
            }
            Some(open) => *open = entry,
            None => list.entries.push(entry),
        }
        tops_first(&mut list.entries);
        list.select(key.clone());
        list.cap(Some(&key), max);
    }

    /// Closes a tab. When it was the selected one, gives the tab that is selected now.
    pub fn close(&mut self, project_key: &str, key: &str) -> Option<TabEntry> {
        let list = self.by_project.get_mut(project_key)?;
        let at = list
            .entries
            .iter()
            .position(|entry| entry.key() == key && entry.closable())?;
        list.entries.remove(at);
        list.mru.retain(|used| used != key);
        let Some(next) = list.entries.get(at).or(list.entries.last()).cloned() else {
            self.by_project.remove(project_key);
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

    /// The tab Cmd-1 to Cmd-9 select; the first is 1.
    pub fn at(&self, project_key: &str, number: usize) -> Option<&TabEntry> {
        self.by_project.get(project_key)?.entries.get(number.checked_sub(1)?)
    }

    /// The project in which the session has a tab.
    pub fn project_of(&self, environment_id: &str, session_id: &str) -> Option<&str> {
        let key = session_tab_key(environment_id, session_id);
        self.by_project
            .iter()
            .find(|(_, list)| list.entry(&key).is_some())
            .map(|(project_key, _)| project_key.as_str())
    }

    /// Makes the tabs follow the sessions: every running main session has one, a session that ended loses its tab.
    pub fn prune(&mut self, live: &LiveSessions) {
        for top in live.running_tops() {
            self.by_project.entry(top.project_key.clone()).or_default();
        }
        self.by_project.retain(|project_key, list| {
            list.prune(project_key, live);
            !list.entries.is_empty()
        });
    }
}

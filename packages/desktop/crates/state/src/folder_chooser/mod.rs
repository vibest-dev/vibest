//! Pure state and decisions for the "Add project" folder chooser window.

mod paths;
mod query;
#[cfg(test)]
mod tests;

pub use paths::*;

use std::collections::{BTreeSet, HashMap, HashSet};

use vibest_api::types::{EnvironmentInfoKind, EnvironmentInfoStatus};
use vibest_api::{DirectoryEntry, DirectoryPage, Older};

use crate::model::{HERE, HERE_WITHIN, Watched, environment_place, is_connected};

/// Maximum single-child folders opened automatically in one press or Right arrow.
const SINGLE_CHILD_LIMIT: u8 = 20;
/// Maximum likely repositories shown above the tree.
const MAX_LIKELY: usize = 4;
/// Maximum suggested clone destinations shown above the tree.
const MAX_DESTS: usize = 3;

/// One computer offered at the top right of the chooser.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostOption {
    pub environment_id: String,
    pub label: String,
    pub is_local: bool,
    pub kind: EnvironmentInfoKind,
    /// `None` when connected and selectable; short reason otherwise.
    pub offline: Option<&'static str>,
}

impl HostOption {
    /// Phrase used inside a sentence ("this Mac" / "this computer" / "devbox").
    pub fn within_sentence(&self) -> &str {
        if self.is_local { HERE_WITHIN } else { &self.label }
    }
}

/// Orders computers for the chooser menu: this computer first, then the others that can be reached,
/// then the rest, each group by name.
pub fn sort_hosts(hosts: &mut [HostOption]) {
    hosts.sort_by(|a, b| {
        let group = |host: &HostOption| {
            if host.is_local {
                0
            } else if host.offline.is_none() {
                1
            } else {
                2
            }
        };
        group(a)
            .cmp(&group(b))
            .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
            .then_with(|| a.label.cmp(&b.label))
            .then_with(|| a.environment_id.cmp(&b.environment_id))
    });
}

/// Every computer known to vibestd: this computer first, then reachable ones, then the rest, each by name.
pub fn hosts(state: &Watched, kind_of: impl Fn(&str) -> EnvironmentInfoKind) -> Vec<HostOption> {
    let mut out = vec![];
    if let Some(local_id) = state.local_environment_id.as_deref() {
        out.push(HostOption {
            environment_id: local_id.into(),
            label: HERE.into(),
            is_local: true,
            kind: kind_of(local_id),
            offline: None,
        });
    }
    for env in &state.environments {
        let id = env.environment_id.as_str();
        if state.local_environment_id.as_deref() == Some(id) {
            continue;
        }
        let place = environment_place(state, id);
        let offline = match env.status {
            EnvironmentInfoStatus::Connected => None,
            EnvironmentInfoStatus::Connecting => Some("Connecting…"),
            EnvironmentInfoStatus::NeedsLogin => Some("Needs a login"),
            EnvironmentInfoStatus::NeedsUpgrade => Some("Runs another vibest version"),
            EnvironmentInfoStatus::Unreachable => Some("Cannot be reached"),
        };
        out.push(HostOption {
            environment_id: id.into(),
            label: place.label.unwrap_or_else(|| env.name.to_string()),
            is_local: false,
            kind: kind_of(id),
            offline,
        });
    }
    sort_hosts(&mut out);
    out
}

/// Whether `host_id` is currently connected (local is always considered connected once known).
pub fn is_host_connected(state: &Watched, environment_id: &str) -> bool {
    if state.local_environment_id.as_deref() == Some(environment_id) {
        return true;
    }
    state
        .environments
        .iter()
        .find(|env| env.environment_id.as_str() == environment_id)
        .is_some_and(is_connected)
}

/// What the single input field is doing right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InputKind {
    Pick,
    Dir,
    Find,
    Url,
}

/// What we know of one directory on a computer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DirState {
    Loading { slow: bool },
    Loaded(Vec<DirectoryEntry>),
    Unreadable,
    NotFound,
    Failed(String),
}

/// What we know of `GET /api/project/suggestion` on a computer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum SuggestionsState {
    #[default]
    Loading,
    Loaded(Vec<String>),
    Unsupported,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowKind {
    Likely,
    CloneDest,
    Tree,
    Match,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowMark {
    None,
    Repository,
    Project,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FolderNote {
    Empty,
    Reading,
    Unreadable,
    Error(String),
}

/// One selectable row shown in the chooser's list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub key: String,
    pub path: String,
    pub name: String,
    pub sub: Option<String>,
    pub kind: RowKind,
    pub depth: u32,
    /// `Some(open)` for expandable folders; `None` for repositories, projects, likely rows, destinations, and matches.
    pub expanded: Option<bool>,
    pub mark: RowMark,
}

impl Row {
    pub fn is_leaf_action(&self) -> bool {
        matches!(self.kind, RowKind::Likely | RowKind::CloneDest) || self.mark != RowMark::None
    }
}

/// One line inside the tree section: either a selectable row or an inline folder note.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TreeLine {
    Row(Row),
    Note { key: String, depth: u32, note: FolderNote },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ActionVerb {
    Add,
    Open,
    Clone,
}

impl ActionVerb {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Add => "Add",
            Self::Open => "Open",
            Self::Clone => "Clone",
        }
    }
}

/// Destination for submitting the chooser action.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ActionTarget {
    /// A specific folder path on the chosen computer.
    Dir(String),
    /// Server default clone destination (`directory: None` in `project.clone`).
    DefaultClone,
}

/// What the status line and primary button show for the currently marked row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Action {
    pub path: String,
    pub target: Option<ActionTarget>,
    pub verb: ActionVerb,
    pub name: String,
    pub primary: bool,
    pub enter_acts: bool,
    pub note: Option<String>,
    pub refused: bool,
}

/// Single-pass snapshot of the chooser's visible sections and current action.
#[derive(Clone, Debug)]
pub struct ChooserList {
    pub kind: InputKind,
    pub shows_near: bool,
    pub near: Vec<Row>,
    pub tree: Vec<TreeLine>,
    pub matches: Vec<Row>,
    pub action: Option<Action>,
}

/// What network calls a state transition needs.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FetchPlan {
    pub suggestions: bool,
    pub home: bool,
    pub dirs: Vec<String>,
}

/// Cached state for one computer while the chooser is open.
#[derive(Clone, Debug, Default)]
pub struct HostCache {
    pub user_home: Option<String>,
    pub dirs: HashMap<String, DirState>,
    pub open: BTreeSet<String>,
    pub dots: HashSet<String>,
    pub suggestions: SuggestionsState,
    /// The Vibest that does not know `fs.directory.list` yet.
    pub too_old: Option<Older>,
    pub initialized: bool,
}

/// Pure state of the Add project chooser across computers.
#[derive(Clone, Debug, Default)]
pub struct ChooserState {
    pub host_id: String,
    pub host_label: String,
    pub is_local: bool,
    pub force_url: bool,
    pub mark: Option<String>,
    pub say: Option<String>,
    follow_single: Option<(String, u8)>,
    pub caches: HashMap<String, HostCache>,
}

impl ChooserState {
    pub fn kind(&self, text: &str) -> InputKind {
        let trimmed = text.trim();
        if self.force_url || is_git_url(text) {
            InputKind::Url
        } else if trimmed == "~" || trimmed.starts_with("~/") || trimmed.starts_with('/') {
            InputKind::Dir
        } else if !trimmed.is_empty() {
            InputKind::Find
        } else {
            InputKind::Pick
        }
    }

    pub fn cache(&self) -> Option<&HostCache> {
        self.caches.get(&self.host_id)
    }

    pub fn home(&self) -> Option<&str> {
        self.cache().and_then(|c| c.user_home.as_deref())
    }

    pub fn there(&self) -> &str {
        if self.is_local { HERE_WITHIN } else { &self.host_label }
    }

    /// Whether the chosen computer is this Mac.
    pub fn is_local_mac(&self) -> bool {
        self.is_local && cfg!(target_os = "macos")
    }

    /// Which Vibest does not know `fs.directory.list` for the chosen computer, if any.
    pub fn browse_unsupported(&self) -> Option<Older> {
        self.cache()?.too_old
    }

    /// Quiet line shown in place of the tree when Vibest on this or the chosen computer cannot list folders yet.
    pub fn browse_unsupported_note(&self) -> Option<String> {
        let too_old = self.browse_unsupported()?;
        let machine = match too_old {
            Older::Here => HERE_WITHIN,
            Older::There => self.there(),
        };
        Some(format!("Update Vibest on {machine} to browse its folders."))
    }

    /// Records that `host_id` cannot list folders because `older` Vibest does not know `fs.directory.list`.
    pub fn on_browse_unsupported(&mut self, host_id: &str, older: Older, local_home: Option<&str>) {
        let entry = self.caches.entry(host_id.into()).or_default();
        entry.too_old = Some(older);
        entry.suggestions = SuggestionsState::Unsupported;
        entry.initialized = true;
        if entry.user_home.is_none()
            && let Some(home) = local_home.filter(|h| !h.is_empty())
        {
            entry.user_home = Some(normalize_path(home));
        }
    }

    /// Fallback action for a typed path or Git URL when folder browsing is unavailable.
    fn direct_action(&self, text: &str, kind: InputKind, projects: &HashSet<String>) -> Option<Action> {
        let trimmed = text.trim();
        match kind {
            InputKind::Url => {
                let name = repo_name_from_url(trimmed)?;
                Some(Action {
                    path: String::new(),
                    target: Some(ActionTarget::DefaultClone),
                    verb: ActionVerb::Clone,
                    name,
                    primary: true,
                    enter_acts: true,
                    note: None,
                    refused: false,
                })
            }
            InputKind::Dir => {
                let home = self.home();
                let resolved = if trimmed == "~" {
                    home.map(normalize_path)
                } else if let Some(rest) = trimmed.strip_prefix("~/") {
                    home.map(|h| {
                        if rest.is_empty() {
                            normalize_path(h)
                        } else {
                            normalize_path(&join_path(h, rest))
                        }
                    })
                } else {
                    Some(normalize_path(trimmed))
                };
                let Some(path) = resolved else {
                    return Some(Action {
                        path: trimmed.into(),
                        target: None,
                        verb: ActionVerb::Add,
                        name: base_name(trimmed).into(),
                        primary: true,
                        enter_acts: false,
                        note: Some(format!("Enter the full path on {}, starting with /.", self.there())),
                        refused: true,
                    });
                };
                let mark = if projects.contains(&path) {
                    RowMark::Project
                } else {
                    RowMark::Repository
                };
                self.path_action(path, mark)
            }
            InputKind::Pick | InputKind::Find => None,
        }
    }

    /// Action for a forbidden root, an existing project, or a direct/repository addition; `None` for plain tree folders.
    fn path_action(&self, path: String, mark: RowMark) -> Option<Action> {
        let name = base_name(&path).to_owned();
        if is_forbidden_root(&path, self.home()) {
            return Some(Action {
                path,
                target: None,
                verb: ActionVerb::Add,
                name,
                primary: true,
                enter_acts: false,
                note: Some("It cannot be a project: it holds all your other folders.".into()),
                refused: true,
            });
        }
        match mark {
            RowMark::Project => Some(Action {
                path: path.clone(),
                target: Some(ActionTarget::Dir(path)),
                verb: ActionVerb::Open,
                name,
                primary: true,
                enter_acts: true,
                note: Some("Already a project.".into()),
                refused: false,
            }),
            RowMark::Repository => Some(Action {
                path: path.clone(),
                target: Some(ActionTarget::Dir(path)),
                verb: ActionVerb::Add,
                name,
                primary: true,
                enter_acts: true,
                note: None,
                refused: false,
            }),
            RowMark::None => None,
        }
    }

    /// Switches to `host`, initializing its cache and returning what needs to be fetched.
    pub fn begin_host(&mut self, host: &HostOption, last_project_dir: Option<&str>, text: &str) -> FetchPlan {
        self.host_id = host.environment_id.clone();
        self.host_label = host.label.clone();
        self.is_local = host.is_local;
        self.say = None;
        self.mark = None;
        self.follow_single = None;

        let mut plan = FetchPlan::default();
        let entry = self.caches.entry(host.environment_id.clone()).or_default();
        if entry.too_old.is_some() {
            return plan;
        }
        if matches!(entry.suggestions, SuggestionsState::Loading) && !entry.initialized {
            plan.suggestions = true;
        }
        if entry.user_home.is_none() {
            plan.home = true;
            return plan;
        }
        if !entry.initialized {
            entry.initialized = true;
            let home = entry.user_home.clone();
            let opens_at = last_project_dir
                .map(parent_dir)
                .or_else(|| home.clone())
                .unwrap_or_else(|| "/".into());
            plan.dirs = open_ancestors(entry, &opens_at, home.as_deref());
        }
        let _ = text;
        plan
    }

    /// Applies the initial `GET /api/fs/directory` (home folder) response.
    pub fn on_home_loaded(
        &mut self,
        host_id: &str,
        page: DirectoryPage,
        last_project_dir: Option<&str>,
        projects: &HashSet<String>,
        text: &str,
    ) -> Vec<String> {
        let home_norm = normalize_path(&page.user_home);
        let dir_norm = normalize_path(&page.directory);
        let entry = self.caches.entry(host_id.into()).or_default();
        entry.too_old = None;
        entry.user_home = Some(home_norm.clone());
        entry.dirs.insert(dir_norm, DirState::Loaded(page.data));

        let mut fetch = vec![];
        if !entry.initialized {
            entry.initialized = true;
            let opens_at = last_project_dir.map(parent_dir).unwrap_or_else(|| home_norm.clone());
            fetch.extend(open_ancestors(entry, &opens_at, Some(&home_norm)));
        }
        if host_id == self.host_id && self.kind(text) == InputKind::Dir {
            fetch.extend(self.resolve_typed_path(text, projects));
        }
        dedup_keep_order(fetch)
    }

    /// Applies the result of `GET /api/fs/directory?directory=...`.
    pub fn on_dir_loaded(
        &mut self,
        host_id: &str,
        dir: &str,
        state: DirState,
        projects: &HashSet<String>,
        text: &str,
    ) -> Vec<String> {
        let dir_norm = normalize_path(dir);
        let entry = self.caches.entry(host_id.into()).or_default();
        entry.dirs.insert(dir_norm.clone(), state);

        if host_id != self.host_id {
            return vec![];
        }
        let mut fetch = vec![];
        if let Some((follow_key, remaining)) = self.follow_single.clone()
            && row_path(&follow_key) == dir_norm
        {
            self.follow_single = None;
            fetch.extend(self.continue_single_child(&follow_key, remaining, projects));
        }
        if self.kind(text) == InputKind::Dir {
            fetch.extend(self.resolve_typed_path(text, projects));
        }
        dedup_keep_order(fetch)
    }

    /// Marks an in-flight directory load as slow so the "Reading…" note appears.
    pub fn mark_loading_slow(&mut self, host_id: &str, dir: &str) -> bool {
        let dir_norm = normalize_path(dir);
        let Some(entry) = self.caches.get_mut(host_id) else {
            return false;
        };
        if let Some(DirState::Loading { slow }) = entry.dirs.get_mut(&dir_norm)
            && !*slow
        {
            *slow = true;
            return true;
        }
        false
    }

    pub fn on_suggestions(&mut self, host_id: &str, state: SuggestionsState) {
        let entry = self.caches.entry(host_id.into()).or_default();
        entry.suggestions = state;
    }

    /// Toggles a tree folder row; opening cascades down single-child plain folders.
    pub fn toggle_tree_row(&mut self, key: &str, projects: &HashSet<String>) -> Vec<String> {
        let Some(cache) = self.caches.get_mut(&self.host_id) else {
            return vec![];
        };
        if cache.open.remove(key) {
            if self
                .follow_single
                .as_ref()
                .is_some_and(|(k, _)| k == key || k.starts_with(&format!("{key}/")))
            {
                self.follow_single = None;
            }
            return vec![];
        }
        self.open_tree_row(key, projects)
    }

    /// Opens a tree folder row (if closed) and cascades down single-child plain folders.
    pub fn open_tree_row(&mut self, key: &str, projects: &HashSet<String>) -> Vec<String> {
        let Some(cache) = self.caches.get_mut(&self.host_id) else {
            return vec![];
        };
        cache.open.insert(key.into());
        self.follow_single = None;
        self.continue_single_child(key, SINGLE_CHILD_LIMIT, projects)
    }

    /// Closes a tree folder row.
    pub fn close_tree_row(&mut self, key: &str) {
        if let Some(cache) = self.caches.get_mut(&self.host_id) {
            cache.open.remove(key);
        }
        if self
            .follow_single
            .as_ref()
            .is_some_and(|(k, _)| k == key || k.starts_with(&format!("{key}/")))
        {
            self.follow_single = None;
        }
    }

    fn continue_single_child(&mut self, start_key: &str, mut remaining: u8, projects: &HashSet<String>) -> Vec<String> {
        let prefix = row_root(start_key).to_owned();
        let mut key = start_key.to_owned();
        loop {
            let path = normalize_path(row_path(&key));
            let Some(cache) = self.caches.get_mut(&self.host_id) else {
                return vec![];
            };
            if !cache.open.contains(&key) {
                return vec![];
            }
            match cache.dirs.get(&path) {
                None => {
                    cache.dirs.insert(path.clone(), DirState::Loading { slow: false });
                    if remaining > 0 {
                        self.follow_single = Some((key, remaining));
                    }
                    return vec![path];
                }
                Some(DirState::Loading { .. }) => {
                    if remaining > 0 {
                        self.follow_single = Some((key, remaining));
                    }
                    return vec![];
                }
                Some(DirState::Loaded(_)) => {
                    if remaining == 0 {
                        return vec![];
                    }
                    let visible = visible_entries(cache, &path);
                    if visible.len() != 1 {
                        return vec![];
                    }
                    let only = &visible[0];
                    let child_path = join_path(&path, &only.name);
                    if only.repository || projects.contains(&child_path) {
                        return vec![];
                    }
                    let child_key = format!("{prefix}{child_path}");
                    if !cache.open.insert(child_key.clone()) {
                        return vec![];
                    }
                    remaining -= 1;
                    key = child_key;
                }
                Some(DirState::Unreadable | DirState::NotFound | DirState::Failed(_)) => return vec![],
            }
        }
    }
}

fn open_ancestors(cache: &mut HostCache, target: &str, home: Option<&str>) -> Vec<String> {
    let norm = normalize_path(target);
    let prefix = root_prefix(&norm, home);
    let mut fetch = vec![];
    for ancestor in ancestor_dirs(&norm, home) {
        cache.open.insert(format!("{prefix}{ancestor}"));
        if !cache.dirs.contains_key(&ancestor) {
            cache.dirs.insert(ancestor.clone(), DirState::Loading { slow: false });
            fetch.push(ancestor);
        }
    }
    fetch
}

fn visible_entries<'a>(cache: &'a HostCache, path: &str) -> Vec<&'a DirectoryEntry> {
    let norm = normalize_path(path);
    let Some(DirState::Loaded(entries)) = cache.dirs.get(&norm) else {
        return vec![];
    };
    let show_dots = cache.dots.contains(&norm);
    entries
        .iter()
        .filter(|e| show_dots || !e.name.starts_with('.'))
        .collect()
}

fn dedup_keep_order(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    items.into_iter().filter(|item| seen.insert(item.clone())).collect()
}

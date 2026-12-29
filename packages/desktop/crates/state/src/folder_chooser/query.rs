//! Query, typing, filtering, tree building, and action calculation for [`ChooserState`].

use std::collections::HashSet;

use vibest_api::DirectoryEntry;

use crate::model::locale_compare;

use super::{
    Action, ActionTarget, ActionVerb, ChooserList, ChooserState, DirState, FolderNote, HostCache, InputKind, MAX_DESTS,
    MAX_LIKELY, Row, RowKind, RowMark, SuggestionsState, TreeLine, base_name, display_path, field_prefix,
    is_forbidden_root, join_path, normalize_path, open_ancestors, parent_dir, repo_name_from_url, tree_key,
    visible_entries,
};

struct ParsedPath<'a> {
    prefix: &'static str,
    start: String,
    segments: Vec<&'a str>,
    rest: &'a str,
}

fn split_segments(tail: &str) -> (Vec<&str>, &str) {
    if tail.is_empty() {
        return (vec![], "");
    }
    match tail.rfind('/') {
        Some(at) => {
            let segs = tail[..at].split('/').filter(|s| !s.is_empty()).collect();
            (segs, &tail[at + 1..])
        }
        None => (vec![], tail),
    }
}

fn parse_typed_path<'a>(text: &'a str, home: &str, is_mac: bool) -> ParsedPath<'a> {
    let home = normalize_path(home);
    let trimmed = text.trim();
    if trimmed == "~" {
        return ParsedPath {
            prefix: "h:",
            start: home,
            segments: vec![],
            rest: "",
        };
    }
    if let Some(after_tilde) = trimmed.strip_prefix("~/") {
        let (segments, rest) = split_segments(after_tilde);
        return ParsedPath {
            prefix: "h:",
            start: home,
            segments,
            rest,
        };
    }
    let matches_home = home != "/"
        && trimmed.len() >= home.len()
        && (trimmed.starts_with(&home)
            || (is_mac && trimmed.as_bytes()[..home.len()].eq_ignore_ascii_case(home.as_bytes())))
        && (trimmed.len() == home.len() || trimmed.as_bytes()[home.len()] == b'/');
    if matches_home {
        let after_home = trimmed[home.len()..].trim_start_matches('/');
        let (segments, rest) = split_segments(after_home);
        return ParsedPath {
            prefix: "h:",
            start: home,
            segments,
            rest,
        };
    }
    let after_root = trimmed.trim_start_matches('/');
    let (segments, rest) = split_segments(after_root);
    ParsedPath {
        prefix: "d:",
        start: "/".into(),
        segments,
        rest,
    }
}

fn find_entry<'a>(entries: &'a [DirectoryEntry], seg: &str) -> Option<&'a DirectoryEntry> {
    entries
        .iter()
        .find(|e| e.name == seg)
        .or_else(|| entries.iter().find(|e| e.name.eq_ignore_ascii_case(seg)))
}

fn resolve_canonical_dir(
    cache: &HostCache,
    start: &str,
    segments: &[&str],
    projects: &HashSet<String>,
) -> Option<String> {
    let mut at = start.to_owned();
    for seg in segments {
        let DirState::Loaded(entries) = cache.dirs.get(&at)? else {
            return None;
        };
        let entry = find_entry(entries, seg)?;
        at = join_path(&at, &entry.name);
        if entry.repository || projects.contains(&at) {
            return None;
        }
    }
    Some(at)
}

fn request_dir(cache: &mut HostCache, dir: &str) -> Vec<String> {
    use std::collections::hash_map::Entry;
    if let Entry::Vacant(slot) = cache.dirs.entry(dir.into()) {
        slot.insert(DirState::Loading { slow: false });
        vec![dir.into()]
    } else {
        vec![]
    }
}

impl ChooserList {
    /// All selectable rows in display order.
    pub fn rows(&self) -> Vec<&Row> {
        match self.kind {
            InputKind::Find => self.matches.iter().collect(),
            InputKind::Dir => self
                .tree
                .iter()
                .filter_map(|line| match line {
                    TreeLine::Row(row) => Some(row),
                    TreeLine::Note { .. } => None,
                })
                .collect(),
            InputKind::Pick | InputKind::Url => self
                .near
                .iter()
                .chain(self.tree.iter().filter_map(|line| match line {
                    TreeLine::Row(row) => Some(row),
                    TreeLine::Note { .. } => None,
                }))
                .collect(),
        }
    }

    /// Finds a selectable row by its key without rebuilding the list.
    pub fn row(&self, key: &str) -> Option<&Row> {
        self.near
            .iter()
            .find(|r| r.key == key)
            .or_else(|| self.matches.iter().find(|r| r.key == key))
            .or_else(|| {
                self.tree.iter().find_map(|line| match line {
                    TreeLine::Row(r) if r.key == key => Some(r),
                    _ => None,
                })
            })
    }
}

impl ChooserState {
    /// Updates mark, open folders, and status note whenever the field text changes.
    pub fn on_text_changed(
        &mut self,
        text: &str,
        projects: &HashSet<String>,
        project_parents: &[String],
    ) -> Vec<String> {
        self.say = None;
        self.mark = None;
        self.follow_single = None;
        match self.kind(text) {
            InputKind::Pick => vec![],
            InputKind::Find => {
                self.mark = self.find_rows(text, projects).first().map(|r| r.key.clone());
                vec![]
            }
            InputKind::Url => {
                self.mark = self
                    .near_rows(text, projects, project_parents)
                    .first()
                    .map(|r| r.key.clone());
                vec![]
            }
            InputKind::Dir if self.browse_unsupported().is_some() => vec![],
            InputKind::Dir => self.resolve_typed_path(text, projects),
        }
    }

    /// Walks a typed path from its root, asking for the next directory only once its parent names it.
    pub fn resolve_typed_path(&mut self, text: &str, projects: &HashSet<String>) -> Vec<String> {
        let Some(home) = self.home().map(String::from) else {
            return vec![];
        };
        self.say = None;
        let parsed = parse_typed_path(text, &home, self.is_local_mac());
        let prefix = parsed.prefix;
        let mut at = parsed.start;

        for (idx, seg) in parsed.segments.iter().enumerate() {
            let Some(cache) = self.caches.get_mut(&self.host_id) else {
                return vec![];
            };
            cache.open.insert(format!("{prefix}{at}"));
            match cache.dirs.get(&at) {
                None => return request_dir(cache, &at),
                Some(DirState::Loading { .. }) => return vec![],
                Some(DirState::NotFound) => {
                    self.mark = None;
                    self.say = Some(format!(
                        "There is no folder {} on {}.",
                        display_path(&at, Some(&home)),
                        self.there()
                    ));
                    return vec![];
                }
                Some(DirState::Unreadable | DirState::Failed(_)) => {
                    self.mark = Some(format!("{prefix}{at}"));
                    return vec![];
                }
                Some(DirState::Loaded(entries)) => {
                    let Some(entry) = find_entry(entries, seg) else {
                        let miss = join_path(&at, seg);
                        self.mark = None;
                        self.say = Some(format!(
                            "There is no folder {} on {}.",
                            display_path(&miss, Some(&home)),
                            self.there()
                        ));
                        return vec![];
                    };
                    let name = entry.name.clone();
                    let is_repo = entry.repository;
                    if name.starts_with('.') {
                        cache.dots.insert(at.clone());
                    }
                    at = join_path(&at, &name);
                    if is_repo || projects.contains(&at) {
                        self.mark = Some(format!("{prefix}{at}"));
                        if idx + 1 < parsed.segments.len() || !parsed.rest.is_empty() {
                            let mut typed_full = at.clone();
                            for more in &parsed.segments[idx + 1..] {
                                typed_full = join_path(&typed_full, more);
                            }
                            if !parsed.rest.is_empty() {
                                typed_full = join_path(&typed_full, parsed.rest);
                            }
                            self.say = Some(format!(
                                "{} is part of {}.",
                                display_path(&typed_full, Some(&home)),
                                base_name(&at)
                            ));
                        }
                        return vec![];
                    }
                }
            }
        }

        let Some(cache) = self.caches.get_mut(&self.host_id) else {
            return vec![];
        };
        cache.open.insert(format!("{prefix}{at}"));
        if parsed.rest.is_empty() {
            self.mark = Some(format!("{prefix}{at}"));
            return request_dir(cache, &at);
        }
        if parsed.rest.starts_with('.') {
            cache.dots.insert(at.clone());
        }
        match cache.dirs.get(&at) {
            None => request_dir(cache, &at),
            Some(DirState::Loading { .. }) => vec![],
            Some(DirState::NotFound) => {
                self.mark = None;
                self.say = Some(format!(
                    "There is no folder {} on {}.",
                    display_path(&at, Some(&home)),
                    self.there()
                ));
                vec![]
            }
            Some(DirState::Unreadable | DirState::Failed(_)) => {
                self.mark = Some(format!("{prefix}{at}"));
                vec![]
            }
            Some(DirState::Loaded(_)) => {
                let visible = visible_entries(cache, &at);
                let rest_lower = parsed.rest.to_lowercase();
                let matched = visible
                    .iter()
                    .find(|e| e.name == parsed.rest)
                    .or_else(|| visible.iter().find(|e| e.name.eq_ignore_ascii_case(parsed.rest)))
                    .or_else(|| visible.iter().find(|e| e.name.to_lowercase().starts_with(&rest_lower)));
                match matched {
                    Some(found) => {
                        let full_child = join_path(&at, &found.name);
                        self.mark = Some(format!("{prefix}{full_child}"));
                    }
                    None => {
                        self.mark = None;
                        self.say = Some(format!(
                            "Nothing in {} begins with {}.",
                            display_path(&at, Some(&home)),
                            parsed.rest
                        ));
                    }
                }
                vec![]
            }
        }
    }

    /// Tab-completes a typed path segment in `InputKind::Dir` using the resolved canonical spelling.
    pub fn tab_complete(
        &mut self,
        text: &str,
        projects: &HashSet<String>,
        project_parents: &[String],
    ) -> Option<(String, Vec<String>)> {
        if self.kind(text) != InputKind::Dir {
            return None;
        }
        let home = self.home()?.to_owned();
        let parsed = parse_typed_path(text, &home, self.is_local_mac());
        if parsed.rest.is_empty() {
            return None;
        }
        let cache = self.caches.get(&self.host_id)?;
        let dir_norm = resolve_canonical_dir(cache, &parsed.start, &parsed.segments, projects)?;
        let DirState::Loaded(entries) = cache.dirs.get(&dir_norm)? else {
            return None;
        };
        let rest_lower = parsed.rest.to_lowercase();
        let want_dot = parsed.rest.starts_with('.');
        let matches: Vec<&DirectoryEntry> = entries
            .iter()
            .filter(|e| e.name.starts_with('.') == want_dot)
            .filter(|e| e.name.to_lowercase().starts_with(&rest_lower))
            .collect();
        if matches.is_empty() {
            return None;
        }
        let mut common = matches[0].name.clone();
        for entry in &matches[1..] {
            while !entry.name.to_lowercase().starts_with(&common.to_lowercase()) {
                common.pop();
            }
        }
        let slash =
            if matches.len() == 1 && !matches[0].repository && !projects.contains(&join_path(&dir_norm, &common)) {
                "/"
            } else {
                ""
            };
        let next = format!("{}{common}{slash}", field_prefix(&dir_norm, Some(&home)));
        let fetch = self.on_text_changed(&next, projects, project_parents);
        Some((next, fetch))
    }

    /// Reveals `path` in the tree, marks it, and returns any missing ancestors to fetch.
    pub fn reveal_folder(&mut self, path: &str) -> (String, Vec<String>) {
        let home = self.home().map(String::from);
        let norm = normalize_path(path);
        let key = tree_key(&norm, home.as_deref());
        let fetch = match self.caches.get_mut(&self.host_id) {
            Some(cache) => open_ancestors(cache, &norm, home.as_deref()),
            None => vec![],
        };
        self.mark = Some(key.clone());
        self.say = None;
        (key, fetch)
    }

    /// Builds the visible sections and the current row's action in a single pass.
    pub fn list(&self, text: &str, projects: &HashSet<String>, project_parents: &[String]) -> ChooserList {
        let kind = self.kind(text);
        let shows_near = self.shows_near(text);
        let near = if shows_near {
            self.near_rows(text, projects, project_parents)
        } else {
            vec![]
        };
        let (tree, matches) = match kind {
            InputKind::Find => (vec![], self.find_rows(text, projects)),
            _ => (self.tree_lines(projects), vec![]),
        };
        let mut listed = ChooserList {
            kind,
            shows_near,
            near,
            tree,
            matches,
            action: None,
        };
        listed.action = self
            .mark
            .as_deref()
            .and_then(|mark| listed.row(mark))
            .and_then(|row| self.action_for_row(text, kind, row))
            .or_else(|| {
                self.browse_unsupported()
                    .and_then(|_| self.direct_action(text, kind, projects))
            });
        listed
    }

    /// Top section rows (likely repos in Pick mode, suggested clone destinations in Url mode).
    pub fn near_rows(&self, text: &str, projects: &HashSet<String>, project_parents: &[String]) -> Vec<Row> {
        let home = self.home();
        match self.kind(text) {
            InputKind::Pick => {
                let Some(SuggestionsState::Loaded(dirs)) = self.cache().map(|c| &c.suggestions) else {
                    return vec![];
                };
                dirs.iter()
                    .map(|d| normalize_path(d))
                    .filter(|d| !projects.contains(d))
                    .take(MAX_LIKELY)
                    .map(|dir| Row {
                        key: format!("t:{dir}"),
                        name: base_name(&dir).into(),
                        sub: Some(display_path(&parent_dir(&dir), home)),
                        path: dir,
                        kind: RowKind::Likely,
                        depth: 0,
                        expanded: None,
                        mark: RowMark::Repository,
                    })
                    .collect()
            }
            InputKind::Url => {
                let Some(name) = repo_name_from_url(text) else {
                    return vec![];
                };
                let mut parents: Vec<String> = project_parents.iter().take(MAX_DESTS).cloned().collect();
                if parents.is_empty()
                    && let Some(home) = home
                {
                    parents.push(join_path(home, "code"));
                }
                parents
                    .into_iter()
                    .map(|parent| {
                        let dest = join_path(&parent, &name);
                        Row {
                            key: format!("c:{dest}"),
                            name: display_path(&dest, home),
                            sub: None,
                            path: dest,
                            kind: RowKind::CloneDest,
                            depth: 0,
                            expanded: None,
                            mark: RowMark::None,
                        }
                    })
                    .collect()
            }
            InputKind::Dir | InputKind::Find => vec![],
        }
    }

    /// Whether the top `near` section should be shown at all.
    pub fn shows_near(&self, text: &str) -> bool {
        match self.kind(text) {
            InputKind::Pick => !matches!(
                self.cache().map(|c| &c.suggestions),
                Some(SuggestionsState::Unsupported)
            ),
            InputKind::Url => true,
            InputKind::Dir | InputKind::Find => false,
        }
    }

    /// Visible tree rows and inline folder notes.
    pub fn tree_lines(&self, projects: &HashSet<String>) -> Vec<TreeLine> {
        let Some(cache) = self.cache().filter(|c| c.too_old.is_none()) else {
            return vec![];
        };
        let mut out = vec![];
        let mut roots: Vec<(&str, String, &str, &str)> = vec![("d:", "/".into(), "/", "Whole disk")];
        if let Some(home) = cache.user_home.as_deref() {
            roots.push(("h:", normalize_path(home), "~", "Home folder"));
        }
        for (prefix, path, name, sub) in roots {
            let key = format!("{prefix}{path}");
            let open = cache.open.contains(&key);
            out.push(TreeLine::Row(Row {
                key: key.clone(),
                path: path.clone(),
                name: name.into(),
                sub: Some(sub.into()),
                kind: RowKind::Tree,
                depth: 0,
                expanded: Some(open),
                mark: RowMark::None,
            }));
            if open {
                walk_tree(cache, prefix, &path, 1, projects, &mut out);
            }
        }
        out
    }

    /// Matching rows in `InputKind::Find`: likely repos + folders currently shown in the tree.
    pub fn find_rows(&self, text: &str, projects: &HashSet<String>) -> Vec<Row> {
        if self.browse_unsupported().is_some() {
            return vec![];
        }
        let query = text.trim().to_lowercase();
        if query.is_empty() {
            return vec![];
        }
        let home = self.home();
        let mut seen = HashSet::new();
        let mut hits = vec![];

        if let Some(SuggestionsState::Loaded(dirs)) = self.cache().map(|c| &c.suggestions) {
            for dir in dirs {
                let dir = normalize_path(dir);
                if projects.contains(&dir) || !seen.insert(dir.clone()) {
                    continue;
                }
                let name = base_name(&dir).to_owned();
                if name.to_lowercase().contains(&query) {
                    hits.push(Row {
                        key: format!("t:{dir}"),
                        sub: Some(display_path(&parent_dir(&dir), home)),
                        path: dir,
                        name,
                        kind: RowKind::Match,
                        depth: 0,
                        expanded: None,
                        mark: RowMark::Repository,
                    });
                }
            }
        }

        for line in self.tree_lines(projects) {
            let TreeLine::Row(row) = line else { continue };
            if row.depth == 0 || !seen.insert(row.path.clone()) {
                continue;
            }
            if row.name.to_lowercase().contains(&query) {
                hits.push(Row {
                    key: format!("f:{}", row.path),
                    sub: Some(display_path(&parent_dir(&row.path), home)),
                    path: row.path,
                    name: row.name,
                    kind: RowKind::Match,
                    depth: 0,
                    expanded: None,
                    mark: row.mark,
                });
            }
        }

        hits.sort_by(|a, b| {
            let a_prefix = a.name.to_lowercase().starts_with(&query);
            let b_prefix = b.name.to_lowercase().starts_with(&query);
            let a_leaf = a.mark != RowMark::None;
            let b_leaf = b.mark != RowMark::None;
            b_prefix
                .cmp(&a_prefix)
                .then_with(|| b_leaf.cmp(&a_leaf))
                .then_with(|| locale_compare(&a.name, &b.name))
        });
        hits
    }

    /// Computes what the status line and primary button say and do for the marked row.
    pub fn action(&self, text: &str, projects: &HashSet<String>, project_parents: &[String]) -> Option<Action> {
        self.list(text, projects, project_parents).action
    }

    /// Computes what the status line and primary button say and do for `row`.
    pub fn action_for_row(&self, text: &str, kind: InputKind, row: &Row) -> Option<Action> {
        let home = self.home();
        let name = base_name(&row.path).to_owned();
        if kind == InputKind::Url {
            let repo_name = repo_name_from_url(text)?;
            let dest = if row.kind == RowKind::CloneDest {
                row.path.clone()
            } else {
                join_path(&row.path, &repo_name)
            };
            if row.mark != RowMark::None {
                return Some(Action {
                    path: row.path.clone(),
                    target: None,
                    verb: ActionVerb::Clone,
                    name: repo_name,
                    primary: true,
                    enter_acts: false,
                    note: Some(format!("{name} is a repository. Choose a folder beside it.")),
                    refused: true,
                });
            }
            if self.dir_contains_child(&parent_dir(&dest), &repo_name) {
                return Some(Action {
                    path: dest,
                    target: None,
                    verb: ActionVerb::Clone,
                    name: repo_name,
                    primary: true,
                    enter_acts: false,
                    note: Some("There is a folder with this name already.".into()),
                    refused: true,
                });
            }
            return Some(Action {
                path: dest.clone(),
                target: Some(ActionTarget::Dir(dest)),
                verb: ActionVerb::Clone,
                name: repo_name,
                primary: true,
                enter_acts: row.kind == RowKind::CloneDest,
                note: None,
                refused: false,
            });
        }
        if is_forbidden_root(&row.path, home) {
            return Some(Action {
                path: row.path.clone(),
                target: None,
                verb: ActionVerb::Add,
                name,
                primary: true,
                enter_acts: false,
                note: Some("It cannot be a project: it holds all your other folders.".into()),
                refused: true,
            });
        }
        if row.mark == RowMark::Project {
            return Some(Action {
                path: row.path.clone(),
                target: Some(ActionTarget::Dir(row.path.clone())),
                verb: ActionVerb::Open,
                name,
                primary: true,
                enter_acts: true,
                note: Some("Already a project.".into()),
                refused: false,
            });
        }
        if row.mark == RowMark::Repository {
            return Some(Action {
                path: row.path.clone(),
                target: Some(ActionTarget::Dir(row.path.clone())),
                verb: ActionVerb::Add,
                name,
                primary: true,
                enter_acts: true,
                note: None,
                refused: false,
            });
        }
        if matches!(
            self.cache().and_then(|c| c.dirs.get(&normalize_path(&row.path))),
            Some(DirState::Unreadable | DirState::NotFound | DirState::Failed(_))
        ) {
            return Some(Action {
                path: row.path.clone(),
                target: None,
                verb: ActionVerb::Add,
                name,
                primary: false,
                enter_acts: false,
                note: None,
                refused: false,
            });
        }
        let repo_count = self
            .cache()
            .map(|cache| {
                visible_entries(cache, &row.path)
                    .iter()
                    .filter(|e| e.repository)
                    .count()
            })
            .unwrap_or(0);
        let note = match repo_count {
            0 => None,
            1 => Some("The Git repository in it becomes one project.".into()),
            n => Some(format!("The {n} Git repositories in it become one project.")),
        };
        Some(Action {
            path: row.path.clone(),
            target: Some(ActionTarget::Dir(row.path.clone())),
            verb: ActionVerb::Add,
            name,
            primary: false,
            enter_acts: false,
            note,
            refused: false,
        })
    }

    fn dir_contains_child(&self, parent: &str, child_name: &str) -> bool {
        let Some(DirState::Loaded(entries)) = self.cache().and_then(|c| c.dirs.get(&normalize_path(parent))) else {
            return false;
        };
        entries.iter().any(|e| e.name.eq_ignore_ascii_case(child_name))
    }
}

fn walk_tree(
    cache: &HostCache,
    prefix: &str,
    path: &str,
    depth: u32,
    projects: &HashSet<String>,
    out: &mut Vec<TreeLine>,
) {
    let norm = normalize_path(path);
    match cache.dirs.get(&norm) {
        None | Some(DirState::Loading { slow: false }) => {}
        Some(DirState::Loading { slow: true }) => out.push(TreeLine::Note {
            key: format!("n:{prefix}{norm}"),
            depth,
            note: FolderNote::Reading,
        }),
        Some(DirState::Unreadable) => out.push(TreeLine::Note {
            key: format!("n:{prefix}{norm}"),
            depth,
            note: FolderNote::Unreadable,
        }),
        Some(DirState::NotFound) => out.push(TreeLine::Note {
            key: format!("n:{prefix}{norm}"),
            depth,
            note: FolderNote::Error("Folder not found.".into()),
        }),
        Some(DirState::Failed(why)) => out.push(TreeLine::Note {
            key: format!("n:{prefix}{norm}"),
            depth,
            note: FolderNote::Error(why.clone()),
        }),
        Some(DirState::Loaded(_)) => {
            let entries = visible_entries(cache, &norm);
            if entries.is_empty() {
                out.push(TreeLine::Note {
                    key: format!("n:{prefix}{norm}"),
                    depth,
                    note: FolderNote::Empty,
                });
                return;
            }
            for entry in entries {
                let full = join_path(&norm, &entry.name);
                let is_proj = projects.contains(&full);
                let mark = if is_proj {
                    RowMark::Project
                } else if entry.repository {
                    RowMark::Repository
                } else {
                    RowMark::None
                };
                let is_leaf = mark != RowMark::None;
                let key = format!("{prefix}{full}");
                let open = !is_leaf && cache.open.contains(&key);
                out.push(TreeLine::Row(Row {
                    key: key.clone(),
                    path: full.clone(),
                    name: entry.name.clone(),
                    sub: None,
                    kind: RowKind::Tree,
                    depth,
                    expanded: (!is_leaf).then_some(open),
                    mark,
                }));
                if open {
                    walk_tree(cache, prefix, &full, depth + 1, projects, out);
                }
            }
        }
    }
}

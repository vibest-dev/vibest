//! Shared loader and resolver for local pictures and file paths named in Markdown across documents, notes, replies,
//! pull requests, workflows, and Hub pages.

mod confined;
#[cfg(test)]
mod link_tests;
mod scopes;
#[cfg(test)]
mod tests;

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use vibest_api::{Client, Target};
use vibest_kernel::Slot;
use vibest_state::identity::ProjectKey;
use vibest_state::markdown_files::{
    ImageFile, LinkFileState, Machine, Scope, resolve_code_path, resolve_file_candidates, resolve_in,
};
use vibest_state::panel_tabs::{FileMark, FileProject, PanelFile};

use crate::exec::Exec;
use crate::preview::is_image;
use crate::store::Store;
use crate::work::{Job, Work};

use confined::{EXISTS_CONFINED, READ_CONFINED_IMAGE, parse_image_output};
pub(crate) use confined::{FIND_CONFINED, confined_command};
pub use scopes::{
    scope_attention, scope_document, scope_hub, scope_notes, scope_page_part, scope_project, scope_session,
    scope_workflow,
};

const IMAGE_CAP: usize = 64;
const PATH_CAP: usize = 512;
const FOLDER_CAP: usize = 32;

static NEXT_REVISION: AtomicU64 = AtomicU64::new(1);

/// Returns a process-wide monotonic revision that survives page recreation and tab switches.
pub fn next_revision() -> u64 {
    NEXT_REVISION.fetch_add(1, Ordering::Relaxed)
}

enum FolderEntry {
    Loading(Job<Option<String>>),
    Known { dir: Option<String>, seen: u64 },
}

enum ImageEntry {
    Loading(Job<Option<(String, Arc<[u8]>)>>),
    Ready {
        id: u64,
        path: String,
        bytes: Arc<[u8]>,
        seen: u64,
    },
    Missing {
        seen: u64,
    },
}

enum PathEntry {
    Checking { prior_missing: Vec<u64> },
    Known { state: LinkFileState, seen: u64 },
    Missing { revisions: Vec<u64>, seen: u64 },
}

struct PathBatch {
    machine: Machine,
    roots: Vec<String>,
    revision: u64,
    paths: Vec<String>,
    job: Job<Option<Vec<LinkFileState>>>,
}

type ImageKey = (Machine, Vec<String>, String, Vec<String>);

#[derive(Default)]
struct State {
    next_id: u64,
    tick: u64,
    folders: HashMap<(String, String), FolderEntry>,
    images: HashMap<ImageKey, ImageEntry>,
    paths: HashMap<(Machine, Vec<String>, String), PathEntry>,
    path_batches: Vec<PathBatch>,
}

impl State {
    fn bump(&mut self) -> u64 {
        self.tick += 1;
        self.tick
    }

    fn resolve_folder(&mut self, client: &Client, work: &Work, scope: &Scope) -> Option<Scope> {
        if scope.machine == Machine::Unavailable {
            return None;
        }
        let Some((environment_id, project_id, label)) = &scope.vibest_project else {
            return Some(scope.clone());
        };
        let key = (environment_id.clone(), project_id.clone());
        if let Some(entry) = self.folders.get_mut(&key) {
            return match entry {
                FolderEntry::Loading(_) => None,
                FolderEntry::Known { dir, seen } => {
                    self.tick += 1;
                    *seen = self.tick;
                    Some(apply_folder(scope, dir.as_deref(), label))
                }
            };
        }
        evict(&mut self.folders, FOLDER_CAP, |entry| match entry {
            FolderEntry::Known { seen, .. } => Some(*seen),
            FolderEntry::Loading(_) => None,
        });
        let client = client.clone();
        let target = Target::project(environment_id, project_id);
        let job = work.start(async move {
            client
                .project_current(&target)
                .await
                .ok()
                .map(|folder| folder.directory)
        });
        self.folders.insert(key, FolderEntry::Loading(job));
        None
    }

    fn known_scope(&self, scope: &Scope) -> Scope {
        let Some((environment_id, project_id, label)) = &scope.vibest_project else {
            return scope.clone();
        };
        let key = (environment_id.clone(), project_id.clone());
        match self.folders.get(&key) {
            Some(FolderEntry::Known { dir, .. }) => apply_folder(scope, dir.as_deref(), label),
            _ => scope.clone(),
        }
    }
}

/// Shared cache of Markdown local pictures, file existence checks, link file states, and Vibest project folder paths.
pub static PROSE_FILES: Slot<ProseFiles> = Slot::new();

#[derive(Default)]
pub struct ProseFiles {
    state: RefCell<State>,
}

impl ProseFiles {
    /// Whether any background lookup has finished and awaits [`Self::poll`].
    pub fn has_news(&self) -> bool {
        let state = self.state.borrow();
        state
            .folders
            .values()
            .any(|entry| matches!(entry, FolderEntry::Loading(job) if job.is_ready()))
            || state
                .images
                .values()
                .any(|entry| matches!(entry, ImageEntry::Loading(job) if job.is_ready()))
            || state.path_batches.iter().any(|batch| batch.job.is_ready())
    }

    /// Whether no image read, path check, or project-folder lookup is in flight.
    pub fn ready(&self) -> bool {
        let state = self.state.borrow();
        !state
            .folders
            .values()
            .any(|entry| matches!(entry, FolderEntry::Loading(_)))
            && !state
                .images
                .values()
                .any(|entry| matches!(entry, ImageEntry::Loading(_)))
            && state.path_batches.is_empty()
    }

    /// Drains finished background jobs into the cache; returns true if anything changed.
    pub fn poll(&mut self) -> bool {
        let state = self.state.get_mut();
        let mut changed = false;
        let seen = state.bump();

        for entry in state.folders.values_mut() {
            if let FolderEntry::Loading(job) = entry
                && let Some(dir) = job.take()
            {
                *entry = FolderEntry::Known { dir, seen };
                changed = true;
            }
        }

        for entry in state.images.values_mut() {
            if let ImageEntry::Loading(job) = entry
                && let Some(found) = job.take()
            {
                *entry = match found {
                    Some((path, bytes)) => {
                        state.next_id += 1;
                        ImageEntry::Ready {
                            id: state.next_id,
                            path,
                            bytes,
                            seen,
                        }
                    }
                    None => ImageEntry::Missing { seen },
                };
                changed = true;
            }
        }

        let mut pending = Vec::with_capacity(state.path_batches.len());
        for mut batch in std::mem::take(&mut state.path_batches) {
            if let Some(results) = batch.job.take() {
                for (idx, path) in batch.paths.into_iter().enumerate() {
                    let key = (batch.machine.clone(), batch.roots.clone(), path);
                    let prior_missing = match state.paths.remove(&key) {
                        Some(PathEntry::Checking { prior_missing }) => prior_missing,
                        _ => Vec::new(),
                    };
                    let file_state = results
                        .as_ref()
                        .and_then(|list| list.get(idx).copied())
                        .unwrap_or(LinkFileState::Unknown);
                    let entry = if file_state == LinkFileState::Missing {
                        let mut revisions = prior_missing;
                        if !revisions.contains(&batch.revision) {
                            if revisions.len() >= 32 {
                                revisions.remove(0);
                            }
                            revisions.push(batch.revision);
                        }
                        PathEntry::Missing { revisions, seen }
                    } else {
                        PathEntry::Known {
                            state: file_state,
                            seen,
                        }
                    };
                    state.paths.insert(key, entry);
                }
                changed = true;
            } else {
                pending.push(batch);
            }
        }
        state.path_batches = pending;

        changed
    }

    /// Looks up a local picture named in Markdown for `revision`, starting a confined background read if not yet cached.
    pub fn lookup_image(&self, store: &Store, scope: &Scope, revision: &str, src: &str) -> ImageFile {
        self.lookup_image_with(store.client(), store.exec(), store.work(), scope, revision, src)
    }

    fn lookup_image_with(
        &self,
        client: &Client,
        exec: &Exec,
        work: &Work,
        scope: &Scope,
        revision: &str,
        src: &str,
    ) -> ImageFile {
        if scope.machine == Machine::Unavailable {
            return ImageFile::Missing;
        }
        let mut state = self.state.borrow_mut();
        let Some(effective) = state.resolve_folder(client, work, scope) else {
            return ImageFile::Loading;
        };
        let Some(on) = effective.machine.panel_on() else {
            return ImageFile::Missing;
        };
        let roots = effective.root_refs();
        let resolved = resolve_in(effective.base.as_deref(), &roots, src);
        if resolved.is_empty() {
            return ImageFile::Outside;
        }
        let candidates: Vec<String> = resolved.into_iter().filter(|path| is_image(path)).collect();
        if candidates.is_empty() {
            return ImageFile::Missing;
        }
        let key = (
            effective.machine.clone(),
            effective.roots.clone(),
            revision.to_owned(),
            candidates.clone(),
        );
        let tick = state.bump();
        if let Some(entry) = state.images.get_mut(&key) {
            return match entry {
                ImageEntry::Loading(_) => ImageFile::Loading,
                ImageEntry::Missing { seen } => {
                    *seen = tick;
                    ImageFile::Missing
                }
                ImageEntry::Ready { id, path, bytes, seen } => {
                    *seen = tick;
                    ImageFile::Ready {
                        id: *id,
                        path: path.clone(),
                        bytes: bytes.clone(),
                    }
                }
            };
        }
        evict(&mut state.images, IMAGE_CAP, |entry| match entry {
            ImageEntry::Ready { seen, .. } | ImageEntry::Missing { seen } => Some(*seen),
            ImageEntry::Loading(_) => None,
        });
        let command = confined_command(
            on.as_deref(),
            READ_CONFINED_IMAGE,
            "markdown-image",
            &roots,
            candidates.iter().map(String::as_str),
        );
        let exec = exec.clone();
        let job = work.start(async move {
            let output = exec.run(command).await.ok()?;
            parse_image_output(output)
        });
        state.images.insert(key, ImageEntry::Loading(job));
        ImageFile::Loading
    }

    /// Returns the subset of `candidates` confirmed to exist as confined regular files on disk.
    pub fn lookup_code_paths(
        &self,
        store: &Store,
        scope: &Scope,
        revision: &str,
        candidates: &[String],
    ) -> HashSet<String> {
        self.lookup_code_paths_with(store.client(), store.exec(), store.work(), scope, revision, candidates)
    }

    fn lookup_code_paths_with(
        &self,
        client: &Client,
        exec: &Exec,
        work: &Work,
        scope: &Scope,
        revision: &str,
        candidates: &[String],
    ) -> HashSet<String> {
        self.lookup_link_files_with(client, exec, work, scope, revision, candidates)
            .into_iter()
            .filter_map(|(path, state)| (state == LinkFileState::File).then_some(path))
            .collect()
    }

    /// Checks confined local paths for file (`1`), folder (`d`), or missing (`0`) state in one `"exists"` batch.
    /// Failed or incomplete probes stay [`LinkFileState::Unknown`] so links are never wrongly marked gone.
    /// Missing paths are re-probed once when a new `revision` (another document, reply, or reload) is shown.
    pub fn lookup_link_files(
        &self,
        store: &Store,
        scope: &Scope,
        revision: &str,
        links: &[String],
    ) -> HashMap<String, LinkFileState> {
        self.lookup_link_files_with(store.client(), store.exec(), store.work(), scope, revision, links)
    }

    fn lookup_link_files_with(
        &self,
        client: &Client,
        exec: &Exec,
        work: &Work,
        scope: &Scope,
        revision: &str,
        links: &[String],
    ) -> HashMap<String, LinkFileState> {
        if links.is_empty() || scope.machine == Machine::Unavailable {
            return HashMap::new();
        }
        let mut state = self.state.borrow_mut();
        let Some(effective) = state.resolve_folder(client, work, scope) else {
            return HashMap::new();
        };
        let Some(on) = effective.machine.panel_on() else {
            return HashMap::new();
        };
        let roots = effective.root_refs();
        if roots.is_empty() {
            return HashMap::new();
        }
        let rev = rune::memo::digest(&revision).0;
        let mut out = HashMap::new();
        let mut to_check: Vec<(String, Vec<u64>)> = Vec::new();
        let mut queued = HashSet::new();
        let tick = state.bump();
        for link in links {
            let resolved = resolve_code_path(effective.base.as_deref(), &roots, link);
            if resolved.is_empty() {
                continue;
            }
            let file_state = reduce_paths(&resolved, |path| {
                let key = (effective.machine.clone(), effective.roots.clone(), path.to_owned());
                match state.paths.get_mut(&key) {
                    Some(PathEntry::Known { state: kind, seen }) => {
                        *seen = tick;
                        *kind
                    }
                    Some(PathEntry::Missing { revisions, seen }) => {
                        *seen = tick;
                        if revisions.contains(&rev) {
                            LinkFileState::Missing
                        } else {
                            if queued.insert(path.to_owned()) {
                                to_check.push((path.to_owned(), revisions.clone()));
                            }
                            LinkFileState::Unknown
                        }
                    }
                    Some(PathEntry::Checking { .. }) => LinkFileState::Unknown,
                    None => {
                        if queued.insert(path.to_owned()) {
                            to_check.push((path.to_owned(), Vec::new()));
                        }
                        LinkFileState::Unknown
                    }
                }
            });
            if file_state != LinkFileState::Unknown {
                out.insert(link.clone(), file_state);
            }
        }
        if !to_check.is_empty() {
            let mut batch_paths = Vec::with_capacity(to_check.len());
            for (path, prior_missing) in to_check {
                state.paths.insert(
                    (effective.machine.clone(), effective.roots.clone(), path.clone()),
                    PathEntry::Checking { prior_missing },
                );
                batch_paths.push(path);
            }
            evict(&mut state.paths, PATH_CAP + 1, |entry| match entry {
                PathEntry::Known { seen, .. } | PathEntry::Missing { seen, .. } => Some(*seen),
                PathEntry::Checking { .. } => None,
            });
            let command = confined_command(
                on.as_deref(),
                EXISTS_CONFINED,
                "exists",
                &roots,
                batch_paths.iter().map(String::as_str),
            );
            let exec = exec.clone();
            let job = work.start(async move {
                let output = exec.run(command).await.ok()?;
                if !output.ok() {
                    return None;
                }
                let states = output
                    .text()
                    .lines()
                    .map(|line| match line.trim() {
                        "1" => LinkFileState::File,
                        "d" => LinkFileState::Folder,
                        "0" => LinkFileState::Missing,
                        _ => LinkFileState::Unknown,
                    })
                    .collect();
                Some(states)
            });
            state.path_batches.push(PathBatch {
                machine: effective.machine,
                roots: effective.roots,
                revision: rev,
                paths: batch_paths,
                job,
            });
        }
        out
    }

    /// Drops cached missing-file entries under `root` on `machine` when project files change on disk so open or later
    /// views probe them once again.
    pub fn forget_missing_in(&self, machine: &Machine, root: &str) {
        let root = root.trim_end_matches('/');
        if root.is_empty() {
            return;
        }
        let prefix = format!("{root}/");
        self.state
            .borrow_mut()
            .paths
            .retain(|(entry_machine, roots, path), entry| {
                if entry_machine != machine || !matches!(entry, PathEntry::Missing { .. }) {
                    return true;
                }
                let under_root = path == root
                    || path.starts_with(&prefix)
                    || roots.iter().any(|r| {
                        let r = r.trim_end_matches('/');
                        r == root || r.starts_with(&prefix)
                    });
                !under_root
            });
    }

    /// Read-only lookup of a link's cached file/folder/missing state without starting background work.
    pub fn cached_link_file_state(&self, scope: &Scope, link: &str) -> LinkFileState {
        if scope.machine == Machine::Unavailable {
            return LinkFileState::Unknown;
        }
        let state = self.state.borrow();
        let effective = state.known_scope(scope);
        let roots = effective.root_refs();
        let resolved = resolve_code_path(effective.base.as_deref(), &roots, link);
        reduce_paths(&resolved, |path| {
            let key = (effective.machine.clone(), effective.roots.clone(), path.to_owned());
            match state.paths.get(&key) {
                Some(PathEntry::Known { state: kind, .. }) => *kind,
                Some(PathEntry::Missing { .. }) => LinkFileState::Missing,
                _ => LinkFileState::Unknown,
            }
        })
    }

    /// Builds the `PanelFile` and target project key to open a verified shown Markdown picture as a file.
    pub fn picture_file(&self, scope: &Scope, path: &str) -> Option<(PanelFile, Option<ProjectKey>)> {
        let effective = self.state.borrow().known_scope(scope);
        let on = effective.machine.panel_on()?;
        let file = PanelFile {
            path: path.into(),
            on,
            project: effective.file_project_for(path),
            ..PanelFile::default()
        };
        Some((file, effective.project_key))
    }

    /// Returns `scope` with any already-cached Vibest project folder applied.
    pub fn resolved_scope(&self, scope: &Scope) -> Scope {
        self.state.borrow().known_scope(scope)
    }
}

/// Outcome of resolving a file link inside an Attention question.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FoundFile {
    Ready(PanelFile, Option<FileMark>),
    /// The link names a folder, which does not open as a file does.
    Folder {
        file: PanelFile,
        why: String,
    },
    Missing(String),
    Unavailable(String),
}

/// Resolves a file link strictly confined to `scope`'s allowed roots on `scope.machine`, searching the Vibest project
/// folder first when `scope.prefer_project_base` is set.
pub fn find_confined_file(store: &Store, scope: Scope, link: String) -> Job<FoundFile> {
    store
        .work()
        .start(confined_file(store.client().clone(), store.exec().clone(), scope, link))
}

/// The work of [`find_confined_file`].
pub(crate) async fn confined_file(client: Client, exec: Exec, scope: Scope, link: String) -> FoundFile {
    let Some(on) = scope.machine.panel_on() else {
        return FoundFile::Unavailable("This machine cannot be reached.".into());
    };
    let effective = if let Some((environment_id, project_id, label)) = &scope.vibest_project {
        let dir = client
            .project_current(&Target::project(environment_id, project_id))
            .await
            .ok()
            .map(|folder| folder.directory);
        apply_folder(&scope, dir.as_deref(), label)
    } else {
        scope
    };
    let roots = effective.root_refs();
    let candidates = resolve_file_candidates(effective.base.as_deref(), &roots, &link);
    if roots.is_empty() || candidates.is_empty() {
        return FoundFile::Missing(format!("Cannot find {link}."));
    }
    let command = confined_command(
        on.as_deref(),
        FIND_CONFINED,
        "markdown-link",
        &roots,
        candidates.iter().map(|(path, _)| path.as_str()),
    );
    let output = match exec.run(command).await {
        Ok(output) => output,
        Err(why) => return FoundFile::Unavailable(why),
    };
    let text = output.text();
    let mut fields = text.splitn(3, '\0');
    let number: Option<usize> = fields.next().and_then(|n| n.parse().ok());
    let (Some(number), Some(kind), Some(path)) = (number, fields.next(), fields.next()) else {
        return FoundFile::Missing(format!("Cannot find {link}."));
    };
    if kind == "folder" {
        let file = PanelFile {
            path: path.into(),
            on,
            ..PanelFile::default()
        };
        let why = format!("{link} is a folder.");
        return FoundFile::Folder { file, why };
    }
    let lines = number
        .checked_sub(1)
        .and_then(|idx| candidates.get(idx).and_then(|(_, lines)| lines.clone()));
    let mut file = PanelFile {
        path: path.into(),
        on,
        project: effective.file_project_for(path),
        ..PanelFile::default()
    };
    file.as_text = lines.is_some() && is_image(&file.path);
    FoundFile::Ready(file, lines.map(FileMark::Lines))
}

pub(crate) fn apply_folder(scope: &Scope, dir: Option<&str>, label: &str) -> Scope {
    let mut effective = scope.clone();
    effective.vibest_project = None;
    if let Some(dir) = dir.filter(|dir| !dir.is_empty()) {
        if effective.prefer_project_base || effective.base.is_none() {
            effective.base = Some(dir.to_owned());
        }
        if !effective.roots.iter().any(|root| root == dir) {
            if effective.prefer_project_base {
                effective.roots.insert(0, dir.to_owned());
            } else {
                effective.roots.push(dir.to_owned());
            }
        }
        if effective.project.is_none() {
            effective.project = Some(FileProject {
                directory: dir.to_owned(),
                label: label.to_owned(),
            });
        }
    }
    effective
}

fn reduce_paths(resolved: &[String], mut state_of: impl FnMut(&str) -> LinkFileState) -> LinkFileState {
    if resolved.is_empty() {
        return LinkFileState::Unknown;
    }
    let mut missing = 0usize;
    for path in resolved {
        match state_of(path) {
            LinkFileState::Folder => return LinkFileState::Folder,
            LinkFileState::File => return LinkFileState::File,
            LinkFileState::Missing => missing += 1,
            LinkFileState::Unknown => {}
        }
    }
    if missing == resolved.len() {
        LinkFileState::Missing
    } else {
        LinkFileState::Unknown
    }
}

fn evict<K: Eq + std::hash::Hash + Clone, V>(map: &mut HashMap<K, V>, cap: usize, seen_of: impl Fn(&V) -> Option<u64>) {
    while map.len() >= cap {
        let oldest = map
            .iter()
            .filter_map(|(key, entry)| seen_of(entry).map(|seen| (key.clone(), seen)))
            .min_by_key(|(_, seen)| *seen)
            .map(|(key, _)| key);
        let Some(key) = oldest else { break };
        map.remove(&key);
    }
}

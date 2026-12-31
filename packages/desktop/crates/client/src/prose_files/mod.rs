//! Shared loader and resolver for local pictures and file paths named in Markdown across documents, notes, replies,
//! pull requests, workflows, and Hub pages.

mod confined;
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
use vibest_state::markdown_files::{ImageFile, Machine, Scope, resolve_code_path, resolve_file_candidates, resolve_in};
use vibest_state::panel_tabs::{FileMark, FileProject, PanelFile};

use crate::exec::Exec;
use crate::preview::is_image;
use crate::store::Store;
use crate::work::{Job, Work};

use confined::{EXISTS_CONFINED, READ_CONFINED_IMAGE, parse_image_output};
pub(crate) use confined::{FIND_CONFINED, confined_command};
pub use scopes::{
    scope_attention, scope_document, scope_hub, scope_notes, scope_project, scope_session, scope_workflow,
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
    Checking,
    Found { seen: u64 },
    Missing { seen: u64 },
}

struct PathBatch {
    machine: Machine,
    roots: Vec<String>,
    paths: Vec<String>,
    job: Job<Vec<bool>>,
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

/// Shared cache of Markdown local pictures, file existence checks, and Vibest project folder paths.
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

    /// Whether no image read, file existence check, or project-folder lookup is in flight.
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
                    let entry = match results.get(idx).copied().unwrap_or(false) {
                        true => PathEntry::Found { seen },
                        false => PathEntry::Missing { seen },
                    };
                    state
                        .paths
                        .insert((batch.machine.clone(), batch.roots.clone(), path), entry);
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

    /// Returns the subset of `candidates` confirmed to exist as confined files on disk, checking uncached ones in one
    /// batch.
    pub fn lookup_code_paths(&self, store: &Store, scope: &Scope, candidates: &[String]) -> HashSet<String> {
        self.lookup_code_paths_with(store.client(), store.exec(), store.work(), scope, candidates)
    }

    fn lookup_code_paths_with(
        &self,
        client: &Client,
        exec: &Exec,
        work: &Work,
        scope: &Scope,
        candidates: &[String],
    ) -> HashSet<String> {
        if candidates.is_empty() || scope.machine == Machine::Unavailable {
            return HashSet::new();
        }
        let mut state = self.state.borrow_mut();
        let Some(effective) = state.resolve_folder(client, work, scope) else {
            return HashSet::new();
        };
        let Some(on) = effective.machine.panel_on() else {
            return HashSet::new();
        };
        let roots = effective.root_refs();
        if roots.is_empty() {
            return HashSet::new();
        }
        let mut found = HashSet::new();
        let mut to_check = Vec::new();
        let mut queued = HashSet::new();
        let tick = state.bump();
        for candidate in candidates {
            let resolved = resolve_code_path(effective.base.as_deref(), &roots, candidate);
            let mut matched = false;
            for path in resolved {
                let key = (effective.machine.clone(), effective.roots.clone(), path.clone());
                match state.paths.get_mut(&key) {
                    Some(PathEntry::Found { seen }) => {
                        *seen = tick;
                        matched = true;
                        break;
                    }
                    Some(PathEntry::Missing { seen }) => {
                        *seen = tick;
                    }
                    Some(PathEntry::Checking) => {}
                    None => {
                        if queued.insert(path.clone()) {
                            to_check.push(path);
                        }
                    }
                }
            }
            if matched {
                found.insert(candidate.clone());
            }
        }
        if !to_check.is_empty() {
            for path in &to_check {
                state.paths.insert(
                    (effective.machine.clone(), effective.roots.clone(), path.clone()),
                    PathEntry::Checking,
                );
            }
            evict(&mut state.paths, PATH_CAP + 1, |entry| match entry {
                PathEntry::Found { seen } | PathEntry::Missing { seen } => Some(*seen),
                PathEntry::Checking => None,
            });
            let command = confined_command(
                on.as_deref(),
                EXISTS_CONFINED,
                "exists",
                &roots,
                to_check.iter().map(String::as_str),
            );
            let exec = exec.clone();
            let count = to_check.len();
            let job = work.start(async move {
                match exec.run(command).await {
                    Ok(output) if output.ok() => output.text().lines().map(|line| line.trim() == "1").collect(),
                    _ => vec![false; count],
                }
            });
            state.path_batches.push(PathBatch {
                machine: effective.machine,
                roots: effective.roots,
                paths: to_check,
                job,
            });
        }
        found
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
    let client = store.client().clone();
    let exec = store.exec().clone();
    store.work().start(async move {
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
    })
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

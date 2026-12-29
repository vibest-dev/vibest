//! Shared loader and resolver for local pictures and inline-code file paths named in Markdown across documents, notes,
//! replies, pull requests, workflows, and Hub pages.

mod favicons;
mod scopes;

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use vibest_api::{Client, Target};
use vibest_kernel::Slot;
use vibest_state::identity::ProjectKey;
use vibest_state::markdown_files::{Scope, resolve_code_path, resolve_in};
use vibest_state::panel_tabs::{FileProject, PanelFile};

use crate::exec::{Command, Exec};
use crate::preview::{Content, is_image, read_file};
use crate::store::{LinkPlace, Store};
use crate::work::{Job, Work};

pub use scopes::{scope_document, scope_hub, scope_notes, scope_project, scope_session};

const IMAGE_CAP: usize = 64;
const PATH_CAP: usize = 512;
const FOLDER_CAP: usize = 32;

/// Checks each path argument for an existing regular file (following symlinks), printing `1` or `0` per line.
const EXISTS: &str = r#"for path do
  case $path in
    "~/"*) path=$HOME/${path#"~/"} ;;
    '$HOME/'*) path=$HOME/${path#'$HOME/'} ;;
    '$PWD/'*) path=${path#'$PWD/'} ;;
  esac
  if [ -f "$path" ]; then printf '1\n'; else printf '0\n'; fi
done"#;

/// What is known about a local picture named in Markdown.
#[derive(Clone, Debug)]
pub enum ImageLookup {
    /// A file read or project-folder lookup is still in flight.
    Loading,
    /// Not found on disk or not an image.
    Missing,
    /// Image bytes and resolved disk path, with a monotonic cache id for UI decode caching.
    Ready { id: u64, path: String, bytes: Arc<[u8]> },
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
    on: Option<String>,
    paths: Vec<String>,
    job: Job<Vec<bool>>,
}

#[derive(Default)]
struct State {
    next_id: u64,
    tick: u64,
    folders: HashMap<(String, String), FolderEntry>,
    images: HashMap<(Option<String>, Vec<String>), ImageEntry>,
    favicons: favicons::Favicons,
    paths: HashMap<(Option<String>, String), PathEntry>,
    path_batches: Vec<PathBatch>,
}

impl State {
    fn bump(&mut self) -> u64 {
        self.tick += 1;
        self.tick
    }

    fn resolve_folder(&mut self, client: &Client, work: &Work, scope: &Scope) -> Option<Scope> {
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
        evict_folders(&mut self.folders);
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

/// Shared cache of Markdown local pictures, inline-code file checks, and Vibest project folder paths.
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
            || state.favicons.has_news()
            || state.path_batches.iter().any(|batch| batch.job.is_ready())
    }

    /// Whether no image read, file existence check, favicon fetch, or project-folder lookup is in flight.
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
            && state.favicons.ready()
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

        changed |= state.favicons.poll(&mut state.next_id, seen);

        let mut pending = Vec::with_capacity(state.path_batches.len());
        for mut batch in std::mem::take(&mut state.path_batches) {
            if let Some(results) = batch.job.take() {
                for (idx, path) in batch.paths.into_iter().enumerate() {
                    let entry = match results.get(idx).copied().unwrap_or(false) {
                        true => PathEntry::Found { seen },
                        false => PathEntry::Missing { seen },
                    };
                    state.paths.insert((batch.on.clone(), path), entry);
                }
                changed = true;
            } else {
                pending.push(batch);
            }
        }
        state.path_batches = pending;
        changed
    }

    /// Returns the effective `Scope` (with the Vibest project folder applied if known), or `None` while still fetching it.
    pub fn effective_scope(&self, store: &Store, scope: &Scope) -> Option<Scope> {
        self.state
            .borrow_mut()
            .resolve_folder(store.client(), store.work(), scope)
    }

    /// Looks up a local picture named in Markdown, starting a background read if not yet cached.
    pub fn lookup_image(&self, store: &Store, scope: &Scope, src: &str) -> ImageLookup {
        self.lookup_image_with(store.client(), store.exec(), store.work(), scope, src)
    }

    fn lookup_image_with(&self, client: &Client, exec: &Exec, work: &Work, scope: &Scope, src: &str) -> ImageLookup {
        let mut state = self.state.borrow_mut();
        let Some(effective) = state.resolve_folder(client, work, scope) else {
            return ImageLookup::Loading;
        };
        let roots = effective.root_refs();
        let candidates: Vec<String> = resolve_in(effective.base.as_deref(), &roots, src)
            .into_iter()
            .filter(|path| is_image(path))
            .collect();
        if candidates.is_empty() {
            return ImageLookup::Missing;
        }
        let key = (effective.on.clone(), candidates.clone());
        if let Some(entry) = state.images.get_mut(&key) {
            return match entry {
                ImageEntry::Loading(_) => ImageLookup::Loading,
                ImageEntry::Missing { seen } => {
                    state.tick += 1;
                    *seen = state.tick;
                    ImageLookup::Missing
                }
                ImageEntry::Ready { id, path, bytes, seen } => {
                    state.tick += 1;
                    *seen = state.tick;
                    ImageLookup::Ready {
                        id: *id,
                        path: path.clone(),
                        bytes: bytes.clone(),
                    }
                }
            };
        }
        evict_images(&mut state.images);
        let exec = exec.clone();
        let on = effective.on.clone();
        let job = work.start(async move {
            for path in candidates {
                let file = PanelFile {
                    path: path.clone(),
                    on: on.clone(),
                    ..PanelFile::default()
                };
                if let Content::Image(bytes) = read_file(&exec, &file).await {
                    return Some((path, bytes));
                }
            }
            None
        });
        state.images.insert(key, ImageEntry::Loading(job));
        ImageLookup::Loading
    }

    /// Looks up a cached favicon for `host`, fetching it asynchronously via `curl` when missing.
    pub fn lookup_favicon(&self, store: &Store, host: &str) -> ImageLookup {
        self.lookup_favicon_with(store.exec(), store.work(), host)
    }

    fn lookup_favicon_with(&self, exec: &Exec, work: &Work, host: &str) -> ImageLookup {
        let mut state = self.state.borrow_mut();
        let state = &mut *state;
        state.favicons.lookup(exec, work, host, &mut state.tick)
    }

    /// Returns the subset of `candidates` confirmed to exist as files on disk, checking uncached ones in one batch.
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
        if candidates.is_empty() {
            return HashSet::new();
        }
        let mut state = self.state.borrow_mut();
        let Some(effective) = state.resolve_folder(client, work, scope) else {
            return HashSet::new();
        };
        let roots = effective.root_refs();
        let mut found = HashSet::new();
        let mut to_check = Vec::new();
        let mut queued = HashSet::new();
        let tick = state.bump();
        for candidate in candidates {
            let resolved = resolve_code_path(effective.base.as_deref(), &roots, candidate);
            let mut matched = false;
            for path in resolved {
                let key = (effective.on.clone(), path.clone());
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
                state
                    .paths
                    .insert((effective.on.clone(), path.clone()), PathEntry::Checking);
            }
            evict_paths(&mut state.paths);
            let exec = exec.clone();
            let on = effective.on.clone();
            let paths = to_check.clone();
            let job = work.start(async move {
                let command = {
                    let argv: Vec<&str> = ["sh", "-c", EXISTS, "exists"]
                        .into_iter()
                        .chain(paths.iter().map(String::as_str))
                        .collect();
                    Command::new(on.as_deref(), None, &argv)
                };
                match exec.run(command).await {
                    Ok(output) if output.ok() => output.text().lines().map(|line| line.trim() == "1").collect(),
                    _ => vec![false; paths.len()],
                }
            });
            state.path_batches.push(PathBatch {
                on: effective.on,
                paths: to_check,
                job,
            });
        }
        found
    }

    /// Builds the `PanelFile` and target project key to open a shown Markdown picture as a file.
    pub fn picture_file(&self, scope: &Scope, path: &str) -> (PanelFile, Option<ProjectKey>) {
        let effective = self.state.borrow().known_scope(scope);
        let file = PanelFile {
            path: path.into(),
            on: effective.on.clone(),
            project: effective.file_project_for(path),
            ..PanelFile::default()
        };
        (file, effective.project_key)
    }

    /// Builds the `LinkPlace` to open a local Markdown link or backtick file path.
    pub fn link_place(&self, scope: &Scope) -> LinkPlace {
        let effective = self.state.borrow().known_scope(scope);
        LinkPlace {
            on: effective.on,
            base: effective.base,
            extra_roots: effective.roots,
            project: effective.project,
            project_key: effective.project_key,
            vibest_project: effective.vibest_project,
            prefer_project_base: effective.prefer_project_base,
        }
    }
}

fn apply_folder(scope: &Scope, dir: Option<&str>, label: &str) -> Scope {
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

fn evict_folders(map: &mut HashMap<(String, String), FolderEntry>) {
    while map.len() >= FOLDER_CAP {
        let oldest = map
            .iter()
            .filter_map(|(key, entry)| match entry {
                FolderEntry::Known { seen, .. } => Some((key.clone(), *seen)),
                FolderEntry::Loading(_) => None,
            })
            .min_by_key(|(_, seen)| *seen)
            .map(|(key, _)| key);
        let Some(key) = oldest else { break };
        map.remove(&key);
    }
}

fn evict_images(map: &mut HashMap<(Option<String>, Vec<String>), ImageEntry>) {
    while map.len() >= IMAGE_CAP {
        let oldest = map
            .iter()
            .filter_map(|(key, entry)| match entry {
                ImageEntry::Ready { seen, .. } | ImageEntry::Missing { seen } => Some((key.clone(), *seen)),
                ImageEntry::Loading(_) => None,
            })
            .min_by_key(|(_, seen)| *seen)
            .map(|(key, _)| key);
        let Some(key) = oldest else { break };
        map.remove(&key);
    }
}

fn evict_paths(map: &mut HashMap<(Option<String>, String), PathEntry>) {
    while map.len() > PATH_CAP {
        let oldest = map
            .iter()
            .filter_map(|(key, entry)| match entry {
                PathEntry::Found { seen } | PathEntry::Missing { seen } => Some((key.clone(), *seen)),
                PathEntry::Checking => None,
            })
            .min_by_key(|(_, seen)| *seen)
            .map(|(key, _)| key);
        let Some(key) = oldest else { break };
        map.remove(&key);
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tokio::sync::Notify;

    use super::*;
    use crate::exec::Output;
    use crate::fake::FakeVibestd;

    fn work() -> (Work, Arc<Notify>) {
        let woken = Arc::new(Notify::new());
        let wake = {
            let woken = woken.clone();
            Arc::new(move || woken.notify_one())
        };
        (Work::new(tokio::runtime::Handle::current(), wake), woken)
    }

    async fn settle(files: &mut ProseFiles, woken: &Notify) {
        while !files.ready() {
            if files.has_news() {
                files.poll();
            } else {
                woken.notified().await;
                files.poll();
            }
        }
    }

    #[tokio::test]
    async fn images_resolve_relative_to_document_and_project_folder() {
        let vibestd = FakeVibestd::from_state_fixture(&json!({
            "answers": {
                "GET /api/project/current": {
                    "directory": "/home/me/.vibest/projects/prj_1",
                    "preferences": "/home/me/.vibest/projects/prj_1/preferences.md",
                    "notes": "/home/me/.vibest/projects/prj_1/notes.md",
                    "memory": "/home/me/.vibest/projects/prj_1/memory",
                    "artifacts": "/home/me/.vibest/projects/prj_1/artifacts"
                }
            }
        }));
        let exec = Exec::fake(|command| {
            let path = command.argv.last().map(String::as_str).unwrap_or_default();
            match path {
                "/work/docs/chart.svg" | "/home/me/.vibest/projects/prj_1/artifacts/shot.png" => Output {
                    code: Some(0),
                    stdout: path.as_bytes().to_vec(),
                    ..Output::default()
                },
                _ => Output {
                    code: Some(3),
                    ..Output::default()
                },
            }
        });
        let (work, woken) = work();
        let client = vibestd.client();
        let mut files = ProseFiles::default();
        let scope = Scope {
            base: Some("/work/docs".into()),
            roots: vec!["/work".into()],
            vibest_project: Some(("env_1".into(), "prj_1".into(), "cards".into())),
            ..Scope::default()
        };

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "chart.svg"),
            ImageLookup::Loading
        ));
        settle(&mut files, &woken).await;

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "chart.svg"),
            ImageLookup::Loading
        ));
        settle(&mut files, &woken).await;

        let ImageLookup::Ready { path, bytes, .. } =
            files.lookup_image_with(&client, &exec, &work, &scope, "chart.svg")
        else {
            panic!("expected ready chart.svg");
        };
        assert_eq!(path, "/work/docs/chart.svg");
        assert_eq!(&bytes[..], b"/work/docs/chart.svg");

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "artifacts/shot.png"),
            ImageLookup::Loading
        ));
        settle(&mut files, &woken).await;

        let ImageLookup::Ready { path, .. } =
            files.lookup_image_with(&client, &exec, &work, &scope, "artifacts/shot.png")
        else {
            panic!("expected ready project artifact");
        };
        assert_eq!(path, "/home/me/.vibest/projects/prj_1/artifacts/shot.png");

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "missing.png"),
            ImageLookup::Loading
        ));
        settle(&mut files, &woken).await;
        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "missing.png"),
            ImageLookup::Missing
        ));
    }

    #[tokio::test]
    async fn code_paths_are_checked_in_one_batch() {
        let vibestd = FakeVibestd::default();
        let exec = Exec::fake(|command| {
            let mut out = String::new();
            for path in command.argv.iter().skip(4) {
                out.push_str(if path == "/work/src/main.rs" { "1\n" } else { "0\n" });
            }
            Output {
                code: Some(0),
                stdout: out.into_bytes(),
                ..Output::default()
            }
        });
        let (work, woken) = work();
        let client = vibestd.client();
        let mut files = ProseFiles::default();
        let scope = Scope {
            base: Some("/work".into()),
            roots: vec!["/work".into()],
            ..Scope::default()
        };
        let candidates = vec!["src/main.rs:12".into(), "src/nope.rs".into()];
        assert!(
            files
                .lookup_code_paths_with(&client, &exec, &work, &scope, &candidates)
                .is_empty()
        );
        settle(&mut files, &woken).await;
        let found = files.lookup_code_paths_with(&client, &exec, &work, &scope, &candidates);
        assert!(found.contains("src/main.rs:12"));
        assert!(!found.contains("src/nope.rs"));
    }

    #[tokio::test]
    async fn favicons_are_fetched_and_cached_by_host() {
        let exec = Exec::fake(|command| {
            let url = command.argv.last().map(String::as_str).unwrap_or_default();
            if url.contains("domain=example.com") {
                Output {
                    code: Some(0),
                    stdout: b"<svg/>".to_vec(),
                    ..Output::default()
                }
            } else {
                Output {
                    code: Some(6),
                    ..Output::default()
                }
            }
        });
        let (work, woken) = work();
        let mut files = ProseFiles::default();

        assert!(matches!(
            files.lookup_favicon_with(&exec, &work, "example.com"),
            ImageLookup::Loading
        ));
        assert!(matches!(
            files.lookup_favicon_with(&exec, &work, "offline.invalid"),
            ImageLookup::Loading
        ));
        settle(&mut files, &woken).await;

        let ImageLookup::Ready { bytes, .. } = files.lookup_favicon_with(&exec, &work, "example.com") else {
            panic!("expected ready favicon");
        };
        assert_eq!(&bytes[..], b"<svg/>");
        assert!(matches!(
            files.lookup_favicon_with(&exec, &work, "offline.invalid"),
            ImageLookup::Missing
        ));
    }
}

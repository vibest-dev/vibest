//! Shared loader and resolver for local pictures and file paths named in Markdown across documents, notes, replies,
//! pull requests, workflows, and Hub pages.

mod confined;
mod scopes;

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use vibest_api::{Client, Target};
use vibest_kernel::Slot;
use vibest_state::identity::ProjectKey;
use vibest_state::markdown_files::{ImageFile, Machine, Scope, resolve_code_path, resolve_in};
use vibest_state::panel_tabs::{FileProject, PanelFile};

use crate::exec::{Command, Exec};
use crate::preview::is_image;
use crate::store::Store;
use crate::work::{Job, Work};

pub(crate) use confined::FIND_CONFINED;
use confined::{EXISTS_CONFINED, READ_CONFINED_IMAGE, parse_image_output};
pub use scopes::{scope_document, scope_hub, scope_notes, scope_project, scope_session, scope_workflow};

const IMAGE_CAP: usize = 64;
const PATH_CAP: usize = 512;
const FOLDER_CAP: usize = 32;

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

#[derive(Default)]
struct State {
    next_id: u64,
    tick: u64,
    folders: HashMap<(String, String), FolderEntry>,
    images: HashMap<(Machine, Vec<String>, Vec<String>), ImageEntry>,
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

    /// Returns the effective `Scope` (with the Vibest project folder applied if known), or `None` when unreachable or
    /// still fetching the project folder.
    pub fn effective_scope(&self, store: &Store, scope: &Scope) -> Option<Scope> {
        if scope.machine == Machine::Unavailable {
            return None;
        }
        self.state
            .borrow_mut()
            .resolve_folder(store.client(), store.work(), scope)
    }

    /// Looks up a local picture named in Markdown, starting a confined background read if not yet cached.
    pub fn lookup_image(&self, store: &Store, scope: &Scope, src: &str) -> ImageFile {
        self.lookup_image_with(store.client(), store.exec(), store.work(), scope, src)
    }

    fn lookup_image_with(&self, client: &Client, exec: &Exec, work: &Work, scope: &Scope, src: &str) -> ImageFile {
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
        if roots.is_empty() {
            return ImageFile::Missing;
        }
        let candidates: Vec<String> = resolve_in(effective.base.as_deref(), &roots, src)
            .into_iter()
            .filter(|path| is_image(path))
            .collect();
        if candidates.is_empty() {
            return ImageFile::Missing;
        }
        let key = (effective.machine.clone(), effective.roots.clone(), candidates.clone());
        if let Some(entry) = state.images.get_mut(&key) {
            return match entry {
                ImageEntry::Loading(_) => ImageFile::Loading,
                ImageEntry::Missing { seen } => {
                    state.tick += 1;
                    *seen = state.tick;
                    ImageFile::Missing
                }
                ImageEntry::Ready { id, path, bytes, seen } => {
                    state.tick += 1;
                    *seen = state.tick;
                    ImageFile::Ready {
                        id: *id,
                        path: path.clone(),
                        bytes: bytes.clone(),
                    }
                }
            };
        }
        evict_images(&mut state.images);
        let command = {
            let argv: Vec<&str> = ["sh", "-c", READ_CONFINED_IMAGE, "markdown-image"]
                .into_iter()
                .chain(roots.iter().copied())
                .chain(std::iter::once("--"))
                .chain(candidates.iter().map(String::as_str))
                .collect();
            Command::new(on.as_deref(), None, &argv)
        };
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
            evict_paths(&mut state.paths);
            let command = {
                let argv: Vec<&str> = ["sh", "-c", EXISTS_CONFINED, "exists"]
                    .into_iter()
                    .chain(roots.iter().copied())
                    .chain(std::iter::once("--"))
                    .chain(to_check.iter().map(String::as_str))
                    .collect();
                Command::new(on.as_deref(), None, &argv)
            };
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

fn evict_images(map: &mut HashMap<(Machine, Vec<String>, Vec<String>), ImageEntry>) {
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

fn evict_paths(map: &mut HashMap<(Machine, Vec<String>, String), PathEntry>) {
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
    use std::sync::atomic::{AtomicUsize, Ordering};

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

    fn split_args(argv: &[String]) -> (&[String], &[String]) {
        let rest = &argv[4..];
        let Some(sep) = rest.iter().position(|arg| arg == "--") else {
            panic!("missing -- separator");
        };
        (&rest[..sep], &rest[sep + 1..])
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
            assert_eq!(command.argv[3], "markdown-image");
            let (roots, candidates) = split_args(&command.argv);
            assert!(roots.iter().any(|r| r == "/work"));
            assert!(roots.iter().any(|r| r == "/home/me/.vibest/projects/prj_1"));
            for path in candidates {
                if matches!(
                    path.as_str(),
                    "/work/docs/chart.svg" | "/home/me/.vibest/projects/prj_1/artifacts/shot.png"
                ) {
                    let mut out = path.as_bytes().to_vec();
                    out.push(0);
                    out.extend_from_slice(b"\x89PNG\0payload");
                    return Output {
                        code: Some(0),
                        stdout: out,
                        ..Output::default()
                    };
                }
            }
            Output {
                code: Some(3),
                ..Output::default()
            }
        });
        let (work, woken) = work();
        let client = vibestd.client();
        let mut files = ProseFiles::default();
        let scope = Scope {
            machine: Machine::Local,
            base: Some("/work/docs".into()),
            roots: vec!["/work".into()],
            vibest_project: Some(("env_1".into(), "prj_1".into(), "cards".into())),
            ..Scope::default()
        };

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "chart.svg"),
            ImageFile::Loading
        ));
        settle(&mut files, &woken).await;

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "chart.svg"),
            ImageFile::Loading
        ));
        settle(&mut files, &woken).await;

        let ImageFile::Ready { path, bytes, .. } = files.lookup_image_with(&client, &exec, &work, &scope, "chart.svg")
        else {
            panic!("expected ready chart.svg");
        };
        assert_eq!(path, "/work/docs/chart.svg");
        assert_eq!(&bytes[..], b"\x89PNG\0payload");

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "artifacts/shot.png"),
            ImageFile::Loading
        ));
        settle(&mut files, &woken).await;

        let ImageFile::Ready { path, .. } =
            files.lookup_image_with(&client, &exec, &work, &scope, "artifacts/shot.png")
        else {
            panic!("expected ready project artifact");
        };
        assert_eq!(path, "/home/me/.vibest/projects/prj_1/artifacts/shot.png");

        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "missing.png"),
            ImageFile::Loading
        ));
        settle(&mut files, &woken).await;
        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &scope, "missing.png"),
            ImageFile::Missing
        ));
    }

    #[tokio::test]
    async fn code_paths_are_checked_in_one_batch() {
        let vibestd = FakeVibestd::default();
        let exec = Exec::fake(|command| {
            assert_eq!(command.argv[3], "exists");
            let (roots, candidates) = split_args(&command.argv);
            assert_eq!(roots, ["/work"]);
            let mut out = String::new();
            for path in candidates {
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
            machine: Machine::Local,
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
    async fn unavailable_machine_and_escaping_paths_run_no_commands() {
        let vibestd = FakeVibestd::default();
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let exec = Exec::fake(move |_| {
            count.fetch_add(1, Ordering::SeqCst);
            Output::default()
        });
        let (work, _woken) = work();
        let client = vibestd.client();
        let files = ProseFiles::default();

        let away = Scope {
            machine: Machine::Unavailable,
            base: Some("/work".into()),
            roots: vec!["/work".into()],
            ..Scope::default()
        };
        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &away, "chart.svg"),
            ImageFile::Missing
        ));
        assert!(
            files
                .lookup_code_paths_with(&client, &exec, &work, &away, &["src/main.rs".into()])
                .is_empty()
        );
        assert!(files.picture_file(&away, "/work/chart.svg").is_none());

        let local = Scope {
            machine: Machine::Local,
            base: Some("/work".into()),
            roots: vec!["/work".into()],
            ..Scope::default()
        };
        assert!(matches!(
            files.lookup_image_with(&client, &exec, &work, &local, "../secret.png"),
            ImageFile::Missing
        ));
        assert!(
            files
                .lookup_code_paths_with(
                    &client,
                    &exec,
                    &work,
                    &local,
                    &["/etc/passwd".into(), "~/secret.rs".into(), "../outside.rs".into()],
                )
                .is_empty()
        );
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }
}

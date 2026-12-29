//! From apps/vibest-desktop/crates/app/src/ui/panel/files/folder.rs; changed: its reads are jobs, and what they find is taken by `poll`.
//!
//! The folder behind the Files page: what is in it and in its open folders, the marks git gives, and the names of all its
//! files for the search. It reads again when the disk changes.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use tokio::sync::mpsc;
use vibest_state::changes::FileStatus;
use vibest_state::file_meta::{
    FolderEntry, Marks, PROJECT_FILES, RepoFiles, TreeRoot, file_marks, folder_entries, found_files, tracked_files,
};
use vibest_state::model::locale_compare;

use crate::exec::{Command, Exec};
use crate::watch_files::{Watch, due};
use crate::work::{Job, Wake, Work};

/// How many entries of a folder are shown.
pub const PER_FOLDER: usize = 500;

/// Lists `$1`: `d` or `f` and the name of each entry, one more than is shown.
const LIST: &str = r#"n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do
  [ -e "$p" ] || [ -L "$p" ] || continue
  name=${p##*/}; [ "$name" = .git ] && continue
  if [ -d "$p" ]; then kind=d; else kind=f; fi
  printf "%s\0%s\0" "$kind" "$name"
  n=$((n+1)); [ "$n" -gt 500 ] && break
done; test -d "$1""#;

/// Files below the given roots, without the folders tools fill.
pub(crate) const WALK: &str = r#"find "$@" \( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \) -prune -o -type f"#;

/// What comes while the folder is followed and read.
enum Found {
    /// The folder should be read again.
    Due {
        changed: bool,
        /// A real filesystem watcher event fired (not a periodic timer tick).
        disk: bool,
    },
    Listed(String, Result<Vec<FolderEntry>, String>),
}

/// Where the jobs leave it for the window.
#[derive(Clone)]
struct Finds {
    sender: mpsc::UnboundedSender<Found>,
    wake: Wake,
}

impl Finds {
    fn send(&self, found: Found) {
        if self.sender.send(found).is_ok() {
            (self.wake)();
        }
    }
}

pub struct Folder {
    exec: Exec,
    work: Work,
    finds: Finds,
    found: mpsc::UnboundedReceiver<Found>,
    root: TreeRoot,
    /// By the path from the root, which is "".
    entries: HashMap<String, Vec<FolderEntry>>,
    open: BTreeSet<String>,
    /// The folders left open in the roots shown before, by their key.
    left_open: HashMap<String, BTreeSet<String>>,
    marks: Marks,
    /// The names of all files, for a search.
    files: Option<RepoFiles>,
    /// A search is on: the names are read with the folder.
    searched: bool,
    /// A disk event or a change to a known listing or its Git marks in this poll.
    pub(crate) changed: bool,
    /// A real local disk event or a change to a known listing or its Git marks in this poll.
    pub(crate) media_changed: bool,
    /// Why the folder cannot be shown.
    problem: Option<String>,
    /// Reads all of it: the marks, and the names when a search asked for them.
    reading: Option<Job<(Marks, Option<RepoFiles>)>>,
    /// How long the last read took, in milliseconds.
    took: Arc<AtomicU64>,
    finding: Option<Job<RepoFiles>>,
    following: Option<Job<()>>,
}

fn channel(work: &Work) -> (Finds, mpsc::UnboundedReceiver<Found>) {
    let (sender, found) = mpsc::unbounded_channel();
    let wake = work.wake();
    (Finds { sender, wake }, found)
}

impl Folder {
    pub fn new(exec: Exec, work: Work) -> Folder {
        let (finds, found) = channel(&work);
        Folder {
            exec,
            work,
            finds,
            found,
            root: TreeRoot::default(),
            entries: HashMap::new(),
            open: BTreeSet::new(),
            left_open: HashMap::new(),
            marks: Marks::default(),
            files: None,
            searched: false,
            changed: false,
            media_changed: false,
            problem: None,
            reading: None,
            took: Arc::default(),
            finding: None,
            following: None,
        }
    }

    /// Whether something was found since the last `poll`.
    pub fn has_news(&self) -> bool {
        let is_read = self.reading.as_ref().is_some_and(Job::is_ready);
        let are_found = self.finding.as_ref().is_some_and(Job::is_ready);
        is_read || are_found || !self.found.is_empty()
    }

    /// Takes what was found, and tells whether all of the folder was read again.
    pub fn poll(&mut self) -> bool {
        self.changed = false;
        self.media_changed = false;
        while let Ok(found) = self.found.try_recv() {
            match found {
                Found::Due { changed, disk } => {
                    self.changed |= changed;
                    self.media_changed |= disk;
                    if self.reading.is_none() {
                        self.refresh();
                    }
                }
                Found::Listed(folder, listed) => self.listed(folder, listed),
            }
        }
        if let Some(files) = self.finding.as_mut().and_then(Job::take) {
            self.files = Some(files);
            self.finding = None;
        }
        let Some((marks, files)) = self.reading.as_mut().and_then(Job::take) else {
            return false;
        };
        self.reading = None;
        let marks_changed = self.marks != marks;
        self.changed |= marks_changed;
        self.media_changed |= marks_changed;
        self.marks = marks;
        if self.searched && files.is_some() {
            self.files = files;
        }
        true
    }

    pub fn root(&self) -> &TreeRoot {
        &self.root
    }

    /// None while the folder is not listed yet.
    pub fn entries(&self, folder: &str) -> Option<&[FolderEntry]> {
        self.entries.get(folder).map(Vec::as_slice)
    }

    pub fn is_open(&self, folder: &str) -> bool {
        self.open.contains(folder)
    }

    pub fn any_open(&self) -> bool {
        !self.open.is_empty()
    }

    pub fn marks(&self) -> &Marks {
        &self.marks
    }

    pub fn mark(&self, path: &str) -> Option<FileStatus> {
        self.marks.marks.get(&self.root.file(path).path).copied()
    }

    pub fn files(&self) -> Option<&RepoFiles> {
        self.files.as_ref()
    }

    pub fn problem(&self) -> Option<&str> {
        self.problem.as_deref()
    }

    /// A folder has more entries than are shown.
    pub fn is_cut(&self) -> bool {
        self.entries.values().any(|entries| entries.len() > PER_FOLDER)
    }

    /// Shows this folder until `rest`, with the folders in it that were open the last time: reads it now, and whenever it
    /// may have changed.
    pub fn follow(&mut self, root: TreeRoot) {
        let same = root == self.root;
        if same && self.following.is_some() {
            return;
        }
        if !same {
            let open = self.left_open.remove(&root.key).unwrap_or_default();
            let left = std::mem::replace(&mut self.root, root);
            self.left_open.insert(left.key, std::mem::replace(&mut self.open, open));
            self.entries.clear();
            self.marks = Marks::default();
            self.files = None;
            self.finding = None;
            self.reading = None;
            self.took = Arc::default();
            self.problem = None;
            // What is still on its way is of the folder before.
            (self.finds, self.found) = channel(&self.work);
        }
        let here = self.root.cwd.clone().filter(|_| self.root.on.is_none());
        let (finds, took) = (self.finds.clone(), self.took.clone());
        self.following = Some(self.work.start(async move {
            let watch = here.and_then(|folder| Watch::new(Path::new(&folder)));
            let has_watch = watch.is_some();
            finds.send(Found::Due {
                changed: false,
                disk: false,
            });
            loop {
                let took = Duration::from_millis(took.load(Ordering::Relaxed));
                let changed = due(watch.as_ref(), took).await;
                finds.send(Found::Due {
                    changed,
                    disk: has_watch && changed,
                });
            }
        }));
    }

    /// The page is not shown any more: what is not read yet is left.
    pub fn rest(&mut self) {
        self.following = None;
        self.reading = None;
        self.finding = None;
    }

    /// Reads the open folders, the ones not listed yet first, then the marks, and the names while a search is on.
    pub fn refresh(&mut self) {
        if self.root.cwd.is_none() {
            self.reading = None;
            return;
        }
        let (exec, root, finds_names) = (self.exec.clone(), self.root.clone(), self.searched);
        let mut folders: Vec<String> = std::iter::once(String::new())
            .chain(self.open.iter().cloned())
            .collect();
        folders.sort_by_key(|folder| self.entries.contains_key(folder));
        let (finds, took) = (self.finds.clone(), self.took.clone());
        self.reading = Some(self.work.start(async move {
            let start = Instant::now();
            for folder in folders {
                let listed = list(&exec, &root, &folder).await;
                finds.send(Found::Listed(folder, listed));
            }
            let marks = marks(&exec, &root).await;
            let files = match finds_names {
                true => Some(find(&exec, &root).await),
                false => None,
            };
            let millis = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);
            took.store(millis, Ordering::Relaxed);
            (marks, files)
        }));
    }

    fn listed(&mut self, folder: String, listed: Result<Vec<FolderEntry>, String>) {
        if folder.is_empty() {
            self.problem = listed.as_ref().err().cloned();
        }
        match listed {
            Ok(entries) => {
                let diff = self.entries.get(&folder).is_some_and(|before| *before != entries);
                self.changed |= diff;
                self.media_changed |= diff;
                self.entries.insert(folder, entries);
            }
            // It is gone since the folder above it was listed.
            Err(_) => {
                self.open.remove(&folder);
                let removed = self.entries.remove(&folder).is_some();
                self.changed |= removed;
                self.media_changed |= removed;
            }
        }
    }

    /// A search begins or ends: the names of all files are there while it is on.
    pub fn search(&mut self, on: bool) {
        if on == self.searched {
            return;
        }
        self.searched = on;
        self.files = None;
        self.finding = None;
        if !on || self.root.cwd.is_none() {
            return;
        }
        let (exec, root) = (self.exec.clone(), self.root.clone());
        self.finding = Some(self.work.start(async move { find(&exec, &root).await }));
    }

    pub fn open(&mut self, folder: &str) {
        if self.open.insert(folder.into()) {
            self.refresh();
        }
    }

    /// Closes the folder and the ones in it.
    pub fn close(&mut self, folder: &str) {
        let inside = format!("{folder}/");
        self.open.retain(|open| open != folder && !open.starts_with(&inside));
    }

    pub fn close_all(&mut self) {
        self.open.clear();
    }

    /// Opens the folders a file is in.
    pub fn reveal(&mut self, path: &str) {
        let before = self.open.len();
        self.open
            .extend(path.match_indices('/').map(|(end, _)| path[..end].to_string()));
        if self.open.len() > before {
            self.refresh();
        }
    }
}

/// What is in a folder, folders first, or why it cannot be read.
pub async fn list_folder(exec: &Exec, on: Option<&str>, path: &str) -> Result<Vec<FolderEntry>, String> {
    let listing = exec
        .run(Command::new(on, None, &["sh", "-c", LIST, "files", path]))
        .await?;
    if !listing.ok() {
        return Err("Can't read this folder".into());
    }
    let mut entries = folder_entries(&listing.text());
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| locale_compare(&a.name, &b.name)));
    Ok(entries)
}

async fn list(exec: &Exec, root: &TreeRoot, folder: &str) -> Result<Vec<FolderEntry>, String> {
    let mut entries = list_folder(exec, root.on.as_deref(), &root.file(folder).path).await?;
    if root.project.is_some() && folder.is_empty() {
        entries.retain(|entry| PROJECT_FILES.contains(&entry.name.as_str()));
    }
    Ok(entries)
}

/// None are there for a folder without a repository.
async fn marks(exec: &Exec, root: &TreeRoot) -> Marks {
    let (on, cwd) = (root.on.as_deref(), root.cwd.as_deref().unwrap_or_default());
    let read = async {
        let top = exec.git(on, cwd, &["rev-parse", "--show-toplevel"]).await?;
        let args = [
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
        ];
        let status = exec.git(on, cwd, &args).await?;
        Ok::<_, String>(file_marks(&top, &status))
    };
    read.await.unwrap_or_default()
}

/// The files git knows or would add; without git, the ones on disk.
pub(crate) async fn find(exec: &Exec, root: &TreeRoot) -> RepoFiles {
    let (on, cwd) = (root.on.as_deref(), root.cwd.as_deref().unwrap_or_default());
    if root.project.is_none() {
        let args = ["ls-files", "--cached", "--others", "--exclude-standard", "-z"];
        if let Ok(listing) = exec.git(on, cwd, &args).await {
            return tracked_files(&listing);
        }
    }
    let script = format!(r#"{WALK} -print | sed "s|^\./||" | head -n 4001"#);
    let mut argv = vec!["sh", "-c", &script, "files"];
    match root.project {
        Some(_) => argv.extend(PROJECT_FILES),
        None => argv.push("."),
    }
    let found = exec.run(Command::new(on, Some(cwd), &argv)).await;
    found_files(&found.map(|output| output.text()).unwrap_or_default())
}

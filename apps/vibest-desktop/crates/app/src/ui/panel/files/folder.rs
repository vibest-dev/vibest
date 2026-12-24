//! The folder behind the Files page: what is in it and in its open folders, the marks git gives, and the names of all its
//! files for the search. It reads again when the disk changes.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::time::Duration;

use gpui_kit::{Context, EventEmitter, Task};
use vibest_state::changes::FileStatus;
use vibest_state::file_meta::{
    FolderEntry, Marks, PROJECT_FILES, RepoFiles, TreeRoot, file_marks, folder_entries, found_files, tracked_files,
};
use vibest_state::model::locale_compare;

use crate::exec::{Command, Exec};
use crate::watch_files::{Watch, due};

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

/// Lists the files below each folder of its arguments, without what tools fill.
const FIND: &str = r#"for root do
  [ -e "$root" ] || continue
  find "$root" \( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \) -prune -o -type f -print
done | sed "s|^\./||" | head -n 4001"#;

pub struct Folder {
    exec: Exec,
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
    /// Why the folder cannot be shown.
    problem: Option<String>,
    reading: Option<Task<()>>,
    /// How long the last read took.
    took: Duration,
    finding: Option<Task<()>>,
    following: Option<Task<()>>,
}

/// The folder was read again.
pub struct Reread;

impl EventEmitter<Reread> for Folder {}

impl Folder {
    pub fn new(exec: Exec) -> Folder {
        Folder {
            exec,
            root: TreeRoot::default(),
            entries: HashMap::new(),
            open: BTreeSet::new(),
            left_open: HashMap::new(),
            marks: Marks::default(),
            files: None,
            searched: false,
            problem: None,
            reading: None,
            took: Duration::ZERO,
            finding: None,
            following: None,
        }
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
    pub fn follow(&mut self, root: TreeRoot, cx: &mut Context<Self>) {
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
            self.took = Duration::ZERO;
            self.problem = None;
        }
        let here = self.root.cwd.clone().filter(|_| self.root.on.is_none());
        self.following = Some(cx.spawn(async move |this, cx| {
            let watch = here.and_then(|folder| Watch::new(Path::new(&folder)));
            loop {
                let took = this.update(cx, |this, cx| {
                    if this.reading.is_none() {
                        this.refresh(cx);
                    }
                    this.took
                });
                let Ok(took) = took else { return };
                due(watch.as_ref(), took, cx.background_executor()).await;
            }
        }));
        cx.notify();
    }

    /// The page is not shown any more: what is not read yet is left.
    pub fn rest(&mut self) {
        self.following = None;
        self.reading = None;
        self.finding = None;
    }

    /// Reads the open folders, the ones not listed yet first, then the marks, and the names while a search is on.
    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        if self.root.cwd.is_none() {
            self.reading = None;
            cx.notify();
            return;
        }
        let (exec, root, finds) = (self.exec.clone(), self.root.clone(), self.searched);
        let mut folders: Vec<String> = std::iter::once(String::new())
            .chain(self.open.iter().cloned())
            .collect();
        folders.sort_by_key(|folder| self.entries.contains_key(folder));
        self.reading = Some(cx.spawn(async move |this, cx| {
            let start = cx.background_executor().now();
            for folder in folders {
                let listed = list(&exec, &root, &folder).await;
                let _ = this.update(cx, |this, cx| this.listed(folder, listed, cx));
            }
            let marks = marks(&exec, &root).await;
            let files = match finds {
                true => Some(find(&exec, &root).await),
                false => None,
            };
            let took = cx.background_executor().now() - start;
            let _ = this.update(cx, |this, cx| {
                this.took = took;
                this.marks = marks;
                if this.searched && files.is_some() {
                    this.files = files;
                }
                this.reading = None;
                cx.emit(Reread);
                cx.notify();
            });
        }));
        cx.notify();
    }

    fn listed(&mut self, folder: String, listed: Result<Vec<FolderEntry>, String>, cx: &mut Context<Self>) {
        if folder.is_empty() {
            self.problem = listed.as_ref().err().cloned();
        }
        match listed {
            Ok(entries) => {
                self.entries.insert(folder, entries);
            }
            // It is gone since the folder above it was listed.
            Err(_) => {
                self.open.remove(&folder);
                self.entries.remove(&folder);
            }
        }
        cx.notify();
    }

    /// A search begins or ends: the names of all files are there while it is on.
    pub fn search(&mut self, on: bool, cx: &mut Context<Self>) {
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
        self.finding = Some(cx.spawn(async move |this, cx| {
            let files = find(&exec, &root).await;
            let _ = this.update(cx, |this, cx| {
                this.files = Some(files);
                this.finding = None;
                cx.notify();
            });
        }));
    }

    pub fn open(&mut self, folder: &str, cx: &mut Context<Self>) {
        if self.open.insert(folder.into()) {
            self.refresh(cx);
        }
    }

    /// Closes the folder and the ones in it.
    pub fn close(&mut self, folder: &str, cx: &mut Context<Self>) {
        let inside = format!("{folder}/");
        self.open.retain(|open| open != folder && !open.starts_with(&inside));
        cx.notify();
    }

    pub fn close_all(&mut self, cx: &mut Context<Self>) {
        self.open.clear();
        cx.notify();
    }

    /// Opens the folders a file is in.
    pub fn reveal(&mut self, path: &str, cx: &mut Context<Self>) {
        let before = self.open.len();
        self.open
            .extend(path.match_indices('/').map(|(end, _)| path[..end].to_string()));
        if self.open.len() > before {
            self.refresh(cx);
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
async fn find(exec: &Exec, root: &TreeRoot) -> RepoFiles {
    let (on, cwd) = (root.on.as_deref(), root.cwd.as_deref().unwrap_or_default());
    if root.project.is_none() {
        let args = ["ls-files", "--cached", "--others", "--exclude-standard", "-z"];
        if let Ok(listing) = exec.git(on, cwd, &args).await {
            return tracked_files(&listing);
        }
    }
    let mut argv = vec!["sh", "-c", FIND, "files"];
    match root.project {
        Some(_) => argv.extend(PROJECT_FILES),
        None => argv.push("."),
    }
    let found = exec.run(Command::new(on, Some(cwd), &argv)).await;
    found_files(&found.map(|output| output.text()).unwrap_or_default())
}

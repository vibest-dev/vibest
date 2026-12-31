//! From apps/vibest-desktop/crates/app/src/ui/panel/files/{mod,breadcrumbs,menu}.rs at c1ba40413; changed: only what
//! follows the folder and the open file, as jobs that `poll` takes.
//!
//! What the Files page is about: the open file, the folder it is in, and a folder of its path that is listed.

use vibest_state::comments::{Subject, message};
use vibest_state::file_meta::{Breadcrumb, FolderEntry, PROJECT_FILES, TreeRoot, breadcrumb_menus, tree_root};
use vibest_state::markdown_files::Machine;
use vibest_state::model::Session;
use vibest_state::panel_data::folder_unavailable;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, PanelTab};

use crate::content_search::Search;
use crate::exec::Command;
use crate::folder::{Folder, PER_FOLDER, list_folder};
use crate::preview::{Content, Preview, read_file};
use crate::store::{Store, doc_review_key};
use crate::work::Job;

#[derive(Clone, PartialEq)]
struct Asked {
    root: TreeRoot,
    file: Option<PanelFile>,
}

/// A folder of the open file's path.
pub struct Listed {
    /// The path of the part that was clicked.
    pub part: String,
    pub folder: String,
    /// None while it is read.
    pub entries: Option<Result<Vec<FolderEntry>, String>>,
    reading: Job<Result<Vec<FolderEntry>, String>>,
}

impl Listed {
    /// The entries that are shown.
    pub fn shown(&self) -> &[FolderEntry] {
        let entries = self.entries.as_ref().and_then(|entries| entries.as_deref().ok());
        let entries = entries.unwrap_or_default();
        &entries[..entries.len().min(PER_FOLDER)]
    }

    pub fn path(&self, entry: &FolderEntry) -> String {
        format!("{}/{}", self.folder.trim_end_matches('/'), entry.name)
    }
}

#[derive(Default)]
pub struct FilesPage {
    /// What the store said last; None while the page is not shown.
    asked: Option<Asked>,
    /// None until the page was shown once.
    folder: Option<Folder>,
    /// The file that was opened last. The preview says which one is on screen.
    file: Option<PanelFile>,
    preview: Preview,
    listed: Option<Listed>,
    words: String,
    pub search: Option<Search>,
    pub editors: crate::editors::Editors,
}

/// Why the project on screen has no folder to read; None when it has one.
pub fn no_folder(store: &Store) -> Option<String> {
    let place = &store.project()?.member.place;
    let none = store.project_place().is_none();
    none.then(|| folder_unavailable(&store.snapshot().state, place))
}

/// The file the store has open, in the folder it belongs to; None while the page, or a file in it, is not on screen.
fn wanted(store: &Store, item: Option<&PanelItem>) -> Option<Asked> {
    let item = item?;
    let file = match item {
        PanelItem::Tab(PanelTab::Library) => store.panel().lists.open(PanelTab::Library).cloned(),
        _ => item.file().cloned(),
    };
    let root = if *item == PanelItem::Tab(PanelTab::Library) && file.is_none() {
        TreeRoot::default()
    } else {
        tree_root(file.as_ref(), || match store.work_place() {
            Some(place) => TreeRoot {
                key: place.key,
                cwd: Some(place.wanted),
                on: place.on,
                project: None,
            },
            None => TreeRoot::default(),
        })
    };
    Some(Asked { root, file })
}

impl FilesPage {
    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store, item: Option<&PanelItem>) -> bool {
        self.folder.as_ref().is_some_and(Folder::has_news)
            || self.search.as_ref().is_some_and(Search::has_news)
            || self.editors.has_news()
            || self.preview.has_news()
            || self.listed.as_ref().is_some_and(|listed| listed.reading.is_ready())
            || self.asked != wanted(store, item)
    }

    pub fn poll(&mut self, store: &Store, item: Option<&PanelItem>) {
        let wanted = wanted(store, item);
        if self.asked != wanted {
            let was_hidden = self.asked.is_none();
            let changed = self.asked.as_ref().map(|a| &a.root) != wanted.as_ref().map(|a| &a.root);
            self.asked.clone_from(&wanted);
            self.locate(store, wanted, was_hidden);
            if changed {
                self.search = None;
                if self.asked.as_ref().is_some_and(|asked| asked.root.on.is_none()) {
                    self.editors.discover(store);
                }
                self.search_again(store);
            }
        }
        if let Some(search) = &mut self.search {
            search.poll();
        }
        let folder_done = self.folder.as_mut().is_some_and(Folder::poll);
        if self.folder.as_ref().is_some_and(|folder| folder.media_changed) {
            self.preview.refresh_pictures(store);
        } else if folder_done {
            self.preview.refresh(store);
        }
        if self.folder.as_ref().is_some_and(|folder| folder.changed) {
            self.search_again(store);
        }
        self.editors.poll();
        self.preview.poll();
        self.turn();
        if let Some(listed) = &mut self.listed
            && let Some(entries) = listed.reading.take()
        {
            listed.entries = Some(entries);
        }
    }

    fn locate(&mut self, store: &Store, wanted: Option<Asked>, was_hidden: bool) {
        let Some(Asked { root, file }) = wanted else {
            if let Some(folder) = &mut self.folder {
                folder.rest();
            }
            return;
        };
        let is_first = self.folder.is_none();
        if root.cwd.is_some() {
            let new_folder = || Folder::new(store.exec().clone(), store.work().clone());
            self.folder.get_or_insert_with(new_folder).follow(root);
        } else if let Some(folder) = &mut self.folder {
            folder.rest();
        }
        self.preview.show(store, file.as_ref());
        if was_hidden && self.preview.file().is_some() && self.preview.file() == file.as_ref() {
            self.preview.refresh_pictures(store);
        }
        if is_first && self.preview.file().is_none() {
            // Nothing is on screen that could stay.
            self.preview.turn();
        }
        if self.file != file {
            self.file = file;
            self.listed = None;
            if let Some(path) = self.open_path().map(String::from)
                && let Some(folder) = &mut self.folder
            {
                folder.reveal(&path);
            }
        }
    }

    fn turn(&mut self) {
        if self.preview.is_ready() {
            self.preview.turn();
        }
    }

    /// The picture that was read can be drawn now.
    pub fn decoded(&mut self) {
        self.preview.decoded();
        self.turn();
    }

    /// The file on screen; None while nothing was read.
    pub fn file_read(&self) -> Option<&PanelFile> {
        self.preview.file_read()
    }

    /// The file on screen, to be shown again later.
    pub fn sheet(&self) -> Preview {
        self.preview.sheet()
    }

    /// Shows a file as it was the last time. The next `poll` reads it again.
    pub fn put(&mut self, sheet: Preview) {
        self.preview = sheet;
        if let Some(asked) = &mut self.asked {
            asked.file = None;
        }
    }

    /// None until the page was shown once.
    pub fn folder(&self) -> Option<&Folder> {
        self.folder.as_ref()
    }

    /// Machine and root folder whose files changed on disk or in a listing during the last `poll`.
    pub fn changed_root(&self) -> Option<(Machine, String)> {
        let folder = self.folder.as_ref().filter(|folder| folder.media_changed)?;
        let root = folder.root().cwd.as_deref().filter(|cwd| !cwd.is_empty())?;
        Some((Machine::from_hc(folder.root().on.clone()), root.to_owned()))
    }

    pub fn search_contents(&mut self, store: &Store, words: String) {
        if self.words != words {
            self.words = words;
            self.search = None;
            self.search_again(store);
        }
    }

    pub fn search_again(&mut self, store: &Store) {
        self.search = self
            .asked
            .as_ref()
            .filter(|asked| asked.root.cwd.is_some() && !self.words.is_empty())
            .map(|asked| Search::start(store, &asked.root, &self.words, self.search.take()));
    }

    /// Refreshes the open folder, the open file (including embedded pictures), and any content search.
    pub fn refresh(&mut self, store: &Store) {
        self.change_folder(Folder::refresh);
        self.preview.refresh_pictures(store);
        self.search_again(store);
    }

    pub fn change_folder(&mut self, change: impl FnOnce(&mut Folder)) {
        if let Some(folder) = &mut self.folder {
            change(folder);
        }
    }

    /// The file on screen.
    pub fn file(&self) -> Option<&PanelFile> {
        self.preview.file()
    }

    pub fn preview(&self) -> &Preview {
        &self.preview
    }

    /// Key in `Store` reviews for the open document.
    pub fn review_key(&self) -> Option<String> {
        self.file().map(doc_review_key)
    }

    /// The session that gets comments on the open document.
    pub fn agent<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        let file = self.file()?;
        store.document_comment_agent(&doc_review_key(file), file)
    }

    /// Sends all unsent comments on the open text file or Markdown document to the chosen agent.
    /// Refuses to send while another comment is still open in the editor.
    pub fn send_comments(&self, store: &mut Store) {
        let Some(file) = self.file().cloned() else { return };
        let key = doc_review_key(&file);
        if store.review(&key).is_some_and(|review| review.writing.is_some()) {
            return;
        }
        let Some(agent) = self.agent(store).cloned() else {
            return;
        };
        let went = store.review(&key).map_or(vec![], |review| review.unsent());
        if went.is_empty() || store.is_sending_comments(&key) {
            return;
        }
        let loaded = match self.preview.content() {
            Content::Text { text, document } => Some((text.clone(), document.clone())),
            _ => None,
        };
        let exec = store.exec().clone();
        store.send_comments(key, &agent, async move {
            let (body, doc) = match read_file(&exec, &file).await {
                Content::Text { text, document } => (text, document),
                Content::Unread(why) => return Err(why),
                _ => loaded.unwrap_or_default(),
            };
            let placed: Vec<_> = went
                .iter()
                .map(|comment| comment.place_in_text(&body, doc.as_deref()))
                .collect();
            let refs: Vec<_> = went.iter().zip(placed.iter().map(Option::as_ref)).collect();
            let text = message(Subject::Document { path: &file.path }, &refs);
            Ok((went, text))
        });
    }

    /// The path of the file that was opened last in the folder.
    pub fn open_path(&self) -> Option<&str> {
        let root = self.folder.as_ref()?.root();
        let file = self.file.as_ref().filter(|file| file.on == root.on)?;
        let inside = file.path.strip_prefix(root.cwd.as_deref()?.trim_end_matches('/'))?;
        inside.strip_prefix('/')
    }

    /// The parts of the path of the file on screen.
    pub fn crumbs(&self) -> Vec<Breadcrumb> {
        let cwd = self.folder.as_ref().and_then(|folder| folder.root().cwd.as_deref());
        self.file().map(|file| breadcrumb_menus(file, cwd)).unwrap_or_default()
    }

    pub fn listed(&self) -> Option<&Listed> {
        self.listed.as_ref()
    }

    /// Lists a folder for this part of the path.
    pub fn list(&mut self, store: &Store, part: String, folder: String) {
        let Some(file) = self.file().cloned() else { return };
        let (exec, path) = (store.exec().clone(), folder.clone());
        let reading = store.work().start(async move {
            let mut entries = list_folder(&exec, file.on.as_deref(), &path).await?;
            if file.project.is_some_and(|project| project.directory == path) {
                entries.retain(|entry| PROJECT_FILES.contains(&entry.name.as_str()));
            }
            Ok(entries)
        });
        self.listed = Some(Listed {
            part,
            folder,
            entries: None,
            reading,
        });
    }

    pub fn close_list(&mut self) {
        self.listed = None;
    }

    /// The folder over the listed one; None over the folder of the first part.
    pub fn up(&self) -> Option<String> {
        let listed = self.listed.as_ref()?;
        let top = self.crumbs().into_iter().next()?.directory;
        let over = match listed.folder.rsplit_once('/') {
            Some((over, _)) if !over.is_empty() => over,
            _ => "/",
        };
        (listed.folder != top).then(|| over.to_string())
    }
}

/// Opens a file or folder of this computer in its own program.
pub fn open_in_program(store: &Store, path: &str) {
    run(store, &["open", path]);
}

pub fn reveal_in_finder(store: &Store, path: &str) {
    run(store, &["open", "-R", path]);
}

fn run(store: &Store, argv: &[&str]) {
    let run = store.exec().run(Command::new(None, None, argv));
    store.work().start(run).detach();
}

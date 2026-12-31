//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/tree.rs at c1ba40413; changed: the tree and
//! the text field of Rune's kit.
//!
//! The files of the Files page: the folder as a tree, and what a search finds in it.

use std::collections::HashMap;

use rune::{El, Key, KeyEvent, PointerPress, ScrollSpec, TextEdit, Tx, col, row, text};
use rune_kit::{Kit, SegmentedControl, TextInput, TreeItem, TreeModel, TreeSelectCause};
use vibest_client::files_page::{FilesPage, no_folder};
use vibest_client::folder::{Folder, PER_FOLDER};
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::changes::FileStatus;
use vibest_state::file_meta::{dirty_folder_marks, filter_repo_files, is_muted_tree_entry};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::FileMark;
use vibest_ui::changed::{status_color, status_letter};
use vibest_ui::comments::count_badge;
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::parts::{file_in_icon_place, file_words, icon_button, inline_icon_button, list_row, segmented};
use vibest_ui::style::{
    BORDER_FOCUS, CONTROL_INSET_X, EDGE, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_PADDING, SIZE_TOOLBAR,
    TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tree;

use crate::menu::MenuOf;
use crate::{PAGE, PageId, Pages, PanelTab, contents, note, unread, with_page};

/// How many files a search shows.
const MATCHES: usize = 80;
const TREE: &str = "files-tree";
const FOUND: &str = "files-found";
const FIELD: &str = "files-filter";

/// What git says of a row.
enum Mark {
    File(FileStatus),
    /// The most urgent state in the folder.
    Folder(FileStatus),
}

struct Entry {
    name: String,
    mark: Option<Mark>,
    comments: usize,
}

#[derive(Default)]
pub struct FileTree {
    model: TreeModel<Entry>,
    /// The open file, whose row is selected until the person goes to another one.
    open: Option<String>,
    /// Its row was not brought into view yet.
    hides_open: bool,
    review_turn: u64,
    query: TextEdit,
    searching: bool,
    contents: bool,
    found: Vec<String>,
    /// The file that Enter opens, among those the search found.
    pub(crate) chosen: usize,
}

impl FileTree {
    pub fn follow(&mut self, page: &FilesPage, store: &Store) {
        self.review_turn = store.review_structure_turn();
        let Some(folder) = page.folder() else { return };
        let open = page.open_path();
        let mut kept = self.model.cursor().map(String::from);
        if self.open.as_deref() != open {
            self.open = open.map(String::from);
            self.hides_open = open.is_some();
            kept = None;
        }
        let dirty = dirty_folder_marks(&folder.marks().marks, folder.root().cwd.as_deref().unwrap_or_default());
        self.model = TreeModel::new().key(TREE);
        add(&mut self.model, folder, "", &dirty, store);
        if let Some(path) = kept.as_deref().or(open) {
            self.model.select(path);
        }
        self.look(folder);
    }

    /// Brings the row of a file that was opened into view, as soon as it is there.
    pub fn reveal(&mut self, tx: &mut Tx) {
        if let Some(open) = self.open.as_deref().filter(|_| self.hides_open)
            && self.model.contains(open)
        {
            self.model.reveal(open, tx);
            self.hides_open = false;
        }
    }

    /// Whether the search has words.
    fn is_filtering(&self) -> bool {
        self.searching && !self.query.text.trim().is_empty()
    }

    fn look(&mut self, folder: &Folder) {
        let files = folder.files().filter(|_| self.is_filtering());
        let found = files.map(|files| filter_repo_files(&files.files, &self.query.text, MATCHES + 1));
        self.found = found.unwrap_or_default().into_iter().map(String::from).collect();
    }

    pub fn is_folder(&self, path: &str) -> bool {
        self.model.is_branch(path)
    }
}

/// Refreshes per-file unsent comment counts when reviews change without a folder reload.
pub(crate) fn sync_reviews(app: &mut App, id: PageId) -> bool {
    if app[&PAGE][id].tree.review_turn == app[&STORE].review_structure_turn() {
        return false;
    }
    let mut tree = std::mem::take(&mut app[&PAGE][id].tree);
    tree.follow(&app[&PAGE][id].page, &app[&STORE]);
    app[&PAGE][id].tree = tree;
    true
}

fn add(
    model: &mut TreeModel<Entry>,
    folder: &Folder,
    parent: &str,
    dirty: &HashMap<String, FileStatus>,
    store: &Store,
) {
    let over = (!parent.is_empty()).then_some(parent);
    let entries = folder.entries(parent).unwrap_or_default();
    let has_reviews = !store.reviews().is_empty();
    for entry in entries.iter().take(PER_FOLDER) {
        let path = match over {
            Some(parent) => format!("{parent}/{}", entry.name),
            None => entry.name.clone(),
        };
        let inside = || dirty.get(&path).copied().map(Mark::Folder);
        let comments = if !entry.dir && has_reviews {
            store.unsent_comments_on(&folder.root().file(&path))
        } else {
            0
        };
        let item = Entry {
            name: entry.name.clone(),
            mark: folder.mark(&path).map(Mark::File).or_else(inside),
            comments,
        };
        if !entry.dir {
            model.insert(over, path, item);
            continue;
        }
        model.insert_branch(over, path.as_str(), item);
        if folder.is_open(&path) {
            model.set_expanded(&path, true);
            add(model, folder, &path, dirty, store);
        }
    }
}

/// One click shows the file, a second one keeps its tab.
fn open(app: &mut App, id: PageId, path: &str, keep: bool) {
    let files = &app[&PAGE][id];
    let Some(folder) = files.page.folder() else { return };
    let item = PanelItem::File(folder.root().file(path));
    app[&STORE].open_item(item, keep);
    opened(app);
}

pub fn open_hit(app: &mut App, id: PageId, at: usize) {
    let files = &mut app[&PAGE][id];
    let Some(folder) = files.page.folder() else { return };
    let Some(hit) = contents::hits(&files.page).get(at) else {
        return;
    };
    files.tree.chosen = at;
    let file = folder.root().file(&hit.path);
    let mark = FileMark::Hit(hit.clone());
    app[&STORE].open_file(file, Some(mark));
    opened(app);
}

/// The tree that has a narrow page alone gives way to the file, at once when that is on screen already.
fn opened(app: &mut App) {
    let item = app[&STORE].panel().focused().active().clone();
    Pages::sync(app, &PAGE, PanelTab::Files);
    let Some(id) = app[&PAGE].id(&item) else { return };
    with_page(app, id, |page, store| page.poll(store, Some(&item)));
    if !app[&PAGE][id].page.preview().is_turning() {
        app[&PAGE][id].tree_alone = false;
    }
}

/// Gives the search the keyboard.
pub fn search(app: &mut App, id: PageId, tx: &mut Tx) {
    app[&STORE].change_panel(|panel| panel.focused_mut().options.files_tree_open = true);
    app[&PAGE][id].tree_alone = true;
    app[&PAGE][id].tree.searching = true;
    tx.focus_when_shown_in(id.key("files"), FIELD, tx.by_keys());
}

fn end_search(app: &mut App, id: PageId) {
    let tree = &mut app[&PAGE][id].tree;
    tree.searching = false;
    tree.contents = false;
    tree.query.replace_text("");
    searched(app, id);
}

fn searched(app: &mut App, id: PageId) {
    let tree = &mut app[&PAGE][id].tree;
    tree.chosen = 0;
    let names = tree.is_filtering() && !tree.contents;
    let words = if tree.contents && tree.is_filtering() {
        tree.query.text.clone()
    } else {
        String::new()
    };
    with_page(app, id, |page, store| {
        page.change_folder(|folder| folder.search(names));
        page.search_contents(store, words);
    });
}

/// The arrows go through the found files while the search has the keyboard.
fn step(app: &mut App, id: PageId, event: &KeyEvent, tx: &mut Tx) -> bool {
    let files = &mut app[&PAGE][id];
    let tree = &mut files.tree;
    let count = if tree.contents {
        contents::hits(&files.page).len()
    } else {
        tree.found.len().min(MATCHES)
    };
    let last = count.saturating_sub(1);
    tree.chosen = match event.key {
        Key::Up => tree.chosen.saturating_sub(1),
        Key::Down => (tree.chosen + 1).min(last),
        Key::Escape => {
            end_search(app, id);
            return true;
        }
        _ => return false,
    };
    if tree.contents {
        tx.scroll_into_view_in(contents::LIST, contents::key(tree.chosen));
    } else if let Some(path) = tree.found.get(tree.chosen) {
        tx.scroll_into_view_in(FOUND, found_key(path));
    }
    true
}

pub fn view(app: &App, id: PageId, k: &Kit, p: &Palette) -> El {
    let files = &app[&PAGE][id];
    let page = col()
        .w_full()
        .h_full()
        .min_h(0.0)
        .child(header(id, &files.tree, &files.page, k, p))
        .children(files.tree.searching.then(|| modes(id, &files.tree, k)));
    let Some(folder) = files.page.folder() else {
        return page;
    };
    if files.tree.is_filtering() && folder.root().cwd.is_some() {
        if files.tree.contents {
            return page.child(contents::view(app, id, folder, k, p));
        }
        return page.child(found(id, &files.tree, folder, &app[&STORE], k, p));
    }
    let alone = |note: El| col().w_full().px(EDGE).child(note);
    if let Some(why) = folder.problem().filter(|_| folder.root().cwd.is_some()) {
        return page.child(alone(unread(app, folder, why, p).key("files-message")));
    }
    let message = match folder.entries("") {
        _ if folder.root().cwd.is_none() => no_folder(&app[&STORE]).unwrap_or_else(|| "No folder".into()),
        None => "Loading files…".into(),
        Some([]) => "No files".into(),
        Some(_) => {
            let cut = folder
                .is_cut()
                .then(|| alone(note("File list limited to 500 entries per folder", p)));
            return page.child(all(app, id, k, p)).children(cut);
        }
    };
    page.child(alone(note(&message, p).key("files-message")))
}

fn modes(id: PageId, tree: &FileTree, k: &Kit) -> El {
    let choices = SegmentedControl::new(&["Names", "Contents"], Some(usize::from(tree.contents)))
        .key(id.key("files-search-in"))
        .segment_key(0, "files-search-Names")
        .segment_key(1, "files-search-Contents")
        .label("Search in")
        .fit()
        .on_pick(move |app: &mut App, at, tx: &mut Tx| {
            app[&PAGE][id].tree.contents = at == 1;
            searched(app, id);
            tx.focus_when_shown_in(id.key("files"), FIELD, tx.by_keys());
        });
    row()
        .w_full()
        .px(CONTROL_INSET_X)
        .center_y()
        .h(SIZE_TOOLBAR)
        .child(segmented(choices, k))
}

fn header(id: PageId, tree: &FileTree, page: &FilesPage, k: &Kit, p: &Palette) -> El {
    let title = match tree.searching {
        false => row().grow(1.0).shrink().min_w(0.0).pl(LIST_ROW_PADDING).child(
            text("workspace")
                .font(TEXT_XS_MEDIUM)
                .color(p.muted_foreground)
                .truncate(),
        ),
        true => {
            let close =
                inline_icon_button(&icons::X, "Close search", false).on_press(move |app: &mut App| end_search(app, id));
            TextInput::new(&tree.query)
                .placeholder(if tree.contents {
                    "Find text…"
                } else {
                    "Filter files…"
                })
                .label("Search files")
                .width(None)
                .trailing(close.build(k).key("files-filter-clear"))
                .on_edit(move |app: &mut App| &mut app[&PAGE][id].tree.query)
                .on_change(move |app: &mut App, tx: &mut Tx| {
                    searched(app, id);
                    tx.scroll_to(contents::LIST, 0.0, 0.0);
                })
                .on_submit(move |app: &mut App, _: &mut Tx| {
                    let tree = &app[&PAGE][id].tree;
                    if tree.contents {
                        open_hit(app, id, tree.chosen);
                    } else if let Some(path) = tree.found.get(tree.chosen).cloned() {
                        open(app, id, &path, false);
                    }
                })
                .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| step(app, id, event, tx))
                .build(k)
                .key(FIELD)
                .grow(1.0)
                .shrink()
                .min_w(0.0)
        }
    };
    let any_open = page.folder().is_some_and(Folder::any_open);
    let close_all = (any_open && !tree.is_filtering()).then(|| {
        icon_button(&icons::MINUS, "Collapse all folders", false)
            .on_press(move |app: &mut App| with_page(app, id, |page, _| page.change_folder(Folder::close_all)))
            .build(k)
            .key("files-collapse-all")
    });
    let refresh = icon_button(&icons::REFRESH_CW, "Refresh files", false)
        .on_press(move |app: &mut App| with_page(app, id, FilesPage::refresh));
    row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .child(title)
        .children(close_all)
        .child(refresh.build(k).key("files-refresh"))
}

fn all(app: &App, id: PageId, k: &Kit, p: &Palette) -> El {
    let (row_p, mark_p, mark_k) = (p.clone(), p.clone(), k.clone());
    let tree = tree::outline(
        "Files",
        move |app: &App| &app[&PAGE][id].tree.model,
        move |app: &mut App| &mut app[&PAGE][id].tree.model,
        |entry: &Entry| entry.name.as_str(),
        k,
        p,
    )
    .row(move |entry, row| {
        let p = &row_p;
        let item = TreeItem::new(entry.name.clone());
        let item = match !row.selected && is_muted_tree_entry(&entry.name) {
            true => item.label_color(p.muted_foreground),
            false => item,
        };
        let item = match count_badge(entry.comments, p) {
            Some(badge) => item.trailing(badge.key(format!("file-comments-{}", row.id))),
            None => item,
        };
        match entry.mark {
            Some(Mark::File(status)) => item.trailing(status_letter(status, p)),
            Some(Mark::Folder(status)) => item.dot(status_color(status, p)),
            None => item,
        }
    })
    // A file's kind stands where a folder has its chevron.
    .row_el(move |app: &App, entry, row, drawn| {
        let drawn = match app[&PAGE][id].page.folder() {
            Some(folder) => draggable(drawn, folder.root().file(row.id)),
            None => drawn,
        };
        // The keyboard stays on the tree: the row it is on has the ring, not the tree.
        let drawn = tree::cursor_ring(row, drawn, &mark_p);
        match row.expanded {
            Some(_) => drawn,
            None => {
                let left = tree::indent_left(row.depth);
                let glyph = file_in_icon_place(&entry.name, &mark_k).h(LIST_ROW_HEIGHT);
                drawn.child(glyph.pin(Some(left), Some(0.0), None, None).a11y_hidden())
            }
        }
    })
    .on_select_with(move |app: &mut App, path, cause, _| {
        if cause == TreeSelectCause::Pointer && !app[&PAGE][id].tree.is_folder(path) {
            open(app, id, path, false);
        }
    })
    .on_open(move |app: &mut App, path, _| {
        let is_shown = app[&PAGE][id].page.open_path() == Some(path);
        open(app, id, path, is_shown);
    })
    .on_toggle(move |app: &mut App, path, is_open, _| {
        with_page(app, id, |page, _| {
            page.change_folder(|folder| match is_open {
                true => folder.open(path),
                false => folder.close(path),
            });
        });
    })
    .on_menu(move |app: &mut App, path, at: PointerPress, _| {
        app[&PAGE][id].open_menu(MenuOf::Row(path.into(), at.x, at.y))
    });
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(EDGE)
        .child(tree.build(app, k).focus_on_press().grow(1.0).shrink().min_h(0.0))
}

fn found_key(path: &str) -> String {
    format!("filter-{path}")
}

fn found(id: PageId, tree: &FileTree, folder: &Folder, store: &Store, k: &Kit, p: &Palette) -> El {
    let Some(files) = folder.files() else {
        return note("Indexing files…", p);
    };
    let has_reviews = !store.reviews().is_empty();
    let rows = tree.found.iter().take(MATCHES).enumerate();
    let rows = rows.map(|(at, path)| {
        let (shown, kept, clicked) = (path.clone(), path.clone(), path.clone());
        let comments = has_reviews
            .then(|| count_badge(store.unsent_comments_on(&folder.root().file(path)), p))
            .flatten()
            .map(|badge| badge.key(format!("file-comments-{path}")));
        let row = list_row(tree.open.as_ref() == Some(path), p)
            .key(found_key(path))
            .label(path.as_str())
            .role("option")
            .focus_selected(at == tree.chosen)
            .child(file_in_icon_place(path, k))
            .children(file_words(path, p))
            .children(comments)
            .on_press(move |app: &mut App| open(app, id, &shown, false))
            .on_double_press(move |app: &mut App| open(app, id, &kept, true))
            .on_secondary_press(move |app: &mut App, at: PointerPress, _: &mut Tx| {
                app[&PAGE][id].open_menu(MenuOf::Row(clicked.clone(), at.x, at.y));
            });
        let row = draggable(row, folder.root().file(path));
        match at == tree.chosen {
            true => row.outline(BORDER_FOCUS, -BORDER_FOCUS, p.ring),
            false => row,
        }
    });
    let none = tree.found.is_empty().then(|| note("No matching files", p));
    let more = tree.found.len() > MATCHES;
    let more = more.then(|| note("Showing the first 80 matches; type more to narrow them", p));
    let cut = files.more > 0;
    let cut = cut.then(|| note("Search covers the first 4,000 files of this folder", p));
    let list = col()
        .key(FOUND)
        .label("Found files")
        .role("listbox")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(EDGE)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(rows)
        .children(none)
        .children(more)
        .children(cut);
    k.scroll_bar(list)
}

//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/tree.rs at c1ba40413; changed: the tree and
//! the text field of Rune's kit.
//!
//! The files of the Files page: the folder as a tree, and what a search finds in it.

use std::collections::HashMap;

use rune::{El, Key, KeyEvent, PointerPress, ScrollSpec, TextEdit, Tx, col, row, text};
use rune_kit::{Kit, TextInput, Tree, TreeItem, TreeModel, TreeSelectCause, TreeStyle};
use vibest_client::files_page::{FilesPage, no_folder};
use vibest_client::folder::{Folder, PER_FOLDER};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::changes::FileStatus;
use vibest_state::file_meta::{dirty_folder_marks, filter_repo_files, is_muted_tree_entry};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::file_name;
use vibest_ui::changed::{status_color, status_letter};
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::parts::{file_glyph, icon_button, pill};
use vibest_ui::style::{BODY, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, TAB_HEIGHT};
use vibest_ui::theme::Palette;

use crate::menu::MenuOf;
use crate::{PAGE, contents, note, with_page};

const ROW: f32 = 29.0;
const INDENT: f32 = 16.0;
const INSET: f32 = 10.0;
const HEADER: f32 = 36.0;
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
}

#[derive(Default)]
pub struct FileTree {
    model: TreeModel<Entry>,
    /// The open file, whose row is selected until the person goes to another one.
    open: Option<String>,
    /// Its row was not brought into view yet.
    hides_open: bool,
    query: TextEdit,
    searching: bool,
    contents: bool,
    found: Vec<String>,
    /// The file that Enter opens, among those the search found.
    pub(crate) chosen: usize,
}

impl FileTree {
    pub fn follow(&mut self, page: &FilesPage) {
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
        add(&mut self.model, folder, "", &dirty);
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

fn add(model: &mut TreeModel<Entry>, folder: &Folder, parent: &str, dirty: &HashMap<String, FileStatus>) {
    let over = (!parent.is_empty()).then_some(parent);
    let entries = folder.entries(parent).unwrap_or_default();
    for entry in entries.iter().take(PER_FOLDER) {
        let path = match over {
            Some(parent) => format!("{parent}/{}", entry.name),
            None => entry.name.clone(),
        };
        let inside = || dirty.get(&path).copied().map(Mark::Folder);
        let item = Entry {
            name: entry.name.clone(),
            mark: folder.mark(&path).map(Mark::File).or_else(inside),
        };
        if !entry.dir {
            model.insert(over, path, item);
            continue;
        }
        model.insert_branch(over, path.as_str(), item);
        if folder.is_open(&path) {
            model.set_expanded(&path, true);
            add(model, folder, &path, dirty);
        }
    }
}

/// One click shows the file, a second one keeps its tab.
fn open(app: &mut App, path: &str, keep: bool) {
    let file = app[&PAGE].page.folder().map(|folder| folder.root().file(path));
    if let Some(file) = file {
        app[&STORE].open_item(PanelItem::File(file), keep);
    }
}

/// Gives the search the keyboard.
pub fn search(app: &mut App, tx: &mut Tx) {
    app[&STORE].change_panel(|panel| panel.files_tree_open = true);
    app[&PAGE].tree.searching = true;
    tx.focus_when_shown(FIELD, tx.by_keys());
}

fn end_search(app: &mut App) {
    let tree = &mut app[&PAGE].tree;
    tree.searching = false;
    tree.contents = false;
    tree.query.replace_text("");
    searched(app);
}

fn searched(app: &mut App) {
    let tree = &mut app[&PAGE].tree;
    tree.chosen = 0;
    let names = tree.is_filtering() && !tree.contents;
    let words = if tree.contents && tree.is_filtering() {
        tree.query.text.clone()
    } else {
        String::new()
    };
    let mut page = std::mem::take(&mut app[&PAGE].page);
    page.change_folder(|folder| folder.search(names));
    page.search_contents(&app[&STORE], words);
    if let Some(folder) = page.folder() {
        app[&PAGE].tree.look(folder);
    }
    app[&PAGE].page = page;
}

/// The arrows go through the found files while the search has the keyboard.
fn step(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    let files = &mut app[&PAGE];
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
            end_search(app);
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

pub fn view(app: &App, k: &Kit, p: &Palette) -> El {
    let files = &app[&PAGE];
    let page = col()
        .w_full()
        .h_full()
        .min_h(0.0)
        .child(header(&files.tree, &files.page, k, p))
        .children(files.tree.searching.then(|| modes(&files.tree, k)));
    let Some(folder) = files.page.folder() else {
        return page;
    };
    if files.tree.is_filtering() && folder.root().cwd.is_some() {
        if files.tree.contents {
            return page.child(contents::view(&files.page, files.tree.chosen, k, p));
        }
        return page.child(found(&files.tree, folder, k, p));
    }
    let message = match folder.entries("") {
        _ if folder.root().cwd.is_none() => no_folder(&app[&STORE]).unwrap_or_else(|| "No folder".into()),
        _ if folder.problem().is_some() => folder.problem().unwrap_or_default().to_string(),
        None => "Loading files…".into(),
        Some([]) => "No files".into(),
        Some(_) => {
            let cut = folder
                .is_cut()
                .then(|| note("File list limited to 500 entries per folder", p));
            return page.child(all(app, k, p)).children(cut);
        }
    };
    page.child(note(&message, p).key("files-message"))
}

fn modes(tree: &FileTree, k: &Kit) -> El {
    let choices = [("Names", false), ("Contents", true)].map(|(name, contents)| {
        pill(name, tree.contents == contents)
            .on_press(move |app: &mut App, tx: &mut Tx| {
                app[&PAGE].tree.contents = contents;
                searched(app);
                tx.focus_when_shown(FIELD, tx.by_keys());
            })
            .build(k)
            .key(format!("files-search-{name}"))
    });
    row()
        .w_full()
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .h(HEADER)
        .children(choices)
}

fn header(tree: &FileTree, page: &FilesPage, k: &Kit, p: &Palette) -> El {
    let title = match tree.searching {
        false => text("workspace")
            .font(META)
            .color(p.muted)
            .truncate()
            .grow(1.0)
            .shrink()
            .min_w(0.0),
        true => {
            let close = icon_button(&icons::X, "Close search", false).on_press(end_search);
            TextInput::new(&tree.query)
                .placeholder(if tree.contents {
                    "Find text…"
                } else {
                    "Filter files…"
                })
                .label("Search files")
                .text_style(META)
                .height(TAB_HEIGHT)
                .width(None)
                .trailing(close.build(k).key("files-filter-clear"))
                .on_edit(|app: &mut App| &mut app[&PAGE].tree.query)
                .on_change(|app: &mut App, tx: &mut Tx| {
                    searched(app);
                    tx.scroll_to(contents::LIST, 0.0, 0.0);
                })
                .on_submit(|app: &mut App, _: &mut Tx| {
                    let tree = &app[&PAGE].tree;
                    if tree.contents {
                        contents::open(app, tree.chosen);
                    } else if let Some(path) = tree.found.get(tree.chosen).cloned() {
                        open(app, &path, false);
                    }
                })
                .on_key_preview(step)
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
            .on_press(|app: &mut App| with_page(app, |page, _| page.change_folder(Folder::close_all)))
            .build(k)
            .key("files-collapse-all")
    });
    let refresh = icon_button(&icons::REFRESH_CW, "Refresh files", false).on_press(|app: &mut App| {
        with_page(app, |page, store| {
            page.change_folder(Folder::refresh);
            page.search_again(store);
        })
    });
    row()
        .w_full()
        .h(HEADER)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .child(title)
        .children(close_all)
        .child(refresh.build(k).key("files-refresh"))
}

fn all(app: &App, k: &Kit, p: &Palette) -> El {
    let mut style = TreeStyle::from_kit(k)
        .hover(p.hover)
        .gap(INLINE_GAP)
        .radius(RADIUS)
        .chevron_only_folders(true)
        .label(BODY, p.foreground, p.foreground);
    style.row_height = ROW;
    style.indent = INDENT;
    style.padding = INSET;
    style.guides = false;
    style.selected = p.hover;
    let (row_p, mark_p) = (p.clone(), p.clone());
    let tree = Tree::new(
        |app: &App| &app[&PAGE].tree.model,
        |app: &mut App| &mut app[&PAGE].tree.model,
        |entry: &Entry| entry.name.as_str(),
    )
    .name("Files")
    .style(style)
    .scroll_bar(true)
    .row(move |entry, row| {
        let p = &row_p;
        let item = TreeItem::new(entry.name.clone());
        let item = match !row.selected && is_muted_tree_entry(&entry.name) {
            true => item.label_color(p.dim),
            false => item,
        };
        match entry.mark {
            Some(Mark::File(status)) => item.trailing(status_letter(status, p)),
            Some(Mark::Folder(status)) => item.dot(status_color(status, p)),
            None => item,
        }
    })
    // A file's kind stands where a folder has its chevron.
    .row_el(move |app: &App, entry, row, drawn| {
        let drawn = match app[&PAGE].page.folder() {
            Some(folder) => draggable(drawn, folder.root().file(row.id)),
            None => drawn,
        };
        match row.expanded {
            Some(_) => drawn,
            None => {
                let left = INSET + row.depth as f32 * INDENT;
                let glyph = file_glyph(&entry.name, &mark_p).h(ROW);
                drawn.child(glyph.pin(Some(left), Some(0.0), None, None).a11y_hidden())
            }
        }
    })
    .on_select_with(|app: &mut App, path, cause, _| {
        if cause == TreeSelectCause::Pointer && !app[&PAGE].tree.is_folder(path) {
            open(app, path, false);
        }
    })
    .on_open(|app: &mut App, path, _| {
        let is_shown = app[&PAGE].page.open_path() == Some(path);
        open(app, path, is_shown);
    })
    .on_toggle(|app: &mut App, path, is_open, _| {
        with_page(app, |page, _| {
            page.change_folder(|folder| match is_open {
                true => folder.open(path),
                false => folder.close(path),
            });
        });
    })
    .on_menu(|app: &mut App, path, at: PointerPress, _| app[&PAGE].open_menu(MenuOf::Row(path.into(), at.x, at.y)));
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(INLINE_GAP_TIGHT)
        .child(tree.build(app, k).focus_on_press().grow(1.0).shrink().min_h(0.0))
}

fn found_key(path: &str) -> String {
    format!("filter-{path}")
}

fn found(tree: &FileTree, folder: &Folder, k: &Kit, p: &Palette) -> El {
    let Some(files) = folder.files() else {
        return note("Indexing files…", p);
    };
    let rows = tree.found.iter().take(MATCHES).enumerate();
    let rows = rows.map(|(at, path)| {
        let (parent, _) = path.rsplit_once('/').unwrap_or_default();
        let (shown, kept, clicked) = (path.clone(), path.clone(), path.clone());
        let row = row()
            .key(found_key(path))
            .label(path.as_str())
            .role("option")
            .w_full()
            .h(ROW)
            .px(CONTROL_INSET_X)
            .gap(INLINE_GAP)
            .center_y()
            .radius(RADIUS)
            .hover_fill(p.hover)
            .focus_selected(at == tree.chosen)
            .child(file_glyph(path, p))
            .child(
                text(file_name(path))
                    .font(BODY)
                    .color(p.foreground)
                    .truncate()
                    .shrink()
                    .min_w(0.0),
            )
            .child(
                text(parent)
                    .font(META)
                    .color(p.dim)
                    .truncate()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0),
            )
            .on_press(move |app: &mut App| open(app, &shown, false))
            .on_double_press(move |app: &mut App| open(app, &kept, true))
            .on_secondary_press(move |app: &mut App, at: PointerPress, _: &mut Tx| {
                app[&PAGE].open_menu(MenuOf::Row(clicked.clone(), at.x, at.y));
            });
        let row = match tree.open.as_ref() == Some(path) {
            true => row.fill(p.hover),
            false => row,
        };
        let row = draggable(row, folder.root().file(path));
        match at == tree.chosen {
            true => row.outline(1.0, -1.0, p.accent),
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
        .padding(INLINE_GAP_TIGHT)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(rows)
        .children(none)
        .children(more)
        .children(cut);
    k.scroll_bar(list)
}

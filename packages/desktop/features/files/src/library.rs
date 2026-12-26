//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/library.rs at c1ba40413; changed: Rune's elements,
//! and what reads the folder is in crates/client.
//!
//! The Library page: what a person reads in the folder of the project, the newest files first, then all of them.

use std::collections::HashSet;

use rune::{Cx, El, ScrollSpec, Transition, Tx, col, icon, row, text};
use rune_kit::KitCx as _;
use vibest_client::library_page::LibraryPage;
use vibest_client::preview::is_markdown;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::library::{
    LibraryColumn, LibraryEntry, LibrarySort, file_size, folder_key, library_rows, modified_date, recent_files,
};
use vibest_state::panel_tabs::file_name;
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::parts::{chevron, file_badge, icon_button};
use vibest_ui::style::{INLINE_GAP, RADIUS_MD, SIZE_ICON_SM, TAB_HEIGHT, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::open_file;

const INSET: f32 = 10.0;
const GAP: f32 = 12.0;
const HEAD: f32 = 36.0;
const ROW: f32 = 40.0;
const INDENT: f32 = 16.0;
const CARD: f32 = 168.0;
const CARD_PAGE: f32 = 144.0;
/// How many lines of a document fit its card.
const CARD_LINES: usize = 6;

pub struct Library {
    page: LibraryPage,
    sort: LibrarySort,
    /// The keys of the open folders.
    open: HashSet<String>,
}

impl Default for Library {
    fn default() -> Library {
        Library {
            page: LibraryPage::default(),
            sort: LibrarySort {
                column: LibraryColumn::Name,
                descending: false,
            },
            open: HashSet::new(),
        }
    }
}

pub(crate) static LIBRARY: Slot<Library> = Slot::new();

fn with_page(app: &mut App, change: impl FnOnce(&mut LibraryPage, &Store)) {
    let mut page = std::mem::take(&mut app[&LIBRARY].page);
    change(&mut page, &app[&STORE]);
    app[&LIBRARY].page = page;
}

pub fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let has_news = app[&LIBRARY].page.has_news(&app[&STORE]);
    if has_news {
        with_page(app, LibraryPage::poll);
    }
    has_news
}

fn open(app: &mut App, path: &str) {
    if let Some(file) = app[&LIBRARY].page.file(path) {
        open_file(app, file);
    }
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let library = &app[&LIBRARY];
    let entries = library.page.entries();
    let refresh = icon_button(&icons::REFRESH_CW, "Refresh library", false)
        .on_press(|app: &mut App| with_page(app, LibraryPage::refresh));
    let title = row()
        .w_full()
        .center_y()
        .justify_between()
        .child(text("Recent files").font(TEXT_SM_MEDIUM).color(p.foreground))
        .child(refresh.build(&k).key("library-refresh"));
    let message = library.page.message();
    let message = (!message.is_empty()).then(|| {
        text(message)
            .font(TEXT_SM)
            .color(p.dim)
            .wrap()
            .w_full()
            .key("library-message")
    });
    let cards: Vec<El> = recent_files(entries)
        .into_iter()
        .map(|entry| card(&library.page, entry, &p))
        .collect();
    let cards = (!cards.is_empty()).then(|| {
        row()
            .key("library-recent")
            .w_full()
            .gap(GAP)
            .pb(8.0)
            .scroll_x()
            .children(cards)
    });
    let rows: Vec<El> = library_rows(entries, &library.open, library.sort)
        .into_iter()
        .map(|entry| listed(library, entry, &p))
        .collect();
    let list = (!rows.is_empty()).then(|| {
        let head = row()
            .w_full()
            .h(HEAD)
            .px(INSET)
            .center_y()
            .radius(RADIUS_MD)
            .fill(p.accent)
            .child(row().grow(1.0).child(heading(library, LibraryColumn::Name, &p)))
            .child(columns(
                heading(library, LibraryColumn::Size, &p),
                heading(library, LibraryColumn::Modified, &p),
            ));
        col().w_full().child(head).children(rows)
    });
    let page = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(INSET)
        .gap(GAP)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(title)
        .children(message)
        .children(cards)
        .children(list)
        // Another page of the panel is there at once.
        .mount_whole()
        .transition(Transition::none());
    let project = app[&STORE].group().map_or("", |group| group.key.as_str());
    k.scroll_bar(vibest_ui::reading::remember(page, project, "library"))
}

/// One of the newest files, as a small page.
fn card(library: &LibraryPage, entry: &LibraryEntry, p: &Palette) -> El {
    let name = file_name(&entry.path);
    let kind = match is_markdown(name) {
        true => "Markdown".to_string(),
        false => name.rsplit('.').next().unwrap_or(name).to_uppercase(),
    };
    let page = col()
        .w_full()
        .h_full()
        .padding(INSET)
        .fill(p.background)
        .radius(RADIUS_MD);
    let page = match library.preview(&entry.path) {
        Some(words) => {
            let words = text(words).font(TEXT_XS).color(p.foreground).wrap().w_full();
            page.child(words.max_lines(CARD_LINES))
        }
        None => page.center().child(file_badge(name, false, p)),
    };
    let about = format!("{kind} · {}", modified_date(entry.modified));
    let path = entry.path.clone();
    dragged(col(), library, &entry.path)
        .key(format!("recent-{path}"))
        .label(name)
        .focusable(true)
        .help(path.as_str())
        .w(CARD)
        .gap(INLINE_GAP)
        .child(
            col()
                .w_full()
                .h(CARD_PAGE)
                .padding(INSET)
                .radius(RADIUS_MD)
                .fill(p.accent)
                .hover_fill(p.selected)
                .child(page),
        )
        .child(text(name).font(TEXT_SM).color(p.foreground).truncate().w_full())
        .child(text(about).font(TEXT_XS).color(p.muted_foreground).truncate().w_full())
        .on_press(move |app: &mut App| open(app, &path))
}

fn heading(library: &Library, column: LibraryColumn, p: &Palette) -> El {
    let (key, label) = match column {
        LibraryColumn::Name => ("library-name", "Name"),
        LibraryColumn::Size => ("library-size", "Size"),
        LibraryColumn::Modified => ("library-modified", "Modified"),
    };
    let arrow = match library.sort {
        LibrarySort { column: shown, .. } if shown != column => "",
        LibrarySort { descending: true, .. } => " ↓",
        LibrarySort { descending: false, .. } => " ↑",
    };
    let font = if column == LibraryColumn::Name {
        TEXT_SM
    } else {
        TEXT_XS
    };
    let tone = if column == LibraryColumn::Name {
        p.foreground
    } else {
        p.muted_foreground
    };
    row()
        .key(key)
        .label(label)
        .focusable(true)
        .h(TAB_HEIGHT)
        .center_y()
        .child(text(format!("{label}{arrow}")).font(font).color(tone))
        .on_press(move |app: &mut App| {
            let sort = &mut app[&LIBRARY].sort;
            *sort = sort.clicked(column);
        })
}

fn listed(library: &Library, entry: &LibraryEntry, p: &Palette) -> El {
    let key = folder_key(&entry.path);
    let depth = entry.path.matches('/').count() as f32;
    let words = |words: String| text(words).font(TEXT_XS).color(p.muted_foreground);
    let size = if entry.dir {
        String::new()
    } else {
        file_size(entry.size)
    };
    let is_open = library.open.contains(&key);
    let row = dragged(row(), &library.page, &entry.path)
        .key(key.clone())
        .label(file_name(&entry.path))
        .focusable(true)
        .help(entry.path.as_str())
        .w_full()
        .h(ROW)
        .pl(INSET + depth * INDENT)
        .pr(INSET)
        .gap(INLINE_GAP)
        .center_y()
        .radius(RADIUS_MD)
        .hover_fill(p.accent);
    let (path, is_folder) = (entry.path.clone(), entry.dir);
    let row = match is_folder {
        true => row
            .expanded(is_open)
            .child(chevron(is_open, p))
            .child(icon(&icons::FOLDER, SIZE_ICON_SM).color(p.muted_foreground)),
        false => row.child(file_badge(&entry.path, true, p)),
    };
    let name = text(file_name(&entry.path)).font(TEXT_SM).color(p.foreground);
    row.child(name.truncate().grow(1.0).shrink().min_w(0.0))
        .child(columns(words(size), words(modified_date(entry.modified))))
        .on_press(move |app: &mut App| {
            if !is_folder {
                return open(app, &path);
            }
            let folders = &mut app[&LIBRARY].open;
            if !folders.remove(&key) {
                folders.insert(key.clone());
            }
        })
}

/// A row or card that can be dragged as its file.
fn dragged(row: El, library: &LibraryPage, path: &str) -> El {
    match library.file(path) {
        Some(file) => draggable(row, file),
        None => row,
    }
}

/// The two columns on the right.
fn columns(size: El, modified: El) -> El {
    row()
        .child(row().w(76.0).child(size))
        .child(row().w(80.0).justify_end().child(modified))
}

//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/library.rs at c1ba40413; changed: Rune's elements,
//! and what reads the folder is in crates/client.
//!
//! The Library page: what a person reads in the folder of the project, the newest files first, then all of them.

use std::collections::HashSet;

use rune::{Cx, El, ScrollSpec, Transition, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _};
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
use vibest_ui::parts::{chevron, file_badge, icon_button, unread_tone};
use vibest_ui::style::{
    BORDER_LINE, CARD_PADDING, CARD_ROUNDED, EDGE, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_PADDING, LIST_ROW_ROUNDED,
    SIZE_ICON_SM, SPACING_3, SPACING_4, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use crate::open_file;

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
    let tone = match library.page.has_failed() {
        true => unread_tone(app[&STORE].is_away(library.page.on()), &p),
        false => p.muted_foreground,
    };
    let message = (!message.is_empty()).then(|| {
        text(message)
            .font(TEXT_SM)
            .color(tone)
            .wrap()
            .w_full()
            .key("library-message")
    });
    let cards: Vec<El> = recent_files(entries)
        .into_iter()
        .map(|entry| card(&library.page, entry, &k))
        .collect();
    let cards = (!cards.is_empty()).then(|| {
        row()
            .key("library-recent")
            .w_full()
            .gap(SPACING_3)
            .pb(INLINE_GAP)
            .scroll_x()
            .children(cards)
    });
    let rows: Vec<El> = library_rows(entries, &library.open, library.sort)
        .into_iter()
        .map(|entry| listed(library, entry, &k))
        .collect();
    let list = (!rows.is_empty()).then(|| {
        let head = row()
            .w_full()
            .h(LIST_ROW_HEIGHT)
            .px(LIST_ROW_PADDING)
            .center_y()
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
        .padding(EDGE)
        .gap(SPACING_3)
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

/// One of the newest files: how it begins, its name and its age.
fn card(library: &LibraryPage, entry: &LibraryEntry, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let name = file_name(&entry.path);
    let kind = match is_markdown(name) {
        true => "Markdown".to_string(),
        false => name.rsplit('.').next().unwrap_or(name).to_uppercase(),
    };
    let page = col().w_full().h(CARD_PAGE);
    let page = match library.preview(&entry.path) {
        Some(words) => {
            let words = text(words).font(TEXT_XS).color(p.muted_foreground).wrap().w_full();
            page.child(words.max_lines(CARD_LINES))
        }
        None => page.center().child(file_badge(name, k)),
    };
    let about = format!("{kind} · {}", modified_date(entry.modified));
    let path = entry.path.clone();
    dragged(col(), library, &entry.path)
        .key(format!("recent-{path}"))
        .label(name)
        .focusable(true)
        .help(path.as_str())
        .w(CARD)
        .padding(CARD_PADDING)
        .gap(INLINE_GAP)
        .radius(CARD_ROUNDED)
        .border(BORDER_LINE, p.border)
        .fill(p.card)
        .hover_fill(p.accent)
        .child(page)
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
    let words = text(format!("{label}{arrow}"))
        .font(TEXT_XS_MEDIUM)
        .color(p.muted_foreground);
    row()
        .key(key)
        .label(label)
        .focusable(true)
        .h(LIST_ROW_HEIGHT)
        .center_y()
        .child(words)
        .on_press(move |app: &mut App| {
            let sort = &mut app[&LIBRARY].sort;
            *sort = sort.clicked(column);
        })
}

fn listed(library: &Library, entry: &LibraryEntry, k: &Kit) -> El {
    let p = k.ext::<Palette>();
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
        .h(LIST_ROW_HEIGHT)
        .pl(LIST_ROW_PADDING + depth * SPACING_4)
        .pr(LIST_ROW_PADDING)
        .gap(INLINE_GAP)
        .center_y()
        .radius(LIST_ROW_ROUNDED)
        .hover_fill(p.accent);
    let (path, is_folder) = (entry.path.clone(), entry.dir);
    let row = match is_folder {
        true => row
            .expanded(is_open)
            .child(chevron(is_open, &p))
            .child(icon(&icons::FOLDER, SIZE_ICON_SM).color(p.muted_foreground)),
        false => row.child(file_badge(&entry.path, k)),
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

//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/library.rs at c1ba40413; changed: Rune's elements,
//! and what reads the folder is in crates/client.
//!
//! The Library page: what a person reads in the folder of the project, the newest files first, then all of them.

use std::collections::HashSet;

use rune::text::advance;
use rune::{Cx, El, ScrollSpec, Tx, col, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::library_page::LibraryPage;
use vibest_client::preview::is_markdown;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::file_meta::relative_file_path;
use vibest_state::library::{
    LibraryColumn, LibraryEntry, LibrarySort, file_size, folder_key, library_rows, modified_date, recent_files,
};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, PanelTab, file_name};
use vibest_ui::beside::{ListWidth, PageEdge, Side, beside, drawn_width, keeps_on_double, narrow_list, open_list_item};
use vibest_ui::comments::count_badge;
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{chevron, file_in_icon_place, file_tile, icon_button, icon_place, list_row, unread_tone};
use vibest_ui::style::{
    BORDER_LINE, EDGE, GAP, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_PADDING, PANEL_CARD_PADDING,
    PANEL_CARD_ROUNDED, SIZE_ICON, SIZE_ICON_SM, SIZE_TILE_LG, SPACING_3, SPACING_4, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use crate::PAGE;

const CARD: f32 = 168.0;
const CARD_PAGE: f32 = 144.0;
/// How many lines of a document fit its card.
const CARD_LINES: usize = 6;
const SIDE_WIDTH: f32 = 280.0;
const SIZE_COLUMN: f32 = 76.0;
const PAGE_KEY: &str = "library-page";

pub struct Library {
    page: LibraryPage,
    sort: LibrarySort,
    /// The keys of the open folders.
    open: HashSet<String>,
    list_width: ListWidth,
    /// Path whose ancestor folders were last expanded.
    revealed: Option<String>,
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
            list_width: ListWidth::of(SIDE_WIDTH),
            revealed: None,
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
    let mut changed = false;
    if app[&LIBRARY].page.has_news(&app[&STORE]) {
        with_page(app, LibraryPage::poll);
        changed = true;
    }
    let open = app[&STORE].panel().lists.open(PanelTab::Library).cloned();
    let path = open.as_ref().map(|file| file.path.clone());
    if app[&LIBRARY].revealed != path {
        app[&LIBRARY].revealed = path;
        if let Some(file) = open.as_ref()
            && let Some(relative) = relative_file_path(file, None)
        {
            let mut prefix = String::new();
            for part in relative.split('/').take(relative.matches('/').count()) {
                if !prefix.is_empty() {
                    prefix.push('/');
                }
                prefix.push_str(part);
                app[&LIBRARY].open.insert(folder_key(&prefix));
            }
        }
        changed = true;
    }
    changed
}

fn open(app: &mut App, path: &str, tx: &mut Tx) {
    if let Some(file) = app[&LIBRARY].page.file(path) {
        open_list_item(app, PanelTab::Library, file, tx, |app, file, _| {
            app[&STORE].open_item(PanelItem::File(file), false);
        });
    }
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let outer = keeps_on_double(
        col().key(PAGE_KEY).w_full().grow(1.0).shrink().min_h(0.0),
        PanelTab::Library,
        |app, file, _| app[&STORE].keep_list_item(PanelTab::Library, file),
    );
    let open_doc = app[&STORE].panel().lists.open(PanelTab::Library);
    let Some(doc) = open_doc else {
        let full = col()
            .key("library-full")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(list_view(app, cx, false, None, &k, &p));
        return at_once(outer.child(at_once(full)));
    };
    let Some(id) = app[&PAGE].id(&PanelItem::Tab(PanelTab::Library)) else {
        return at_once(outer);
    };
    let shown = if narrow_list(cx, PAGE_KEY) {
        col()
            .key("library-narrow")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(crate::document_view(
                app,
                id,
                cx,
                Some(PageEdge::Back),
                |_, shown| shown,
                &k,
                &p,
            ))
    } else {
        let list_shown = app[&STORE].panel().lists.list_shown(PanelTab::Library);
        let line = [0.0, 0.0, 0.0, BORDER_LINE];
        let side = list_shown.then(|| list_view(app, cx, true, Some(doc), &k, &p).border_sides(line, p.border));
        let beside_list = |cx: &Cx<App>, shown| {
            beside(
                cx,
                Side::Right,
                shown,
                side,
                "library-list-edge",
                app[&LIBRARY].list_width,
                |app| &mut app[&LIBRARY].list_width,
            )
        };
        crate::document_view(app, id, cx, Some(PageEdge::ListToggle(list_shown)), beside_list, &k, &p)
    };
    at_once(
        outer
            .child(at_once(shown))
            .children(crate::comments::bar(app, id, &k, &p)),
    )
}

fn list_view(app: &App, cx: &Cx<App>, small: bool, open_doc: Option<&PanelFile>, k: &Kit, p: &Palette) -> El {
    let library = &app[&LIBRARY];
    let entries = library.page.entries();
    let recent = if small { Vec::new() } else { recent_files(entries) };
    let title = (!small).then(|| {
        let refresh = icon_button(&icons::REFRESH_CW, "Refresh library", false)
            .on_press(|app: &mut App| with_page(app, LibraryPage::refresh))
            .build(k)
            .key("library-refresh");
        match recent.is_empty() {
            true => row().w_full().center_y().justify_end().child(refresh),
            false => row()
                .w_full()
                .pl(LIST_ROW_PADDING)
                .center_y()
                .justify_between()
                .child(text("Recent files").font(TEXT_XS_MEDIUM).color(p.muted_foreground))
                .child(refresh),
        }
    });
    let message = library.page.message();
    let tone = match library.page.has_failed() {
        true => unread_tone(app[&STORE].is_away(library.page.on()), p),
        false => p.muted_foreground,
    };
    let message = (!message.is_empty()).then(|| {
        let words = text(message).font(TEXT_SM).color(tone).wrap().w_full();
        let words = vibest_ui::prose::selectable(words).key("library-message");
        col().w_full().px(LIST_ROW_PADDING).child(words)
    });
    let cards = (!recent.is_empty()).then(|| {
        let cards: Vec<El> = recent.into_iter().map(|entry| card(&library.page, entry, k)).collect();
        row()
            .key("library-recent")
            .w_full()
            .gap(GAP)
            .pb(INLINE_GAP)
            .scroll_x()
            .children(cards)
    });
    let store = &app[&STORE];
    let listing = library_rows(entries, &library.open, library.sort);
    let side = small.then(|| drawn_width(cx, "library-list-edge", library.list_width));
    let width = match side {
        Some(side) => Some(side - BORDER_LINE),
        None => cx.layout_size(PAGE_KEY).map(|[width, _]| width),
    };
    let sizes = side.is_none_or(|side| side >= 380.0);
    let columns_shown = Columns::fitting(library, store, &listing, width, sizes);
    let rows: Vec<El> = listing
        .into_iter()
        .map(|entry| listed(library, store, entry, open_doc, columns_shown, k))
        .collect();
    let list = (!rows.is_empty()).then(|| {
        let head = row()
            .w_full()
            .h(LIST_ROW_HEIGHT)
            .px(LIST_ROW_PADDING)
            .center_y()
            .child(row().grow(1.0).child(heading(library, LibraryColumn::Name, p)))
            .children(columns_shown.date.map(|date| {
                columns(
                    columns_shown.size.then(|| heading(library, LibraryColumn::Size, p)),
                    heading(library, LibraryColumn::Modified, p),
                    date,
                )
            }));
        col().w_full().child(head).children(rows)
    });
    let page = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(EDGE)
        .pb(EDGE)
        .gap(SPACING_3)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(title)
        .children(message)
        .children(cards)
        .children(list);
    let project = app[&STORE].group().map(|group| group.key.clone());
    // Another page of the panel is there at once.
    k.scroll_bar(vibest_ui::reading::remember(at_once(page), project, "library"))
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
        None => page.center().child(file_tile(name, SIZE_TILE_LG, k)),
    };
    let about = format!("{kind} · {}", modified_date(entry.modified));
    let path = entry.path.clone();
    dragged(col(), library, &entry.path)
        .key(format!("recent-{}", entry.path))
        .label(name)
        .focusable(true)
        .help(entry.path.as_str())
        .w(CARD)
        .padding(PANEL_CARD_PADDING)
        .gap(INLINE_GAP)
        .radius(PANEL_CARD_ROUNDED)
        .border(BORDER_LINE, p.border)
        .fill(p.card)
        .hover_fill(p.accent)
        .child(page)
        .child(text(name).font(TEXT_SM).color(p.foreground).truncate().w_full())
        .child(text(about).font(TEXT_XS).color(p.muted_foreground).truncate().w_full())
        .on_press(move |app: &mut App, tx: &mut Tx| open(app, &path, tx))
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

fn listed(
    library: &Library,
    store: &Store,
    entry: &LibraryEntry,
    open_doc: Option<&PanelFile>,
    shown: Columns,
    k: &Kit,
) -> El {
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
    let is_selected =
        !entry.dir && open_doc.is_some_and(|doc| relative_file_path(doc, None) == Some(entry.path.as_str()));
    let row = dragged(list_row(is_selected, &p), &library.page, &entry.path)
        .key(key.clone())
        .label(file_name(&entry.path))
        .focusable(true)
        .a11y_selected(is_selected)
        .focus_selected(is_selected)
        .help(entry.path.as_str())
        .pl(LIST_ROW_PADDING + depth * SPACING_4);
    let (path, is_folder) = (entry.path.clone(), entry.dir);
    let row = match is_folder {
        true => row.expanded(is_open).child(icon_place(chevron(is_open, &p))),
        // As in the files: its kind stands where a folder has its chevron.
        false => row.child(file_in_icon_place(&entry.path, k)),
    };
    let comments =
        count_badge(unsent(library, store, entry), &p).map(|badge| badge.key(format!("file-comments-{}", entry.path)));
    let name = text(file_name(&entry.path)).font(TEXT_SM).color(p.foreground);
    row.child(name.truncate().grow(1.0).shrink().min_w(0.0))
        .children(comments)
        .children(shown.date.map(|date| {
            columns(
                shown.size.then(|| words(size)),
                words(modified_date(entry.modified)),
                date,
            )
        }))
        .on_press(move |app: &mut App, tx: &mut Tx| {
            if !is_folder {
                return open(app, &path, tx);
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

fn unsent(library: &Library, store: &Store, entry: &LibraryEntry) -> usize {
    (!entry.dir && !store.reviews().is_empty())
        .then(|| library.page.file(&entry.path))
        .flatten()
        .map_or(0, |file| store.unsent_comments_on(&file))
}

/// Which columns the whole list has: they go before a name is cut.
#[derive(Clone, Copy)]
struct Columns {
    /// How wide the dates are, if they are there.
    date: Option<f32>,
    size: bool,
}

impl Columns {
    fn fitting(
        library: &Library,
        store: &Store,
        entries: &[&LibraryEntry],
        width: Option<f32>,
        sizes: bool,
    ) -> Columns {
        // The head has room for its arrow whether the list is sorted by it or not, so a click moves nothing.
        let head = advance("Modified ↓", TEXT_XS_MEDIUM);
        let dates = entries
            .iter()
            .map(|entry| advance(&modified_date(entry.modified), TEXT_XS));
        let date = dates.fold(head, f32::max).ceil();
        let names = entries.iter().map(|entry| {
            let count = unsent(library, store, entry);
            let badge = match count {
                0 => 0.0,
                _ => INLINE_GAP + SIZE_ICON_SM + INLINE_GAP_TIGHT + advance(&count.to_string(), TEXT_XS),
            };
            let depth = entry.path.matches('/').count() as f32;
            let before = 2.0 * LIST_ROW_PADDING + depth * SPACING_4 + SIZE_ICON + INLINE_GAP;
            before + advance(file_name(&entry.path), TEXT_SM).ceil() + badge
        });
        let longest = names.fold(0.0, f32::max);
        // What the longest row leaves. Before the page was measured, everything.
        let spare = width.map_or(f32::INFINITY, |width| width - 2.0 * EDGE - longest - INLINE_GAP);
        Columns {
            date: (spare >= date).then_some(date),
            size: sizes && spare >= SIZE_COLUMN + date,
        }
    }
}

/// The columns on the right.
fn columns(size: Option<El>, modified: El, date: f32) -> El {
    row()
        .children(size.map(|size| row().w(SIZE_COLUMN).child(size)))
        .child(row().w(date).justify_end().child(modified))
}

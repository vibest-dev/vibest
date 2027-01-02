//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/mod.rs at c1ba40413; changed: Rune's
//! elements, and what follows the folder and the file is in crates/client.
//!
//! The Files page: the open file, its path and actions, and the folder it is in.

#![forbid(unsafe_code)]

mod comments;
mod contents;
mod empty;
mod find;
pub mod library;
mod menu;
mod path;
mod preview;
mod standalone;
mod target;
mod tree;
mod web;

use std::collections::HashMap;

use rune::{Color, Cx, El, KeyEvent, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuState, SegmentedControl};
use vibest_client::files_page::FilesPage;
use vibest_client::folder::Folder;
use vibest_client::github_links::GITHUB_LINKS;
use vibest_client::panel_pages::{Frame, PageId, Pages};
use vibest_client::preview::{Content, Preview, is_html};
use vibest_client::prose_files::PROSE_FILES;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Command, Layer, Slot};
use vibest_state::comments::Place;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FileMark, PanelFile, PanelTab, file_name};
use vibest_ui::beside::{ListWidth, PageEdge, Side, back_button, beside, list_button, narrow};
use vibest_ui::comments::CommentBox;
use vibest_ui::icons;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{icon_button, segmented, unread_tone};
use vibest_ui::style::{
    BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON, SIZE_TOOLBAR, SPACING_4, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::Arriving;

pub use self::contents::STORIES;
use self::menu::MenuOf;
use self::preview::Target;
pub use self::standalone::{
    captures_keys as standalone_captures_keys, comment_button as standalone_comment_button,
    comment_place as standalone_comment_place, drawing_ask as standalone_drawing_ask, escape as escape_standalone,
    flush_comments as flush_standalone_comments, is_mark_gone as is_standalone_mark_gone,
    loaded_text as standalone_loaded_text, on_key as standalone_on_key,
    reconcile_comments as reconcile_standalone_comments, reveal_comment as reveal_standalone_comment,
    sync as sync_standalone, sync_comment_words as sync_standalone_comment_words,
    take_navigated as standalone_take_navigated, view as view_standalone, web_meta as standalone_web_meta,
};

/// Whether live HTML page previews are available in this build (macOS web view, or Linux developer-tools stand-in).
pub const fn live_pages_available() -> bool {
    vibest_page::is_available()
}

pub(crate) const MACHINE: f32 = 80.0;

#[derive(Default)]
pub(crate) struct Files {
    page: FilesPage,
    tree: tree::FileTree,
    preview: preview::Shown,
    arriving: Option<Arriving>,
    menu: MenuState,
    menu_of: Option<MenuOf>,
    comments: CommentBox,
    places: HashMap<u64, Place>,
    data_version: u64,
    doc: target::DocCommentUi,
    tree_width: ListWidth,
    tree_alone: bool,
}

/// The open file, and how it is drawn.
type Sheet = (Preview, preview::Shown);

impl Frame<Sheet> for Files {
    fn file(&self) -> Option<&PanelFile> {
        self.page.file_read()
    }

    fn sheet(&self) -> Sheet {
        (self.page.sheet(), self.preview.clone())
    }

    fn put(&mut self, (page, shown): Sheet) {
        self.page.put(page);
        self.preview = shown;
        self.tree_alone = false;
        self.data_version += 1;
        self.doc = target::DocCommentUi::default();
    }
}

pub(crate) static PAGE: Slot<Pages<Files, Sheet>> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&PAGE)
        .slot(&standalone::SLOT)
        .on_poll(poll)
        .slot(&library::LIBRARY)
        .on_poll(library::poll)
        .slot(&web::WEB)
        .on_start(web::start)
        .slot(&GITHUB_LINKS)
        .slot(&PROSE_FILES)
        .slot(&web::STILLS)
        .on_poll(web::poll_still)
        .layer(Layer::Menu, web::draw_still)
        .command(Command::new("file.find", "Find in the file", find::open).when(preview::shows_text))
        .layer(Layer::Menu, menu::menus)
        .layer(Layer::Menu, path::menu)
        .layer(Layer::Menu, comments::agents);
}

/// Lets the page follow the store. What is on screen follows the page.
fn with_page<T>(app: &mut App, id: PageId, change: impl FnOnce(&mut FilesPage, &Store) -> T) -> T {
    let mut page = std::mem::take(&mut app[&PAGE][id].page);
    let said = change(&mut page, &app[&STORE]);
    let files = &mut app[&PAGE][id];
    let is_behind = files.preview.is_behind(&page);
    let file_changed = is_behind && files.preview.file.as_ref() != page.file();
    if file_changed {
        files.tree_alone = false;
    }
    let arrived = match page.preview().content() {
        Content::Image(_) if is_behind => files.arriving.take(),
        _ => None,
    };
    files.preview.follow(&page, arrived.and_then(|arrived| arrived.image));
    files.page = page;
    let mut tree = std::mem::take(&mut app[&PAGE][id].tree);
    tree.follow(&app[&PAGE][id].page, &app[&STORE]);
    app[&PAGE][id].tree = tree;
    if is_behind {
        let files = &mut app[&PAGE][id];
        files.data_version += 1;
        files.doc.selection = None;
        files.doc.line_selection = Default::default();
        if file_changed {
            files.doc.hovered_line = None;
            files.doc.room_heights.clear();
        }
        comments::sync(app, id);
    }
    said
}

/// Lets a picture that was read on screen once it is decoded.
fn decode(app: &mut App, id: PageId) -> bool {
    let files = &app[&PAGE][id];
    let Some(bytes) = files.page.preview().undecoded().cloned() else {
        return false;
    };
    let started = files.arriving.clone().filter(|arriving| arriving.is_of(&bytes));
    let arriving = started.unwrap_or_else(|| {
        let arriving = Arriving::new(app, bytes);
        app[&PAGE][id].arriving = Some(arriving.clone());
        arriving
    });
    if arriving.is_ready() {
        with_page(app, id, |page, _| page.decoded());
    }
    arriving.is_ready()
}

/// Whether no live-page screenshots are still being captured or loaded from disk.
pub fn ready(app: &App) -> bool {
    !web::has_pending_pictures(app)
}

fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    web::flush_live(app);
    let ids = Pages::sync_tabs(app, &PAGE, &[PanelTab::Files, PanelTab::Library]);
    for id in ids.iter().copied() {
        let item = app[&PAGE].shown(id);
        if app[&PAGE][id].page.has_news(&app[&STORE], item) {
            let item = item.cloned();
            let changed_root = with_page(app, id, |page, store| {
                page.poll(store, item.as_ref());
                page.changed_root()
            });
            if let Some((machine, root)) = changed_root {
                app[&PROSE_FILES].forget_missing_in(&machine, &root);
            }
            if item.is_some() {
                app[&PAGE][id].tree.reveal(tx);
            }
            changed = true;
        }
        changed |= decode(app, id);
        if app[&PAGE].shown(id).is_none() {
            CommentBox::flush_in(
                app,
                &STORE,
                move |app| &app[&PAGE][id].comments,
                move |app| &mut app[&PAGE][id].comments,
            );
            continue;
        }
        if let Some(file) = app[&PAGE][id].page.file().cloned()
            && app[&STORE].has_lines(&file)
            && let Some(mark) = app[&STORE].take_lines(&file)
        {
            match mark {
                FileMark::PagePart { selector, .. } if live_pages_available() && is_html(&file.path) => {
                    Target::Page(id).set_md_source(app, false);
                    web::peek_selector(app, Target::Page(id), file.path.clone(), selector);
                }
                FileMark::PagePart { line: Some(line), .. } => {
                    app[&PAGE][id].preview.mark(FileMark::Lines(line..=line));
                }
                FileMark::PagePart { line: None, .. } => {}
                other => app[&PAGE][id].preview.mark(other),
            }
        }
        changed |= preview::poll(app, id, tx);
        changed |= comments::poll(app, id, tx);
        changed |= tree::sync_reviews(app, id);
    }
    changed |= standalone::poll(app, tx);
    let targets: Vec<Target> = ids
        .into_iter()
        .map(Target::Page)
        .chain(app[&standalone::SLOT].is_open().then_some(Target::Slot))
        .collect();
    changed | web::poll(app, &targets, now, tx)
}

fn focused(app: &App) -> Option<PageId> {
    app[&PAGE].id(app[&STORE].panel().focused().active())
}

fn open_file(app: &mut App, file: PanelFile) {
    app[&STORE].open_item(PanelItem::File(file), false);
}

pub fn view(app: &App, cx: &mut Cx<App>, item: &PanelItem) -> El {
    let Some(id) = app[&PAGE].id(item) else { return col() };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let files = &app[&PAGE][id];
    if files.page.file().is_some_and(|file| file.project.is_some()) {
        return document_view(app, id, cx, None, |_, shown| shown, &k, &p);
    }
    let is_open = files.page.file().is_some();
    let narrow = narrow(cx, &id.key("files"), is_open);
    let has_tree = !is_open
        || if narrow {
            files.tree_alone
        } else {
            app[&PAGE].place(&app[&STORE], id).options.files_tree_open
        };
    let (page, has_diff_link) = if narrow && has_tree {
        (
            col()
                .w_full()
                .grow(1.)
                .shrink()
                .min_h(0.)
                .child(tree::view(app, id, &k, &p)),
            false,
        )
    } else {
        let (shown, has_diff_link) = match is_open {
            true => (preview::view(app, id, !has_tree, cx, &k, &p), false),
            false => empty::view(files, &k, &p),
        };
        // The line starts under the toolbar's own, so the file and the tree begin at one height.
        let line = [0.0, 0.0, 0.0, BORDER_LINE];
        let tree = has_tree.then(|| tree::view(app, id, &k, &p).border_sides(line, p.border));
        let page = beside(
            cx,
            Side::Right,
            shown,
            tree,
            "files-tree-edge",
            files.tree_width,
            move |app| &mut app[&PAGE][id].tree_width,
        );
        (page, has_diff_link)
    };
    // Another page of the panel is there at once.
    at_once(
        col()
            .key(id.key("files"))
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
                web::on_key(app, Target::Page(id), event, tx)
            })
            .child(toolbar(app, id, has_tree, narrow, has_diff_link, &k, &p))
            .child(page)
            .children(comments::bar(app, id, &k, &p)),
    )
}

/// A document shown inside Library, with back arrow when narrow and list toggle when wide. `under` puts what stands
/// under the bar around the document, so that the bar goes over all of it.
pub(crate) fn document_view(
    app: &App,
    id: PageId,
    cx: &mut Cx<App>,
    edge: Option<PageEdge>,
    under: impl FnOnce(&Cx<App>, El) -> El,
    k: &Kit,
    p: &Palette,
) -> El {
    let files = &app[&PAGE][id];
    let back = (edge == Some(PageEdge::Back)).then(|| {
        back_button()
            .on_press(|app: &mut App| {
                app[&STORE].change_panel(|panel| panel.lists.back(PanelTab::Library));
            })
            .build(k)
            .key("library-back")
    });
    let toggle = match edge {
        Some(PageEdge::ListToggle(shown)) => Some(
            list_button(shown, "list")
                .on_press(|app: &mut App| {
                    app[&STORE].change_panel(|panel| panel.lists.toggle_list(PanelTab::Library));
                })
                .build(k)
                .key("library-toggle-list"),
        ),
        _ => None,
    };
    let left = if back.is_some() { EDGE } else { SPACING_4 };
    let title = match files.page.file() {
        Some(_) => path::view(id, &files.page, k, p),
        None => row().grow(1.0),
    };
    let machine = files.page.file().and_then(|file| file.on.as_deref());
    let bar = row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .pl(left)
        .pr(EDGE)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .children(back)
        .child(title)
        .children(machine.map(|machine| machine_label(machine, p)))
        .children(web::button(app, Target::Page(id), k))
        .children(markdown_mode(app, id, k))
        .children(files.page.file().map(|_| actions_button(id, files, k)))
        .children(toggle);
    let comment_bar = edge.is_none().then(|| comments::bar(app, id, k, p)).flatten();
    let round_bottom_right = !matches!(edge, Some(PageEdge::ListToggle(true)));
    let shown = preview::view(app, id, round_bottom_right, cx, k, p);
    at_once(
        col()
            .key(id.key("files"))
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
                web::on_key(app, Target::Page(id), event, tx)
            })
            .child(bar)
            .child(under(cx, shown))
            .children(comment_bar),
    )
}

fn machine_label(machine: &str, p: &Palette) -> El {
    text(machine)
        .font(TEXT_XS)
        .color(p.muted_foreground)
        .truncate()
        .max_w(MACHINE)
}

fn actions_button(id: PageId, files: &Files, k: &Kit) -> El {
    Menu::new(id.key(menu::ACTIONS))
        .trigger(
            icon_button(&icons::ELLIPSIS, "File actions", false)
                .build(k)
                .key("files-more-actions"),
        )
        .open(files.menu.is_open() && files.menu_of == Some(MenuOf::Actions))
        .on_toggle(move |app: &mut App| menu::toggle_actions(&mut app[&PAGE][id]))
        .build_trigger(k)
}

fn markdown_mode(app: &App, id: PageId, k: &Kit) -> Option<El> {
    let is_document = matches!(
        app[&PAGE][id].page.preview().content(),
        Content::Text { document: Some(_), .. }
    );
    let is_source = app[&PAGE][id].preview.md_source;
    let modes = SegmentedControl::new(&["Preview", "Source"], Some(usize::from(is_source)))
        .key(id.key("files-md"))
        .segment_key(0, "files-md-Preview")
        .segment_key(1, "files-md-Source")
        .label("View")
        .fit()
        .on_pick(move |app: &mut App, at, _: &mut Tx| Target::Page(id).set_md_source(app, at == 1));
    is_document.then(|| segmented(modes, k))
}

fn toolbar(app: &App, id: PageId, has_tree: bool, narrow: bool, has_diff_link: bool, k: &Kit, p: &Palette) -> El {
    let files = &app[&PAGE][id];
    let root = files.page.folder().map(|folder| folder.root());
    let file = files.page.file();
    let machine = match file {
        Some(file) => file.on.as_deref(),
        None => root.and_then(|root| root.on.as_deref()),
    };
    let title = match file {
        Some(_) => path::view(id, &files.page, k, p),
        None => {
            let name = folder_name(root.and_then(|root| root.cwd.as_deref()));
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(INLINE_GAP)
                .center_y()
                .child(icon(&icons::FOLDER, SIZE_ICON).color(p.muted_foreground))
                .child(text(name).font(TEXT_SM).color(p.foreground).truncate())
        }
    };
    let actions = match file {
        Some(_) => Some(actions_button(id, files, k)),
        None => (app[&STORE].has_repositories() && !has_diff_link).then(|| {
            icon_button(&icons::GIT_COMPARE, "Show changes", false)
                .on_press(|app: &mut App| app[&STORE].show_changes())
                .build(k)
                .key("files-show-changes")
        }),
    };
    let is_page = web::has_page(app, Target::Page(id));
    let search = (!is_page).then(|| {
        icon_button(&icons::SEARCH, "Search files", false)
            .on_press(move |app: &mut App, tx: &mut Tx| tree::search(app, id, tx))
            .build(k)
            .key("files-search")
    });
    let toggle = file.map(|_| {
        list_button(has_tree, "files")
            .on_press(move |app: &mut App| {
                if narrow {
                    app[&PAGE][id].tree_alone = !has_tree;
                } else {
                    app[&STORE].change_panel(|panel| panel.focused_mut().options.files_tree_open = !has_tree);
                }
            })
            .build(k)
            .key("files-toggle-tree")
    });
    row()
        .key("files-toolbar")
        .w_full()
        .h(SIZE_TOOLBAR)
        .pl(SPACING_4)
        .pr(EDGE)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .child(title)
        .children(machine.map(|machine| machine_label(machine, p)))
        .children(web::button(app, Target::Page(id), k))
        .children(markdown_mode(app, id, k))
        .children(actions)
        .children(search)
        .children(toggle)
}

fn folder_name(folder: Option<&str>) -> &str {
    match folder.map(|folder| file_name(folder.trim_end_matches('/'))) {
        Some("") => "/",
        Some(name) => name,
        None => "Files",
    }
}

/// Says what there is instead of files.
fn note(words: &str, p: &Palette) -> El {
    said(words, p.muted_foreground)
}

/// Says why the files of this folder could not be read.
fn unread(app: &App, folder: &Folder, why: &str, p: &Palette) -> El {
    said(why, unread_tone(app[&STORE].is_away(folder.root().on.as_deref()), p))
}

fn said(words: &str, tone: Color) -> El {
    let words = text(words).font(TEXT_SM).color(tone).wrap().w_full();
    col().w_full().padding(EDGE).child(vibest_ui::prose::selectable(words))
}

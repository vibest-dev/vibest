//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/mod.rs at c1ba40413; changed: Rune's
//! elements, and what follows the folder and the file is in crates/client.
//!
//! The Files page: the open file, its path and actions, and the folder it is in.

#![forbid(unsafe_code)]

mod empty;
mod find;
pub mod library;
mod menu;
mod path;
mod picture;
mod preview;
mod tree;

use rune::{Cx, Drag, El, Phase, Transition, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuState};
use vibest_client::files_page::FilesPage;
use vibest_client::preview::Content;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Command, Layer, Slot};
use vibest_state::panel_state::{PanelItem, PanelState};
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::icons;
use vibest_ui::parts::{divider, icon_button, pill};
use vibest_ui::style::{BODY, CHROME_ICON, INLINE_GAP, INLINE_GAP_TIGHT, META};
use vibest_ui::theme::Palette;
use vibest_ui::tile::picture;

use self::menu::MenuOf;

const TOOLBAR: f32 = 44.0;
const TREE: f32 = 211.0;
const TREE_LEAST: f32 = 176.0;
const TREE_MOST: f32 = 420.0;
const MACHINE: f32 = 80.0;

#[derive(Default)]
pub(crate) struct Files {
    page: FilesPage,
    tree: tree::FileTree,
    preview: preview::Shown,
    /// The picture that is open over the window.
    picture: picture::Zoomed,
    menu: MenuState,
    menu_of: Option<MenuOf>,
    /// How wide the person made the tree.
    wide: Option<f32>,
}

pub(crate) static PAGE: Slot<Files> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&PAGE)
        .on_poll(poll)
        .slot(&library::LIBRARY)
        .on_poll(library::poll)
        .command(Command::new("file.find", "Find in the file", find::open).when(preview::shows_code))
        .layer(Layer::Dialog, picture::over)
        .layer(Layer::Menu, menu::menus)
        .layer(Layer::Menu, path::menu);
}

/// Lets the page follow the store. What is on screen follows the page.
fn with_page<T>(app: &mut App, change: impl FnOnce(&mut FilesPage, &Store) -> T) -> T {
    let mut page = std::mem::take(&mut app[&PAGE].page);
    let said = change(&mut page, &app[&STORE]);
    let image = match page.preview().content() {
        Content::Image(bytes) if app[&PAGE].preview.is_behind(&page) => picture(app, bytes.clone()),
        _ => None,
    };
    let files = &mut app[&PAGE];
    files.preview.follow(&page, image);
    files.tree.follow(&page);
    files.page = page;
    said
}

fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut has_news = app[&PAGE].page.has_news(&app[&STORE]);
    if has_news {
        with_page(app, FilesPage::poll);
        app[&PAGE].tree.reveal(tx);
    }
    if let Some(file) = app[&PAGE].page.file().cloned()
        && app[&STORE].has_lines(&file)
        && let Some(lines) = app[&STORE].take_lines(&file)
    {
        app[&PAGE].preview.mark(lines);
    }
    has_news |= preview::poll(app, tx);
    picture::poll(app, now, tx) || has_news
}

/// Changes what the panel keeps for the project on screen.
fn change_panel(app: &mut App, change: impl FnOnce(&mut PanelState)) {
    let project = app[&STORE].group().map(|group| group.key.clone());
    if let Some(project) = project {
        app[&STORE].update_panel(&project, change);
    }
}

fn open_file(app: &mut App, file: PanelFile) {
    app[&STORE].open_item(PanelItem::File(file), false);
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let files = &app[&PAGE];
    let is_open = files.page.file().is_some();
    let has_tree = !is_open || app[&STORE].panel().files_tree_open;
    let shown = match is_open {
        true => preview::view(app, cx, &k, &p),
        false => empty::view(files, &k, &p),
    };
    let wide = files.wide.unwrap_or(TREE);
    let tree = has_tree.then(|| {
        let edge = divider("files-tree-edge").on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
            let wanted = match drag.phase {
                Phase::Down => {
                    drag.data = wide;
                    return;
                }
                Phase::Move => drag.data - drag.dx,
                Phase::Up if drag.cancelled() => drag.data,
                Phase::Up => return,
            };
            app[&PAGE].wide = Some(wanted.clamp(TREE_LEAST, TREE_MOST));
        });
        row()
            .key("files-beside")
            .h_full()
            .child(edge)
            .child(col().w(wide).h_full().child(tree::view(app, &k, &p)))
    });
    let room = col().grow(1.0).shrink().min_w(0.0).h_full().child(shown);
    col()
        .key("files")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(toolbar(app, has_tree, &k, &p))
        .child(row().w_full().grow(1.0).shrink().min_h(0.0).child(room).children(tree))
        // Another page of the panel is there at once.
        .mount_whole()
        .transition(Transition::none())
}

fn toolbar(app: &App, has_tree: bool, k: &Kit, p: &Palette) -> El {
    let files = &app[&PAGE];
    let root = files.page.folder().map(|folder| folder.root());
    let file = files.page.file();
    let machine = match file {
        Some(file) => file.on.as_deref(),
        None => root.and_then(|root| root.on.as_deref()),
    };
    let title = match file {
        Some(_) => path::view(&files.page, k, p),
        None => {
            let name = folder_name(root.and_then(|root| root.cwd.as_deref()));
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(INLINE_GAP)
                .center_y()
                .child(icon(&icons::FOLDER, CHROME_ICON).color(p.muted))
                .child(text(name).font(BODY).color(p.foreground).truncate())
        }
    };
    let actions = match file {
        Some(_) => {
            let actions = Menu::new(menu::ACTIONS)
                .trigger(
                    icon_button(&icons::ELLIPSIS, "File actions", false)
                        .build(k)
                        .key("files-more-actions"),
                )
                .open(files.menu.is_open() && files.menu_of == Some(MenuOf::Actions))
                .on_toggle(|app: &mut App| menu::toggle_actions(&mut app[&PAGE]));
            Some(actions.build_trigger(k))
        }
        None => app[&STORE].has_repositories().then(|| {
            icon_button(&icons::GIT_COMPARE, "Show changes", false)
                .on_press(|app: &mut App| app[&STORE].show_changes())
                .build(k)
                .key("files-show-changes")
        }),
    };
    let search = icon_button(&icons::SEARCH, "Search files", false)
        .on_press(tree::search)
        .build(k);
    let toggle = file.map(|_| {
        let label = if has_tree { "Hide files" } else { "Show files" };
        icon_button(&icons::SIDEBAR, label, has_tree)
            .on_press(|app: &mut App| change_panel(app, |panel| panel.files_tree_open = !panel.files_tree_open))
            .build(k)
            .key("files-toggle-tree")
    });
    let is_document = matches!(files.page.preview().content(), Content::Text { document: Some(_), .. });
    let is_source = app[&STORE].panel().md_source;
    // Markdown as formatted text or as it is written.
    let modes = [("Preview", false), ("Source", true)].map(|(label, source)| {
        pill(label, source == is_source)
            .on_press(move |app: &mut App| change_panel(app, |panel| panel.md_source = source))
            .build(k)
            .key(format!("files-md-{label}"))
    });
    row()
        .w_full()
        .h(TOOLBAR)
        .px(10.0)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], p.border)
        .child(title)
        .children(machine.map(|machine| text(machine).font(META).color(p.muted).truncate().max_w(MACHINE)))
        .children(modes.into_iter().filter(|_| is_document))
        .children(actions)
        .child(search.key("files-search"))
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
    let words = text(words).font(META).color(p.dim).wrap().w_full();
    col().w_full().px(12.0).py(INLINE_GAP).child(words)
}

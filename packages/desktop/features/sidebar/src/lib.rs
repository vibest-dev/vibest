//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/mod.rs at 281337fb5; changed: Rune's elements,
//! and the project on screen is scrolled to by a tick.
//!
//! The sidebar: Attention and Automation with their counts, the projects, and the settings button with what there is to
//! say about connections.

#![forbid(unsafe_code)]

mod chooser;
mod drag;
mod pins;
mod projects;
mod rows;

pub use chooser::STORIES;

use std::ops::Range;

use rune::{Color, Cx, El, Icon, PointerPress, ScrollSpec, Tx, col, el, icon, row, text};
use rune_kit::{Kit, KitCx as _, MenuEntry, MenuItem, context_menu};
use vibest_client::store::sidebar::SidebarRows;
use vibest_client::store::{Page, STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::groups::ProjectGroup;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::machine_links::{ConnectionLine, connection_line};
use vibest_state::splits::Item;
use vibest_state::watch::{List, is_reading, unread_lines};
use vibest_ui::icons;
use vibest_ui::look::for_menu;
use vibest_ui::parts::{bar, icon_button, list_line, ringed, sidebar_row, sidebar_selected, sidebar_selected_ink};
use vibest_ui::style::{
    BORDER_LINE, BUTTON_ICON_SM_SIZE, INLINE_GAP, PANE_GAP, SIDEBAR_MENU_BUTTON_HEIGHT as ROW,
    SIDEBAR_MENU_BUTTON_PADDING as PAD, SIZE_ICON, SIZE_TILE_SM, SPACING_1, SPACING_1 as ROW_GAP, SPACING_4, TEXT_SM,
    TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::card_height;

const BOTTOM: f32 = SPACING_4;

/// Where to see a row, what changes it, and what takes it away.
type RowMenu = (Vec<MenuEntry>, Vec<MenuEntry>, Vec<MenuEntry>);

#[derive(Clone, Copy)]
pub struct Rows {
    pub add: fn(&App, &ProjectKey, El, &Kit) -> El,
    pub program: fn(&Store, &ProjectGroup, &RowId) -> &'static vibest_ui::apps::Row,
    pub edit: fn(&mut App, &ProjectKey, &RowId, &mut Tx),
    pub editing: fn(&App) -> bool,
    pub field: fn(&App, &RowId, &Kit) -> Option<El>,
    pub open: fn(&mut App, &ProjectKey, &Item, PointerPress, &mut Tx),
    pub menu: fn(&App, &ProjectKey, &Item, (f32, f32)) -> RowMenu,
}

#[derive(Default)]
struct Sidebar {
    rows: Option<Rows>,
    edges: [bool; 2],
    /// The lines of the projects that are wholly in sight.
    seen: Range<usize>,
    /// The project whose menu is open.
    menu: Option<projects::Open>,
    /// Where the menu of the list itself is open.
    list_menu: Option<PointerPress>,
    /// The environment and project id that were just added, until the lists have it.
    added: Option<(String, String)>,
    archiving: Vec<projects::Archiving>,
    /// The project that the list was last scrolled to.
    shown: Option<String>,
}

static SIDEBAR: Slot<Sidebar> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&SIDEBAR)
        .slot(&chooser::CHOOSER)
        .slot(&chooser::HOST_MENU)
        .layer(Layer::Menu, projects::draw_card)
        .layer(Layer::Menu, projects::draw_menu)
        .layer(Layer::Menu, draw_list_menu)
        .layer(Layer::Menu, chooser::draw_menu)
        .layer(Layer::Dialog, chooser::draw)
        .on_poll(projects::tick)
        .on_poll(chooser::tick);
    projects::register(app);
}

pub fn join(app: &mut App, rows: Rows) {
    app[&SIDEBAR].rows = Some(rows);
}

/// Whether a menu or a name's field in it is open, which keeps it where it is.
pub fn is_held(app: &App) -> bool {
    let sidebar = &app[&SIDEBAR];
    sidebar.menu.is_some() || sidebar.list_menu.is_some() || sidebar.rows.is_some_and(|rows| (rows.editing)(app))
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let is_connected = state.note.is_empty();
    let hubs = [
        hub(app, Page::Attention, "Attention", store.attention_count(), &k),
        hub(app, Page::Automation, "Automation", store.automation_count(), &k),
    ];
    let unread: Vec<String> = [List::Projects, List::Sessions, List::Statuses]
        .iter()
        .filter(|_| is_connected)
        .flat_map(|list| unread_lines(state, list))
        .collect();
    let none = matches!(store.page(), Page::Attention | Page::Automation | Page::Settings)
        && is_connected
        && store.groups().is_empty()
        && unread.is_empty()
        && !is_reading(state, &List::Projects);
    let empty = none.then(|| {
        text("No vibest projects yet.")
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .px(PAD)
            .pt(PAD)
    });
    let line = match is_connected {
        true => connection_line(&state.environments),
        false => ConnectionLine::own(store.snapshot().note()),
    };
    let SidebarRows { pinned, projects } = store.sidebar_rows();
    let window = cx.window_size();
    let rows = rows::projects(app, projects, unread, window, &k);
    let list = col()
        .key("sidebar-lists")
        .label("Projects")
        .w_full()
        .px(PANE_GAP)
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .gap(ROW_GAP)
        .pb(BOTTOM)
        .scroll(ScrollSpec::default())
        .on_scroll_offset_state(|app: &mut App, pos, _| {
            let edges = [pos.offset[1] > 0., pos.offset[1] < pos.max[1]];
            if app[&SIDEBAR].edges != edges {
                app[&SIDEBAR].edges = edges;
            }
        })
        .on_secondary_press(|app: &mut App, at: PointerPress, _: &mut Tx| app[&SIDEBAR].list_menu = Some(at))
        .child(heading(&k))
        .children(empty)
        .child(rows);
    let rule = |at: usize| {
        let reserved = el().mx(PANE_GAP + PAD).h(BORDER_LINE);
        if app[&SIDEBAR].edges[at] {
            reserved.fill(p.border)
        } else {
            reserved
        }
    };
    // Over the page it stands off the window's edge itself.
    let top = if store.sidebar_open() { PANE_GAP } else { 0. };
    col()
        .w_full()
        .h_full()
        // The button that hides it stands over it, in the window.
        .child(col().w_full().pt(top).window_drag().child(bar()))
        .child(
            col()
                .w_full()
                .px(PANE_GAP)
                .pt(ROW_GAP)
                .pb(INLINE_GAP)
                .gap(ROW_GAP)
                .children(hubs),
        )
        .children(pins::view(pinned, window, &k))
        .child(rule(0))
        .child(list)
        .child(rule(1))
        .child(footer(line, &k))
}

/// An icon in the place of a tile, so that the words beside it begin where those beside a tile do.
fn placed(glyph: &'static Icon, size: f32, tone: Color) -> El {
    let place = row().size(SIZE_TILE_SM, card_height(SIZE_TILE_SM)).center();
    place.child(icon(glyph, size).color(tone))
}

fn name(words: &str, p: &Palette) -> El {
    text(words).font(TEXT_SM).color(p.foreground).truncate_fade()
}

/// The row of a page that is about every project, with how many wait there.
fn hub(app: &App, page: Page, label: &'static str, count: usize, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let on = *app[&STORE].page() == page;
    let (key, glyph): (_, &'static Icon) = match page {
        Page::Attention => ("attention", &icons::ATTENTION),
        _ => ("automation", &icons::AUTOMATION),
    };
    // What waits in Attention waits for the person.
    let tone = match page {
        Page::Attention => p.foreground,
        _ => p.muted_foreground,
    };
    let count = (count > 0).then(|| {
        text(count.to_string())
            .key(format!("{key}-count"))
            .font(TEXT_XS)
            .color(tone)
    });
    let line = sidebar_row(k).focus_selected(on).a11y_selected(on);
    let line = if on { sidebar_selected(line, k) } else { line };
    line.key(key)
        .on_press(move |app: &mut App, _: &mut Tx| app[&STORE].open(page.clone()))
        .child(placed(
            glyph,
            SIZE_ICON,
            if on { p.foreground } else { p.muted_foreground },
        ))
        .child(
            name(label, &p)
                .color(if on { sidebar_selected_ink(k) } else { p.foreground })
                .grow(1.0),
        )
        .children(count)
}

/// The heading of the projects, with the button that adds one.
fn heading(k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let add = icon_button(&icons::PLUS, "Add project", false).on_press(chooser::open);
    list_line()
        .h(ROW)
        .pl(PAD)
        .pr(PAD - (BUTTON_ICON_SM_SIZE - SIZE_ICON) / 2.)
        .child(text("Projects").font(TEXT_XS_MEDIUM).color(p.muted_foreground))
        .child(el().grow(1.0))
        .child(add.build(k).key("add-project"))
}

fn footer(line: Option<ConnectionLine>, k: &Kit) -> El {
    let settings = icon_button(&icons::SETTINGS, "Settings", false)
        .on_press(|app: &mut App, _: &mut Tx| app[&STORE].open(Page::Settings));
    // The glyph stands under those of the rows; the bottom keeps the same room to the edge.
    let edge = PANE_GAP + PAD - (BUTTON_ICON_SM_SIZE - SIZE_TILE_SM) / 2.0;
    row()
        .w_full()
        .px(edge)
        .pt(ROW_GAP)
        .pb(edge)
        .gap(INLINE_GAP)
        .center_y()
        .child(settings.build(k).key("settings"))
        .children(line.map(|line| connection(line, k)))
}

/// The line beside Settings. A press on it shows the environments.
fn connection(line: ConnectionLine, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let whole = line.whole();
    let tone = if line.needs_person {
        p.foreground
    } else {
        p.muted_foreground
    };
    let words = |words: &str| text(words).font(TEXT_XS).color(tone);
    // A space at the edge of a text has no width: it stands as a margin.
    let before = (!line.before.is_empty()).then(|| words(line.before.trim_end()).mr(SPACING_1));
    let after = words(line.after.trim_start());
    let after = if line.after.starts_with(' ') {
        after.ml(SPACING_1)
    } else {
        after
    };
    ringed(row(), &p)
        .key("connection")
        .focusable(true)
        .label(whole.clone())
        .help(whole)
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .center_y()
        .on_press(|app: &mut App, tx: &mut Tx| {
            app.run("settings.open:environments", tx);
        })
        .children(before)
        .child(words(&line.name).truncate().shrink().min_w(0.0))
        .child(after)
}

/// The menu of the right mouse button beside the projects.
fn draw_list_menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(at) = app[&SIDEBAR].list_menu else { return };
    let item = |label: &str, command: &'static str| {
        let item = MenuItem::new(label).key(format!("sidebar-menu-{command}"));
        item.on_select_tx(move |app: &mut App, tx: &mut Tx| {
            app[&SIDEBAR].list_menu = None;
            app.run(command, tx);
        })
    };
    context_menu("sidebar-menu", rune::el(), Some(at))
        .on_close(|app: &mut App| app[&SIDEBAR].list_menu = None)
        .item(item("Add project…", "project.add"))
        .separator()
        .item(item("Settings", "settings.open"))
        .build_overlay(&for_menu(&cx.kit()), over);
}

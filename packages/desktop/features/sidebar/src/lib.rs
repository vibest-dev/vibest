//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/mod.rs at 281337fb5; changed: Rune's elements,
//! and the project on screen is scrolled to by a tick.
//!
//! The sidebar: Attention and Automation with their counts, the projects, the machines that need something, the used
//! limits and the settings button. The project switcher is here too.

#![forbid(unsafe_code)]

mod limits;
mod machines;
mod projects;
mod switcher;

use rune::{Cursor, Cx, El, Icon, PointerPress, ScrollSpec, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _, MenuItem, context_menu};
use vibest_client::store::{Page, STORE};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::machine_links::machine_link_rows;
use vibest_state::watch::{List, is_reading, unread_lines};
use vibest_ui::icons;
use vibest_ui::parts::{beside_lights, icon_button};
use vibest_ui::style::{
    BODY, BODY_MEDIUM, CHROME_ICON, HIT_BOX, INLINE_GAP, META, META_MEDIUM, RADIUS, SECTION, SIDEBAR_FOOTER,
    SIDEBAR_HEADER, SIDEBAR_HEADER_PAD,
};
use vibest_ui::theme::Palette;

const ROW: f32 = 32.0;
const ROW_GAP: f32 = 4.0;
/// Beside a row, and in it.
const SIDE: f32 = 4.0;
const PAD: f32 = 8.0;
const BOTTOM: f32 = 16.0;

#[derive(Default)]
struct Sidebar {
    /// The project under the pointer, and since when.
    hovered: Option<(String, f64)>,
    /// The project whose card is open.
    card: Option<String>,
    /// The project whose menu is open.
    menu: Option<projects::Open>,
    /// Where the menu of the list itself is open.
    list_menu: Option<PointerPress>,
    adding: Option<Job<projects::Added>>,
    /// The project that was just added, until the lists have it.
    added: Option<String>,
    archiving: Vec<projects::Archiving>,
    /// Since when Control is held.
    control: Option<f64>,
    /// Control was held long enough: the projects show the numbers that open them.
    is_numbered: bool,
    /// The project that the list was last scrolled to.
    shown: Option<String>,
}

static SIDEBAR: Slot<Sidebar> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&SIDEBAR)
        .layer(Layer::Menu, projects::draw_card)
        .layer(Layer::Menu, projects::draw_menu)
        .layer(Layer::Menu, draw_list_menu)
        .on_poll(projects::tick)
        .on_modifiers(projects::control);
    projects::register(app);
    switcher::register(app);
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let is_connected = state.note.is_empty();
    let hubs = [
        hub(app, Page::Attention, "Attention", store.attention_count(), &p),
        hub(app, Page::Automation, "Automation", store.automation_count(), &p),
    ];
    let unread: Vec<String> = [List::Projects, List::Sessions]
        .iter()
        .filter(|_| is_connected)
        .flat_map(|list| unread_lines(state, list))
        .collect();
    let none = is_connected && store.groups().is_empty() && unread.is_empty() && !is_reading(state, &List::Projects);
    let empty = none.then(|| {
        text("No vibest projects yet.")
            .font(BODY)
            .color(p.muted)
            .mx(SIDE)
            .px(PAD)
            .pt(PAD)
    });
    let rows = store.groups().iter().enumerate();
    let rows: Vec<El> = rows
        .map(|(at, group)| projects::project_row(app, at, group, &k))
        .collect();
    let links = match is_connected {
        true => machine_link_rows(&state.environments),
        false => vec![],
    };
    let links = links.into_iter().map(|link| machines::machine_row(app, link, &k));
    let list = col()
        .key("sidebar-lists")
        .label("Projects")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .gap(ROW_GAP)
        .pb(BOTTOM)
        .scroll(ScrollSpec::default())
        .on_secondary_press(|app: &mut App, at: PointerPress, _: &mut Tx| app[&SIDEBAR].list_menu = Some(at))
        .child(heading(&state.note, &k))
        .children(empty)
        .children(rows)
        .children(links)
        .children(unread.into_iter().map(|line| machines::unread_row(line, &k)));
    col()
        .w_full()
        .h_full()
        .child(header(app, cx))
        .child(col().w_full().pt(PAD).pb(ROW_GAP).gap(ROW_GAP).children(hubs))
        .child(list)
        .children(limits::limits(app, &k))
        .child(footer(&k))
}

/// The title-bar row: the traffic lights' room and the button that hides the sidebar.
fn header(app: &App, cx: &mut Cx<App>) -> El {
    let hide = icon_button(&icons::PANEL_LEFT_CLOSE, "Hide sidebar", false).on_press(|app: &mut App, tx: &mut Tx| {
        app.run("sidebar.toggle", tx);
    });
    row()
        .w_full()
        .h(SIDEBAR_HEADER)
        .pt(SIDEBAR_HEADER_PAD)
        .pl(beside_lights(app, cx))
        .center_y()
        .window_drag()
        .child(hide.build(&cx.kit()).key("hide-sidebar"))
}

/// A row of the sidebar; `on` while it is the one on screen.
fn line(on: bool, p: &Palette) -> El {
    let line = row()
        .focusable(true)
        .focus_selected(on)
        .h(ROW)
        .mx(SIDE)
        .px(PAD)
        .gap(INLINE_GAP)
        .center_y()
        .radius(RADIUS)
        .cursor(Cursor::Pointer);
    match on {
        true => line.fill(p.selected).border(1.0, p.border),
        false => line.hover_fill(p.hover),
    }
}

fn name(words: &str, p: &Palette) -> El {
    text(words)
        .font(BODY_MEDIUM)
        .color(p.foreground)
        .truncate()
        .shrink()
        .min_w(0.0)
}

/// The row of a page that is about every project, with how many wait there.
fn hub(app: &App, page: Page, label: &'static str, count: usize, p: &Palette) -> El {
    let on = *app[&STORE].page() == page;
    let (key, glyph): (_, &'static Icon) = match page {
        Page::Attention => ("attention", &icons::ATTENTION),
        _ => ("automation", &icons::AUTOMATION),
    };
    // What waits in Attention waits for the person.
    let (font, tone) = match page {
        Page::Attention => (META_MEDIUM, p.foreground),
        _ => (META, p.dim),
    };
    let count = (count > 0).then(|| text(count.to_string()).font(font).color(tone));
    line(on, p)
        .key(key)
        .on_press(move |app: &mut App, _: &mut Tx| app[&STORE].open(page.clone()))
        .child(icon(glyph, CHROME_ICON).color(if on { p.foreground } else { p.muted }))
        .child(name(label, p).grow(1.0))
        .children(count)
}

/// The heading of the projects, with what the client says about its connection and the button that adds one.
fn heading(note: &str, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let add = icon_button(&icons::PLUS, "Add project", false).on_press(projects::add);
    row()
        .w_full()
        .h(ROW)
        .pl(SIDE + PAD)
        .pr(PAD)
        .gap(INLINE_GAP)
        .center_y()
        .child(text("Projects").font(SECTION).color(p.muted))
        .child(
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .justify_end()
                .child(text(note).font(META).color(p.dim).truncate().shrink().min_w(0.0)),
        )
        .child(add.build(k).key("add-project"))
}

fn footer(k: &Kit) -> El {
    let settings = icon_button(&icons::SETTINGS, "Settings", false)
        .on_press(|app: &mut App, _: &mut Tx| app[&STORE].open(Page::Settings));
    row()
        .w_full()
        .h(SIDEBAR_FOOTER)
        // The glyph stands under those of the rows.
        .px(SIDE + PAD - (HIT_BOX - CHROME_ICON) / 2.0)
        .center_y()
        .child(settings.build(k).key("settings"))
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
        .item(item("Keyboard shortcuts", "shortcuts.open"))
        .item(item("Settings", "settings.open"))
        .build_overlay(&cx.kit(), over);
}

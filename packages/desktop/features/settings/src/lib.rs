//! From the present client, apps/vibest-desktop/crates/app/src/ui/settings/mod.rs at aa0908a79; changed: Rune's
//! elements, and the controls of a row are in `rows`.
//!
//! The settings: a page for the look, the keyboard, the alerts and the machines. A control changes the person's settings,
//! and whoever draws with them draws again.

#![forbid(unsafe_code)]

mod add_machine;
mod alerts;
mod keyboard;
mod look;
mod machines;
mod pressed;
mod rows;

use std::collections::BTreeMap;

use rune::{Color, Cx, El, ScrollSpec, Transition, col, row, text};
use rune_kit::{Callout, Kit, KitCx as _, NumberFieldState};
use vibest_client::settings::files::FILES;
use vibest_client::store::{Page, STORE};
use vibest_kernel::{App, Builder, Command, Family, Layer, Slot};
use vibest_ui::parts::raised;
use vibest_ui::stories::Story;
use vibest_ui::style::{BODY, CARD_INSET_X, EDGE, RADIUS, TAB_HEIGHT, TITLE};
use vibest_ui::theme::Palette;

use crate::rows::Row;

const PAGE_X: f32 = 16.0;
const NAMES_WIDTH: f32 = 160.0;
const NAMES_GAP: f32 = 2.0;
/// With less room, as with a large zoom, the names of the pages stand over the page.
const NARROW: f32 = 640.0;
const ROOM: &str = "settings-room";
/// Wider than this a control is too far from its name.
const PAGE_MAX: f32 = 720.0;
const GROUP_GAP: f32 = 24.0;

/// A part of a page: its heading and its rows.
type Group = (&'static str, Vec<Row>);

/// Draws what is on a page.
type Contents = fn(&App, &Kit) -> Vec<Group>;

/// The pages, in their order, each with its name.
const PAGES: &[(&str, Contents)] = &[
    ("Look", look::page),
    ("Keyboard", keyboard::page),
    ("Alerts", alerts::page),
    (machines::NAME, machines::page),
];

/// The pages of this feature, for `--scene`.
pub const STORIES: &[Story] = &[
    ("settings", |app| show(app, 0)),
    ("settings-keyboard", |app| show(app, 1)),
    ("settings-alerts", |app| show(app, 2)),
    ("settings-machines", |app| show(app, 3)),
];

pub(crate) static OPEN: Slot<Open> = Slot::new();

#[derive(Default)]
pub(crate) struct Open {
    /// The page, by its place in [`PAGES`].
    page: usize,
    /// The row whose list of values is open.
    list: Option<String>,
    /// What is typed into the rows with a number.
    numbers: BTreeMap<String, NumberFieldState>,
    /// The command that gets the next key pressed.
    waiting: Option<String>,
}

pub fn register(app: &mut Builder) {
    app.slot(&OPEN).layer(Layer::Menu, open_list);
    app.slot(&machines::MACHINES).on_poll(machines::poll);
    app.slot(&add_machine::ADDING)
        .layer(Layer::Dialog, add_machine::draw)
        .on_poll(add_machine::poll);
    let open = Command::new("settings.open", "Settings", |app, _| app[&STORE].open(Page::Settings));
    app.command(open.keys(&["cmd-,"]));
    for (at, (name, _)) in PAGES.iter().enumerate() {
        let command = format!("settings.open:{}", name.to_lowercase());
        app.command(Command::new(command, format!("Settings: {name}"), move |app, _| {
            show(app, at);
        }));
    }
    // Every page there is has a command of its own above.
    app.family(Family {
        name: "settings.open",
        takes: &["page"],
        read: |_| None,
    });
}

/// Opens the settings at one of their pages, by its place in [`PAGES`].
fn show(app: &mut App, page: usize) {
    app[&OPEN].page = page;
    app[&STORE].open(Page::Settings);
}

/// Whether a page of the settings is on screen.
fn is_shown(app: &App, page: &str) -> bool {
    *app[&STORE].page() == Page::Settings && PAGES[app[&OPEN].page].0 == page
}

/// The settings under the window's first bar.
pub fn view(app: &App, cx: &Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let bar = match app[&STORE].sidebar_open() {
        true => bar.pl(PAGE_X),
        false => bar,
    };
    let title = text("Settings").font(TITLE).color(p.foreground).truncate();
    let mistakes = app[&FILES].mistakes();
    let mistakes = (!mistakes.is_empty()).then(|| {
        let callout = Callout::warning()
            .title("These can't be used, and changes to them are not saved")
            .description(mistakes.join("\n"))
            .wrap_anywhere()
            .role("alert");
        col().w_full().px(PAGE_X).pb(EDGE).child(callout.build(&k))
    });
    let shown = app[&OPEN].page;
    let (name, page) = PAGES[shown];
    let groups = page(app, &k).into_iter().map(|group| rows::section(app, group, &k));
    // Each page keeps its own place, and another one is there at once.
    let page = col()
        .key(format!("settings-page-{}", name.to_lowercase()))
        .label(name)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .pb(PAGE_X)
        .pr(PAGE_X)
        .child(col().w_full().max_w(PAGE_MAX).gap(GROUP_GAP).children(groups))
        .scroll(ScrollSpec::default())
        .mount_whole()
        .transition(Transition::none());
    let is_narrow = cx.layout_size(ROOM).is_some_and(|[room, _]| room < NARROW);
    let page = col().grow(1.0).shrink().min_w(0.0).min_h(0.0).child(k.scroll_bar(page));
    let (body, page) = match is_narrow {
        true => (col().gap(EDGE), page.w_full()),
        false => (row().gap(GROUP_GAP), page.h_full()),
    };
    let body = body
        .key(ROOM)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .pl(PAGE_X)
        .pt(EDGE)
        .child(names(shown, is_narrow, &p))
        .child(page);
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(bar.child(title))
        .children(mistakes)
        .child(body)
}

/// The names of the pages, to go to one.
fn names(shown: usize, is_narrow: bool, p: &Palette) -> El {
    let names = PAGES.iter().enumerate().map(|(at, (name, _))| {
        let is_on = at == shown;
        let tone = if is_on { p.foreground } else { p.muted };
        let row = row()
            .key(format!("settings-{}", name.to_lowercase()))
            .role("tab")
            .focusable(true)
            .focus_selected(is_on)
            .h(TAB_HEIGHT)
            .px(CARD_INSET_X)
            .center_y()
            .child(text(*name).font(BODY).color(tone).truncate());
        let row = match is_on {
            true => raised(row, p),
            false => row.radius(RADIUS).border(1.0, Color::TRANSPARENT).hover_fill(p.hover),
        };
        let row = if is_narrow { row } else { row.w_full() };
        row.on_press(move |app: &mut App| app[&OPEN].page = at)
    });
    let list = match is_narrow {
        true => row().flex_wrap(),
        false => col().w(NAMES_WIDTH),
    };
    list.role("tablist")
        .label("Settings")
        .shrink_by(0.0)
        .gap(NAMES_GAP)
        .children(names)
}

/// The list of values that is open, over the window.
fn open_list(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let open = &app[&OPEN];
    if *app[&STORE].page() != Page::Settings {
        return;
    }
    let k = cx.kit();
    if is_shown(app, machines::NAME) {
        machines::open_icons(app, &k, over);
    }
    let Some(list) = &open.list else { return };
    let (_, page) = PAGES[open.page];
    let mut rows = page(app, &k).into_iter().flat_map(|(_, rows)| rows);
    if let Some(row) = rows.find(|row| row.key == *list) {
        row.open_list(app, &k, over);
    }
}

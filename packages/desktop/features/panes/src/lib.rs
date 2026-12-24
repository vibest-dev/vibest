//! The conversation of a project: the tabs of its sessions and terminals, what opens, moves and closes them, and the start
//! page.

#![forbid(unsafe_code)]

mod commands;
mod new_menu;
mod start;
mod tab_menu;
mod tabs;

use rune::{Cx, El, Tx, col};
use rune_kit::{Kit, KitCx as _, Menu, MenuEntry, MenuState};
use vibest_client::store::{Closing, STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::watch::{List, is_reading, unread_lines};
use vibest_ui::dialog::confirm;
use vibest_ui::parts::{empty_state, pill};
use vibest_ui::style::INLINE_GAP;
use vibest_ui::theme::Palette;

use start::Start;
use tab_menu::Stopping;

/// What the open menu is of.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum MenuOf {
    /// The button that adds a tab.
    New,
    /// The tabs out of sight at the start and at the end of the row.
    Before,
    After,
    /// The tabs that were put away.
    Away,
    /// A right-click on the tab with this key.
    Tab(String, f32, f32),
    StartTab(f32, f32),
    /// The start page's choices.
    Harness,
    Machine,
}

#[derive(Default)]
pub(crate) struct Panes {
    menu: MenuState,
    menu_of: Option<MenuOf>,
    /// The project and the tab that were last brought into view.
    shown: Option<(String, String)>,
    /// How many tabs are out of sight before and after what shows of the row.
    unseen: (usize, usize),
    start: Start,
    stopping: Vec<Stopping>,
}

pub(crate) static PANES: Slot<Panes> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&PANES).layer(Layer::Menu, menus).on_poll(poll);
    commands::register(app);
}

/// The conversation on screen under the row of its tabs, which stands in this bar; or why there is none.
pub fn view(app: &App, cx: &mut Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let store = &app[&STORE];
    let page = if store.project().is_none() {
        without_project(store, &k)
    } else if store.start().is_some() {
        start::view(app, cx)
    } else if store.tab().is_some() {
        col()
    } else {
        empty_state(
            "No conversation is running",
            "The plus button above opens an agent or a terminal.",
            &k.ext::<Palette>(),
        )
    };
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(tabs::view(app, cx, bar))
        .child(page.w_full().grow(1.0).shrink().min_h(0.0))
}

fn without_project(store: &Store, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let state = &store.snapshot().state;
    if !store.groups().is_empty() {
        return empty_state(
            "Not found",
            "This page doesn't exist, or its project is not listed.",
            &p,
        );
    }
    if !state.note.is_empty() || is_reading(state, &List::Projects) {
        return col();
    }
    let unread = unread_lines(state, &List::Projects);
    if !unread.is_empty() {
        return empty_state("No projects could be loaded", &unread.join("\n"), &p);
    }
    let choose = pill("Choose a folder…", true).on_press(|app: &mut App, tx: &mut Tx| {
        app.run("project.add", tx);
    });
    col()
        .center()
        .gap(INLINE_GAP)
        .child(empty_state("No projects", "Add the folder you work in.", &p).h_fit())
        .child(choose.build(k).key("add-first-project"))
}

/// Gives the keyboard to the conversation on screen, which the person chose.
pub fn focus(app: &App, tx: &mut Tx) {
    if app[&STORE].start().is_some() {
        tx.focus_when_shown(start::TASK, false);
    }
}

fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let has_started = start::poll(app, tx);
    let has_stopped = tab_menu::poll(app, tx);
    let has_moved = tabs::poll(app, tx);
    has_started || has_stopped || has_moved
}

impl Panes {
    fn is_open(&self, of: &MenuOf) -> bool {
        self.menu.is_open() && self.menu_of.as_ref() == Some(of)
    }

    fn open_menu(&mut self, of: MenuOf) {
        self.menu = MenuState::with_open(!self.is_open(&of));
        self.menu_of = Some(of);
    }
}

/// A menu and the button that opens it have the same name.
fn menu(of: &MenuOf) -> Menu {
    match of {
        MenuOf::New => Menu::new("new-session-menu"),
        MenuOf::Before => Menu::new("tabs-before-menu"),
        MenuOf::After => Menu::new("tabs-after-menu"),
        MenuOf::Away => Menu::new("tabs-away-menu"),
        MenuOf::Tab(_, x, y) | MenuOf::StartTab(x, y) => Menu::new("tab-menu").at(*x, *y),
        MenuOf::Harness => Menu::new("start-harness-menu"),
        MenuOf::Machine => Menu::new("start-place-menu"),
    }
}

/// Makes a button open a menu.
pub(crate) fn opens(app: &App, of: MenuOf, button: El, k: &Kit) -> El {
    menu(&of)
        .trigger(button)
        .open(app[&PANES].is_open(&of))
        .on_toggle(move |app: &mut App| app[&PANES].open_menu(of.clone()))
        .build_trigger(k)
}

/// The open menu, over the page.
fn menus(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let panes = &app[&PANES];
    let Some(of) = panes.menu_of.as_ref().filter(|_| panes.menu.is_open()) else {
        return;
    };
    let k = cx.kit();
    let project = app[&STORE].group().map(|group| group.key.as_str()).unwrap_or_default();
    let entries = match of {
        MenuOf::New => new_menu::entries(app, project, None, &k),
        MenuOf::Before | MenuOf::After | MenuOf::Away => tabs::listed(app, of, &k),
        MenuOf::Tab(tab, ..) => tab_menu::entries(app, project, tab, &k),
        MenuOf::StartTab(..) => vec![tab_menu::close_start()],
        MenuOf::Harness => start::harnesses(app, &k),
        MenuOf::Machine => start::machines(app),
    };
    let menu = entries.into_iter().fold(menu(of), |menu, entry| match entry {
        MenuEntry::Item(item) => menu.item(*item),
        MenuEntry::Separator => menu.separator(),
        MenuEntry::Label(words) => menu.group_label(words),
        MenuEntry::Custom(el) => menu.custom(el),
    });
    menu.show_access_keys(false)
        .open_state(&panes.menu, |app: &mut App| &mut app[&PANES].menu)
        .build_overlay(&k, over);
}

/// Closes tabs or a pane once the person said yes, when there is something to ask first.
pub(crate) fn close(app: &mut App, closing: Option<Closing>) {
    if let Some(closing) = closing {
        let (title, words) = (closing.title.clone(), closing.text.clone());
        confirm(app, title, words, "Close", move |app, _| app[&STORE].close(closing));
    }
}

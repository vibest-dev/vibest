//! The conversation of a project: the tabs of its sessions and terminals, the panes of a tab side by side, which show a
//! terminal or what was said in it, what opens, moves and closes them, and the start page.

#![forbid(unsafe_code)]

mod commands;
mod handoff;
mod new_menu;
mod pane_head;
mod peek;
mod split;
mod start;
mod tab_menu;
mod tabs;

use rune::{Cx, El, Transition, Tx, col, el};
use rune_kit::{Kit, KitCx as _, Menu, MenuEntry, MenuState, SegmentedControl, SegmentedMetrics};
use vibest_client::store::{AskKey, Beside, Closing, Renaming, STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::model::Session;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_state::watch::{List, is_reading, unread_lines};
use vibest_ui::dialog::{self, confirm};
use vibest_ui::parts::{empty_state, pill};
use vibest_ui::style::{CONTROL_INSET_X, INLINE_GAP, META};
use vibest_ui::theme::Palette;

pub use handoff::{STORIES, open as handoff};
use pane_head::Branches;
use peek::Looked;
pub use peek::{close as close_look, look, look_into};
use split::Dragged;
use tab_menu::Stopping;

/// The control "Terminal | Chat".
const SWITCH_HEIGHT: f32 = 20.0;

/// The terminals of panes. Another part of the app has them, and the app hands them over with [`join`]. A pane is empty
/// without them.
#[derive(Clone, Copy)]
pub struct Terminals {
    /// What a pane shows in a place of this size: its terminal, or the last screen and what helps.
    pub view: fn(&App, &mut Cx<App>, &str, (f32, f32)) -> El,
    /// Gives the keyboard to the terminal of a pane, as soon as it is drawn. It asks at once: a button that is pressed
    /// in the same frame asks for its field after it, and the last one gets it.
    pub choose: fn(&mut App, &str, &mut Tx),
    /// Takes the keyboard for a terminal or an agent that the person asked for, until it is there.
    pub wait: fn(&mut App, &mut Tx),
    /// Whether it still waits for one.
    pub is_waiting: fn(&App) -> bool,
}

/// The conversations of sessions, which another part of the app draws in the panes of their terminals.
#[derive(Clone, Copy)]
pub struct Chats {
    /// The conversation of the session in a pane, in a place of this size.
    pub view: fn(&App, &mut Cx<App>, &str, (f32, f32)) -> El,
    /// Gives the keyboard to its field, as soon as that is drawn.
    pub choose: fn(&str, &mut Tx),
    /// The same field for the task of an agent that is still to start, by the key of the start page.
    pub task: fn(&App, &mut Cx<App>, &str) -> El,
    /// Takes the files that are dropped on a page into its field.
    pub drops: fn(El, &str) -> El,
}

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
    /// A right-click on the line over this pane.
    Pane(String, f32, f32),
    /// The button that opens something beside a pane.
    Beside(Beside),
    /// A right-click on the card of the agent with this pane.
    Agent(String, f32, f32),
    /// The start page's choices.
    Harness,
    Role,
    Machine,
}

#[derive(Default)]
pub(crate) struct Panes {
    menu: MenuState,
    menu_of: Option<MenuOf>,
    /// The project and the tab that were last brought into view.
    shown: Option<(String, String)>,
    /// The project whose start page is on screen.
    start: Option<String>,
    stopping: Vec<Stopping>,
    terminals: Option<Terminals>,
    chats: Option<Chats>,
    /// The panes on screen that show a conversation.
    chatting: Vec<String>,
    /// Shows an item on the page Attention.
    show_ask: Option<fn(&mut App, AskKey)>,
    branches: Branches,
    /// The room of the panes, as it was last laid out.
    room: (f32, f32),
    dragged: Option<Dragged>,
    peek: Option<Looked>,
    /// The pane that the keyboard was last meant for.
    typed_into: Option<String>,
}

pub(crate) static PANES: Slot<Panes> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&PANES)
        .slot(&tabs::UNSEEN)
        .layer(Layer::Sheet, peek::draw)
        .layer(Layer::Menu, menus)
        .on_poll(poll);
    commands::register(app);
    handoff::register(app);
    tab_menu::register(app);
}

/// Hands over what panes show and the way to an item of Attention, before the window opens.
pub fn join(app: &mut App, terminals: Terminals, chats: Chats, show_ask: fn(&mut App, AskKey)) {
    app[&PANES].terminals = Some(terminals);
    app[&PANES].chats = Some(chats);
    app[&PANES].show_ask = Some(show_ask);
}

/// Whether something is looked into, over the page.
pub fn is_looking(app: &App) -> bool {
    app[&PANES].peek.is_some()
}

/// Opens the menu of an agent's card, where the pointer is in the window.
pub fn open_agent_menu(app: &mut App, agent: &Session, x: f32, y: f32) {
    app[&PANES].open_menu(MenuOf::Agent(peek::pane_of(agent), x, y));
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
        split::view(app, cx)
    } else {
        empty_state(
            "No conversation is running",
            "The plus button above opens an agent or a terminal.",
            &k.ext::<Palette>(),
        )
    };
    // Another tab is there at once.
    let page = page.mount_whole().transition(Transition::none());
    let page = match tabs::selected(store) {
        Some((tab, _)) => page.key(format!("of-{tab}")),
        None => page,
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
        return col().key("no-project");
    }
    let unread = unread_lines(state, &List::Projects);
    if !unread.is_empty() {
        return empty_state("No projects could be loaded", &unread.join("\n"), &p);
    }
    let choose = pill("Choose a folder…", true).on_press(|app: &mut App, tx: &mut Tx| {
        app.run("project.add", tx);
    });
    col()
        .key("no-project")
        .center()
        .gap(INLINE_GAP)
        .child(empty_state("No projects", "Add the folder you work in.", &p).h_fit())
        .child(choose.build(k).key("add-first-project"))
}

/// Gives the keyboard to the conversation on screen, which the person chose, or to what is looked into.
pub fn focus(app: &mut App, tx: &mut Tx) {
    let terminals = app[&PANES].terminals;
    if let Some(terminals) = terminals.filter(|_| app[&STORE].is_opening()) {
        (terminals.wait)(app, tx);
    } else if let Some(start) = app[&STORE].start_key().filter(|_| app[&PANES].peek.is_none()) {
        if let Some(chats) = app[&PANES].chats {
            (chats.choose)(&start, tx);
        }
    } else if let Some(pane) = typed_into(app) {
        match app[&PANES].chats.filter(|_| app[&STORE].is_chat(&pane)) {
            Some(chats) => (chats.choose)(&pane, tx),
            None => {
                if let Some(terminals) = terminals {
                    (terminals.choose)(app, &pane, tx);
                }
            }
        }
    }
}

/// The pane whose terminal or conversation takes the keyboard on this page.
pub(crate) fn typed_into(app: &App) -> Option<String> {
    let of_tab = || Some(app[&STORE].shown_layout()?.focused().to_string());
    peek::pane(app).or_else(of_tab)
}

/// What a pane shows in a place of this size: its terminal, or the conversation of its session. The terminal stays
/// attached behind that, in its size, so that it is there at once.
fn contents(app: &App, cx: &mut Cx<App>, pane: &str, size: (f32, f32)) -> El {
    let Panes { terminals, chats, .. } = &app[&PANES];
    let chats = chats.filter(|_| app[&STORE].is_chat(pane));
    let terminal = terminals.map(|terminals| (terminals.view)(app, cx, pane, size));
    let terminal = terminal.map(|terminal| match chats {
        Some(_) => terminal.opacity(0.0).inert().a11y_hidden(),
        None => terminal,
    });
    let chat = chats.map(|chats| (chats.view)(app, cx, pane, size).absolute(0.0, 0.0));
    el().size(size.0, size.1).children(terminal).children(chat)
}

/// The control that shows the terminal of a session or its conversation; None where there is no session.
fn switch(app: &App, pane: &str, k: &Kit) -> Option<El> {
    let store = &app[&STORE];
    let shown = pane.to_string();
    let control = SegmentedControl::new(&["Terminal", "Chat"], Some(usize::from(store.is_chat(pane))))
        .key(format!("pane-view-{pane}"))
        .segment_key(0, format!("pane-terminal-{pane}"))
        .segment_key(1, format!("pane-chat-{pane}"))
        .label("View")
        .fit()
        .on_pick(move |app: &mut App, at, _: &mut Tx| app[&STORE].switch_chat(&shown, at == 1));
    // As small as the words of the line it stands in.
    let mut k = k.clone();
    k.ty.ui = META;
    k.metrics.segmented = Some(SegmentedMetrics {
        height: SWITCH_HEIGHT,
        padding_x: CONTROL_INSET_X,
        ..SegmentedMetrics::kit(&k)
    });
    store.has_chat(pane).then(|| control.build(&k))
}

/// Has the store follow the conversations on screen, and no others: none while nobody sees the window.
fn follow_chats(app: &mut App) -> bool {
    let store = &app[&STORE];
    let layout = store.shown_layout();
    let panes = layout
        .iter()
        .flat_map(SplitLayout::shown)
        .map(|(pane, _)| pane.to_string());
    let mut shown: Vec<String> = panes
        .chain(peek::pane(app))
        .filter(|pane| store.visible() && store.is_chat(pane))
        .collect();
    shown.sort();
    shown.dedup();
    if app[&PANES].chatting == shown {
        return false;
    }
    let before = std::mem::replace(&mut app[&PANES].chatting, shown.clone());
    for pane in before.iter().filter(|pane| !shown.contains(pane)) {
        app[&STORE].hide_chat(pane);
    }
    for pane in shown.iter().filter(|pane| !before.contains(pane)) {
        app[&STORE].show_chat(pane);
    }
    true
}

/// Asks for the name of a tab or of a pane.
pub(crate) fn rename(app: &mut App, renaming: Option<Renaming>) {
    if let Some(renaming) = renaming {
        let (title, now) = (renaming.title, renaming.now.clone());
        dialog::rename(app, title, now, move |app, name, _| app[&STORE].rename(renaming, name));
    }
}

fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let polled = [
        start::poll(app, tx),
        tab_menu::poll(app, tx),
        tabs::poll(app, tx),
        pane_head::poll(app, now, tx),
        peek::poll(app),
        follow_chats(app),
    ];
    // Another terminal takes the keyboard when nothing else on the page has it, also from one that is waited for and
    // closed before it was there, and one that is looked into always.
    let pane = typed_into(app);
    if app[&PANES].typed_into != pane {
        if pane.is_some() && (app[&PANES].peek.is_some() || is_waiting(app) || tx.focused().is_none()) {
            focus(app, tx);
        }
        app[&PANES].typed_into = pane;
    }
    polled.contains(&true)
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
        MenuOf::Pane(_, x, y) => Menu::new("pane-menu").at(*x, *y),
        MenuOf::Beside(to) => Menu::new(match to.side {
            Side::Down => format!("split-down-menu-{}", to.pane),
            _ => format!("split-right-menu-{}", to.pane),
        }),
        MenuOf::Agent(_, x, y) => Menu::new("agent-menu").at(*x, *y),
        MenuOf::Harness => Menu::new("start-harness-menu"),
        MenuOf::Role => Menu::new("start-role-menu"),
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
        MenuOf::Pane(pane, ..) => tab_menu::of_split(app, project, pane, &k),
        MenuOf::Beside(to) => new_menu::entries(app, project, Some(to), &k),
        MenuOf::Agent(pane, ..) => tab_menu::of_agent(app, project, pane),
        MenuOf::Harness => start::harnesses(app, &k),
        MenuOf::Role => start::roles(app),
        MenuOf::Machine => start::machines(app),
    };
    let menu = entries.into_iter().fold(menu(of), |menu, entry| match entry {
        MenuEntry::Item(item) => menu.item(*item),
        MenuEntry::Separator => menu.separator(),
        MenuEntry::Label(words) => menu.group_label(words),
        MenuEntry::Custom(el) => menu.custom(el),
    });
    menu.open_state(&panes.menu, |app: &mut App| &mut app[&PANES].menu)
        .build_overlay(&k, over);
}

/// Whether the keyboard waits for a terminal or an agent that the person asked for.
fn is_waiting(app: &App) -> bool {
    app[&PANES]
        .terminals
        .is_some_and(|terminals| (terminals.is_waiting)(app))
}

/// Whether the pane in front is one that is still to come. Until it is there, a command means it and not the pane that was
/// in front before.
pub(crate) fn is_awaited(app: &App) -> bool {
    is_waiting(app) && app[&STORE].is_opening()
}

/// Closes tabs or a pane once the person said yes, when there is something to ask first.
pub(crate) fn close(app: &mut App, closing: Option<Closing>) {
    if let Some(closing) = closing {
        let (title, words) = (closing.title.clone(), closing.text.clone());
        confirm(app, title, words, "Close", move |app, _| app[&STORE].close(closing));
    }
}

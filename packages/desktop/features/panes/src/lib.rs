//! The conversation of a project: the tabs of its sessions and terminals, the panes of a tab side by side, which show a
//! terminal or what was said in it, what opens, moves and closes them, and the start page.

#![forbid(unsafe_code)]

mod commands;
mod handoff;
mod new_menu;
mod no_agent;
mod peek;
mod projects;
mod split;
mod start;
mod tab_menu;
mod tabs;

use rune::{Cx, Drag, El, Tx, col, el};
use rune_kit::{Kit, KitCx as _, Menu, MenuEntry, MenuState};
use vibest_client::store::{AskKey, Closing, Renaming, STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::identity::{Field, ProjectKey, RowId};
use vibest_state::model::Session;
use vibest_state::watch::{List, is_reading, unread_lines};
use vibest_ui::dialog::{self, confirm};
use vibest_ui::hover;
use vibest_ui::parts::{empty_state, pill, raised};
use vibest_ui::style::{INLINE_GAP, SPACING_2, SPACING_3, SPACING_4, TEXT_SM};
use vibest_ui::theme::Palette;

pub use handoff::{STORIES, open as handoff};
use peek::Looked;
pub use peek::{close as close_look, look_into};
pub use projects::view;
use tab_menu::Stopping;
pub use tab_menu::entries as row_entries;
pub use tabs::{add_session, app_of, edit_row, editor, open_row_menu};

/// The terminals of panes. Another part of the app has them, and the app hands them over with [`join`]. A pane is empty
/// without them.
#[derive(Clone, Copy)]
pub struct Terminals {
    /// What a pane shows in a place of this size: its terminal, or the last screen and what helps. Nothing while the
    /// pane shows a conversation; its terminal is only attached then.
    pub view: fn(&App, &mut Cx<App>, &RowId, (f32, f32)) -> El,
    /// A press or a drag on the room around the terminal, which is this wide.
    pub press_around: fn(&mut App, &RowId, f32, &mut Drag, &mut Tx),
    /// Gives the keyboard to the terminal of a pane, as soon as it is drawn. It asks at once: a button that is pressed
    /// in the same frame asks for its field after it, and the last one gets it.
    pub choose: fn(&mut App, &RowId, &mut Tx),
    /// Takes the keyboard for a terminal or an agent that the person asked for, until it is there.
    pub wait: fn(&mut App, &mut Tx),
    /// Whether it still waits for one.
    pub is_waiting: fn(&App) -> bool,
}

/// The conversations of sessions, which another part of the app draws in the panes of their terminals.
#[derive(Clone, Copy)]
pub struct Chats {
    /// The conversation of the session in a pane, in a place of this size.
    pub view: fn(&App, &mut Cx<App>, &RowId, (f32, f32)) -> El,
    /// Gives the keyboard to its field, as soon as that is drawn.
    pub choose: fn(&Field, &mut Tx),
    /// The same field for the task of an agent that is still to start, by the key of the start page.
    pub task: fn(&App, &mut Cx<App>, &Field) -> El,
    /// Takes the files that are dropped on a page into its field.
    pub drops: fn(El, &Field) -> El,
}

/// What the open menu is of.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum MenuOf {
    New(ProjectKey),
    Tab(ProjectKey, vibest_state::splits::Item, f32, f32),
    StartTab(f32, f32),
    /// A right-click on the card of the agent with this pane.
    Agent(RowId, f32, f32),
    /// The start page's choices.
    Harness,
    Role,
    Machine,
}

#[derive(Default)]
pub(crate) struct Panes {
    menu: MenuState,
    menu_of: Option<MenuOf>,
    /// The project in use while its start page is on screen.
    start: Option<ProjectKey>,
    stopping: Vec<Stopping>,
    terminals: Option<Terminals>,
    chats: Option<Chats>,
    /// The panes on screen that show a conversation.
    chatting: Vec<RowId>,
    /// Shows an item on the page Attention.
    show_ask: Option<fn(&mut App, AskKey)>,
    /// The room of the projects, as it was last laid out.
    room: (f32, f32),
    peek: Option<Looked>,
    editing: Option<tabs::Editing>,
    /// The pane that the keyboard was last meant for.
    typed_into: Option<RowId>,
}

pub(crate) static PANES: Slot<Panes> = Slot::new();

pub fn editing_row(app: &App) -> bool {
    app[&PANES].editing.is_some()
}

/// Whether the menu of a row or of a project's new session is open, which the sidebar opens too.
pub fn has_row_menu(app: &App) -> bool {
    let panes = &app[&PANES];
    panes.menu.is_open() && matches!(panes.menu_of, Some(MenuOf::New(_) | MenuOf::Tab(..)))
}

pub fn register(app: &mut Builder) {
    app.slot(&PANES)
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
    app[&PANES].open_menu(MenuOf::Agent(agent.key(), x, y));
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
    let no_agent = state
        .local_environment_id
        .as_deref()
        .filter(|id| no_agent::missing_here(state, id))
        .map(|_| {
            raised(col(), &p)
                .w_full()
                .max_w(420.0)
                .mt(SPACING_2)
                .px(SPACING_3)
                .py(SPACING_2)
                .child(no_agent::notice("no-coding-agent", k))
        });
    col()
        .key("no-project")
        .center()
        .gap(INLINE_GAP)
        .px(SPACING_4)
        .child(empty_state("No projects", "Add the folder you work in.", &p).h_fit())
        .child(choose.build(k).key("add-first-project"))
        .children(no_agent)
}

/// Gives the keyboard to the conversation on screen, which the person chose, or to what is looked into.
pub fn focus(app: &mut App, tx: &mut Tx) {
    if editing_row(app) {
        return;
    }
    let terminals = app[&PANES].terminals;
    if let Some(terminals) = terminals.filter(|_| app[&STORE].is_opening()) {
        (terminals.wait)(app, tx);
    } else if let Some(start) = app[&STORE].start_field().filter(|_| app[&PANES].peek.is_none()) {
        if let Some(chats) = app[&PANES].chats {
            (chats.choose)(&start, tx);
        }
    } else if let Some(pane) = typed_into(app) {
        match app[&PANES].chats.filter(|_| app[&STORE].is_chat(&pane)) {
            Some(chats) => (chats.choose)(&Field::Message { row: pane }, tx),
            None => {
                if let Some(terminals) = terminals {
                    (terminals.choose)(app, &pane, tx);
                }
            }
        }
    }
}

/// The pane whose terminal or conversation takes the keyboard on this page.
pub(crate) fn typed_into(app: &App) -> Option<RowId> {
    let of_tab = || app[&STORE].shown_key();
    peek::pane(app).or_else(of_tab)
}

/// What a pane shows in a place of this size: its terminal, or the conversation of its session. The terminal stays
/// attached behind that, in its size, so that it is there at once.
fn contents(app: &App, cx: &mut Cx<App>, pane: &RowId, size: (f32, f32)) -> El {
    let Panes { terminals, chats, .. } = &app[&PANES];
    let chats = chats.filter(|_| app[&STORE].is_chat(pane));
    let terminal = terminals.map(|terminals| (terminals.view)(app, cx, pane, size));
    let chat = chats.map(|chats| (chats.view)(app, cx, pane, size).absolute(0.0, 0.0));
    el().size(size.0, size.1).children(terminal).children(chat)
}

/// The room around the terminal of a pane, below it. A drag that begins there marks from the start of a line.
fn around(app: &App, pane: &RowId) -> Option<El> {
    let terminals = app[&PANES].terminals.filter(|_| !app[&STORE].is_chat(pane))?;
    let pane = pane.clone();
    let room = el().key("around").pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0));
    Some(
        room.a11y_hidden()
            .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| {
                (terminals.press_around)(app, &pane, split::TERMINAL_INSET, drag, tx);
            }),
    )
}

/// Has the store follow the conversations on screen, and no others: none while nobody sees the window.
fn follow_chats(app: &mut App) -> bool {
    let store = &app[&STORE];
    let panes = store.shown_terminals().into_iter();
    let mut shown: Vec<RowId> = panes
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
        !app[&PANES].menu.is_open() && hover::release(app, now, tx),
        start::poll(app, tx),
        tab_menu::poll(app, tx),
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

/// A menu and the button that opens it have the same name, in each of the projects on screen.
fn menu(project: &ProjectKey, of: &MenuOf) -> Menu {
    let named = |name: &str| Menu::new(format!("{name}-menu-{project}"));
    match of {
        MenuOf::New(owner) => Menu::new(format!("new-session-menu-{owner}")),
        MenuOf::Tab(_, _, x, y) | MenuOf::StartTab(x, y) => Menu::new("tab-menu").at(*x, *y),
        MenuOf::Agent(_, x, y) => Menu::new("agent-menu").at(*x, *y),
        MenuOf::Harness => named("start-harness"),
        MenuOf::Role => named("start-role"),
        MenuOf::Machine => named("start-place"),
    }
}

/// Makes a button in a project open a menu. The press makes that project the one in use, which the menu is about.
pub(crate) fn opens(app: &App, project: &ProjectKey, of: MenuOf, button: El, k: &Kit) -> El {
    let is_used = matches!(of, MenuOf::New(_)) || app[&STORE].group().is_some_and(|used| &used.key == project);
    menu(project, &of)
        .trigger(button)
        .open(is_used && app[&PANES].is_open(&of))
        .on_toggle(move |app: &mut App| {
            hover::hold(app);
            app[&PANES].open_menu(of.clone());
        })
        .build_trigger(k)
}

/// The open menu, over the page.
fn menus(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let panes = &app[&PANES];
    let Some(of) = panes.menu_of.as_ref().filter(|_| panes.menu.is_open()) else {
        return;
    };
    let k = cx.kit();
    let project = match of {
        MenuOf::New(owner) | MenuOf::Tab(owner, ..) => owner,
        _ => {
            let Some(group) = app[&STORE].group() else { return };
            &group.key
        }
    };
    let entries = match of {
        MenuOf::New(owner) => tabs::new_entries(app, owner, &k),
        MenuOf::Tab(owner, tab, ..) => {
            let (mut entries, ends) = tab_menu::entries(app, owner, tab, cx.window_size());
            if !ends.is_empty() {
                entries.push(MenuEntry::Separator);
            }
            entries.extend(ends);
            entries
        }
        MenuOf::StartTab(..) => vec![tab_menu::close_start()],
        MenuOf::Agent(pane, ..) => tab_menu::of_agent(app, pane, cx.window_size()),
        MenuOf::Harness => start::harnesses(app, project, &k),
        MenuOf::Role => start::roles(app, project),
        MenuOf::Machine => start::machines(app),
    };
    let menu = entries.into_iter().fold(menu(project, of), |menu, entry| match entry {
        MenuEntry::Item(item) => menu.item(*item),
        MenuEntry::Separator => menu.separator(),
        MenuEntry::Label(words) => menu.group_label(words),
        MenuEntry::Custom(el) => menu.custom(el),
    });
    let mut k = Kit::clone(&k);
    // What a role is for is a sentence to read, and the kit writes the line below a name smaller.
    if matches!(of, MenuOf::Role) {
        k.ty.small = TEXT_SM;
    }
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

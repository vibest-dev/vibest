//! A project's panel: its tabs, and the pages Overview, Agents, Issues and Notes. The window draws [`tabs`] in a bar and
//! [`page`] under it, and [`join`] brings what the pages open of an agent.

#![forbid(unsafe_code)]

mod agents;
mod issue_card;
mod issues;
mod notes;
mod overview;
mod panel;
mod places;

use rune::{El, ScrollSpec};
use rune_kit::Kit;
use vibest_client::store::{AskKey, Page, STORE};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::model::Session;
use vibest_state::panel_state::{PanelItem, PanelState};
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::stories::Story;

pub use panel::{page, tabs};
pub use places::view as places;

pub const STORIES: &[Story] = &[
    places::SPLIT_CONTENT,
    ("agents", |app| {
        app[&STORE].open(Page::Project("h/cards".into()));
        app[&STORE].open_item(PanelItem::Tab(PanelTab::Agents), false);
    }),
];

const PANEL_INSET: f32 = 6.0;
const SECTION_GAP: f32 = 8.0;
const CARD_STACK_GAP: f32 = 4.0;
const CARD_PART_GAP: f32 = 4.0;
const HEADING_HEIGHT: f32 = 28.0;
const TAG_HEIGHT: f32 = 20.0;
const TAG_INSET_X: f32 = 6.0;

/// What the panel opens of an agent, which other features draw.
#[derive(Clone, Copy)]
pub struct Agents {
    /// Looks into an agent that another session started, over the conversation.
    pub look: fn(&mut App, &Session),
    /// Opens the menu of an agent where the pointer is in the window.
    pub menu: fn(&mut App, &Session, f32, f32),
    /// Goes to what an agent asks in Attention.
    pub show_ask: fn(&mut App, AskKey),
}

static AGENTS: Slot<Option<Agents>> = Slot::new();

pub fn join(app: &mut App, agents: Agents) {
    app[&AGENTS] = Some(agents);
}

pub fn register(app: &mut Builder) {
    app.slot(&AGENTS)
        .slot(&agents::EARLIER)
        .slot(&overview::CHECKOUT)
        .slot(&notes::NOTES)
        .slot(&issues::ISSUES)
        .slot(&issues::FOLLOWED)
        .slot(&panel::TABS)
        .slot(&panel::SHOWN)
        .on_poll(overview::poll)
        .on_poll(notes::poll)
        .on_poll(issues::poll)
        .on_poll(panel::poll)
        .layer(Layer::Menu, issues::menus)
        .layer(Layer::Menu, panel::menus);
}

/// Changes the panel of the project on screen.
fn change_panel(app: &mut App, change: impl FnOnce(&mut PanelState)) {
    let project = app[&STORE].group().map(|group| group.key.clone());
    if let Some(project) = project {
        app[&STORE].update_panel(&project, change);
    }
}

/// Opens a session from a page: a subagent in a look over the window, which leaves the conversation on screen.
fn open_session(app: &mut App, session: &Session) {
    match app[&AGENTS].filter(|_| session.parent.is_some()) {
        Some(agents) => (agents.look)(app, session),
        None => app[&STORE].open_session(session.environment_id(), session.id()),
    }
}

fn open_menu(app: &mut App, session: &Session, x: f32, y: f32) {
    if let Some(agents) = app[&AGENTS] {
        (agents.menu)(app, session, x, y);
    }
}

fn show_ask(app: &mut App, ask: AskKey) {
    if let Some(agents) = app[&AGENTS] {
        (agents.show_ask)(app, ask);
    }
}

/// Lets a page scroll in the room that is left, with a bar beside it.
fn scrolls(app: &App, key: &str, page: El, k: &Kit) -> El {
    let page = page
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false });
    let owner = app[&STORE].group().map_or("", |group| group.key.as_str());
    k.scroll_bar(vibest_ui::reading::remember(page, owner, key))
}

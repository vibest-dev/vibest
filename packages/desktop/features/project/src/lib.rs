//! A project's panel: its tabs, and the pages Overview, Agents, Issues and Notes. The window draws [`tabs`] in a bar and
//! [`page`] under it.

#![forbid(unsafe_code)]

mod agents;
mod issue_card;
mod issues;
mod notes;
mod overview;
mod panel;

use rune::{El, ScrollSpec};
use rune_kit::Kit;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Layer};
use vibest_state::model::Session;
use vibest_state::panel_state::PanelState;

pub use panel::{page, tabs};

const PANEL_INSET: f32 = 6.0;
const SECTION_GAP: f32 = 8.0;
const CARD_STACK_GAP: f32 = 4.0;
const CARD_PART_GAP: f32 = 4.0;
const HEADING_HEIGHT: f32 = 28.0;
const TAG_HEIGHT: f32 = 20.0;
const TAG_INSET_X: f32 = 6.0;

pub fn register(app: &mut Builder) {
    app.slot(&overview::CHECKOUT)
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

fn open_session(app: &mut App, session: &Session) {
    app[&STORE].open_session(session.environment_id(), session.id());
}

/// Lets a page scroll in the room that is left, with a bar beside it.
fn scrolls(page: El, k: &Kit) -> El {
    let page = page.w_full().grow(1.0).shrink().min_h(0.0);
    k.scroll_bar(page.scroll(ScrollSpec { stick_bottom: false }))
}

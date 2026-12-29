//! The conversation of a session, in the pane that its terminal has: what was said and done, and at the lower edge the dock
//! with what the agent asks and the field to write in, which the start page has too.

#![forbid(unsafe_code)]

mod asking;
mod attach;
mod cards;
mod commands;
mod conversation;
mod field;
mod file;
mod line;
mod model;
mod named;
mod progress;
mod request;
mod rows;
mod step;
mod stories;
mod turns;
mod waiting;

use rune::Tx;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder};
use vibest_state::identity::RowId;

pub use asking::{follow as follow_asked, view as asked_card};
pub use attach::drops;
pub use conversation::view;
pub use field::{choose, keep_unsent, task};
pub use stories::STORIES;

pub fn register(app: &mut Builder) {
    field::register(app);
    model::register(app);
    request::register(app);
    conversation::register(app);
}

/// Scrolls a session that is in chat view to its last reply once its conversation is laid out.
/// Sessions in terminal view stay as they are.
pub fn show_last_reply(app: &mut App, pane: &RowId, _: &mut Tx) {
    if !app[&STORE].is_chat(pane) {
        return;
    }
    conversation::page_of(app, pane).to_last_reply = true;
    app[&conversation::CHATS].seen = None;
}

/// Runs a pending [`show_last_reply`] once the conversation's rows are laid out.
pub(crate) fn show_pending_reply(app: &mut App, pane: &RowId, tx: &mut Tx) -> bool {
    if app[&STORE].chat(pane).is_none() {
        return false;
    }
    let Some(page) = app[&conversation::CHATS].pages.get_mut(pane) else {
        return false;
    };
    if !page.to_last_reply {
        return false;
    }
    page.to_last_reply = false;
    let target = page
        .rows
        .iter()
        .rev()
        .find(|row| matches!(row.line, rows::Line::Item(turns::Item::Text { .. })))
        .map(|row| row.key.clone());
    let list = conversation::list_key(pane);
    match target {
        Some(key) => tx.scroll_into_view_in(list, key),
        None => tx.scroll_to_bottom(list.as_str()),
    }
    true
}

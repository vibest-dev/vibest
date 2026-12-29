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

/// Scrolls an open chat conversation to its last reply, or to the bottom if not laid out yet.
pub fn show_last_reply(app: &mut App, pane: &RowId, tx: &mut Tx) {
    if !app[&STORE].is_chat(pane) {
        return;
    }
    let target = app[&conversation::CHATS].pages.get(pane).and_then(|page| {
        page.rows
            .iter()
            .rev()
            .find(|row| matches!(row.line, rows::Line::Item(turns::Item::Text { .. })))
            .map(|row| row.key.clone())
    });
    let list = conversation::list_key(pane);
    match target {
        Some(key) => tx.scroll_into_view_in(list, key),
        None => tx.scroll_to_bottom(list.as_str()),
    }
}

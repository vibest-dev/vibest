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
mod own_blocks;
mod progress;
mod request;
mod rows;
mod step;
mod stories;
mod turns;
mod waiting;

use rune::Tx;
use vibest_api::types::VibestUiMessageRole as Role;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder};
use vibest_state::chat::Chat;
use vibest_state::identity::RowId;
use vibest_state::model::millis;

pub use asking::{follow as follow_asked, view as asked_card};
pub use attach::drops;
pub use conversation::view;
pub use field::{choose, follow_unsent, keep_unsent, ready, task};
pub use stories::STORIES;

pub fn register(app: &mut Builder) {
    field::register(app);
    model::register(app);
    request::register(app);
    conversation::register(app);
}

fn execution_id(store: &Store, pane: &RowId) -> Option<i64> {
    let last = store.session_at(pane)?.session.execution.as_ref()?;
    Some(millis(&last.execution_id) as i64)
}

fn has_execution(chat: &Chat, execution: i64) -> bool {
    chat.messages
        .iter()
        .rev()
        .any(|message| message.metadata.execution_id == Some(execution) && message.role != Role::User)
}

/// Scrolls a session that is in chat view to its last reply once its latest turn is read and laid
/// out. Sessions in terminal view stay as they are.
pub fn show_last_reply(app: &mut App, pane: &RowId, _: &mut Tx) {
    let store = &app[&STORE];
    if !store.is_chat(pane) {
        return;
    }
    let is_shown = store.shown_chats().any(|shown| shown == pane);
    let reads = store.chat_reads(pane);
    let is_reading = store.is_chat_reading(pane);
    let expected = execution_id(store, pane);
    let already_has = is_shown
        && !is_reading
        && store
            .chat(pane)
            .is_some_and(|chat| expected.is_none_or(|id| has_execution(chat, id)));
    if is_shown && !already_has && !is_reading {
        app[&STORE].refresh_chat(pane);
    }
    let after_reads = if already_has { 0 } else { reads };
    conversation::page_of(app, pane).to_last_reply = Some(after_reads);
    app[&conversation::CHATS].seen = None;
}

/// Runs a pending [`show_last_reply`] once the chat refresh has finished and its rows are laid out.
pub(crate) fn show_pending_reply(app: &mut App, pane: &RowId, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    if store.chat(pane).is_none() || store.is_chat_reading(pane) {
        return false;
    }
    let reads = store.chat_reads(pane);
    let Some(page) = app[&conversation::CHATS].pages.get_mut(pane) else {
        return false;
    };
    let Some(after_reads) = page.to_last_reply else {
        return false;
    };
    if reads <= after_reads {
        return false;
    }
    page.to_last_reply = None;
    tx.scroll_to_bottom(conversation::list_key(pane));
    true
}

//! The conversation of a session, in the pane that its terminal has: what was said and done, and at the lower edge the dock
//! with what the agent asks and the field to write in, which the start page has too.

#![forbid(unsafe_code)]

mod asking;
mod attach;
mod bot;
mod bubble;
mod cards;
mod commands;
mod conversation;
mod empty;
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
mod to_end;
mod turns;
mod waiting;

use vibest_kernel::{App, Builder};

pub use asking::{follow as follow_asked, view as asked_card};
pub use attach::drops;
pub use bot::join;
pub use conversation::view;
pub use field::{choose, keep_unsent, task};
pub use stories::STORIES;

/// Hears that the window got or lost the keyboard.
pub fn on_window_focus(app: &mut App, on: bool) {
    app[&conversation::CHATS].in_front = on;
    if !on {
        keep_unsent(app);
    }
}

pub fn register(app: &mut Builder) {
    field::register(app);
    model::register(app);
    request::register(app);
    conversation::register(app);
    app.slot(&bot::FORM);
}

//! The conversation of a session, in the pane that its terminal has: what was said and done, and at the lower edge the dock
//! with what the agent asks and the field to write in.

#![forbid(unsafe_code)]

mod attach;
mod commands;
mod conversation;
mod field;
mod file;
mod line;
mod model;
mod request;
mod rows;
mod step;
mod stories;
mod turns;
mod waiting;

use vibest_kernel::Builder;

pub use conversation::view;
pub use field::{choose, dock};
pub use request::card;
pub use stories::STORIES;

pub fn register(app: &mut Builder) {
    field::register(app);
    model::register(app);
    request::register(app);
    conversation::register(app);
}

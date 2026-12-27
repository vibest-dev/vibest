//! The conversation of a session, in the pane that its terminal has: what was said and done, and at the lower edge the dock
//! with what the agent asks and the field to write in, which the start page has too.

#![forbid(unsafe_code)]

mod asking;
mod attach;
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

use vibest_kernel::Builder;

pub use asking::{follow as follow_asked, leave as leave_asked, lost as lost_words, view as asked_card};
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

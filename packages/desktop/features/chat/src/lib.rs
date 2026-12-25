//! The conversation of a session, in the pane that its terminal has: what was said and done, and at the lower edge the dock
//! with what the agent asks and the field to write in.

#![forbid(unsafe_code)]

mod field;
mod request;

use rune::{Cx, El, col};
use vibest_kernel::{App, Builder};

pub use field::{choose, dock};
pub use request::card;

pub fn register(app: &mut Builder) {
    field::register(app);
}

/// The conversation of the session in the pane with this key, in a place of this size.
pub fn view(app: &App, cx: &mut Cx<App>, pane: &str, size: (f32, f32)) -> El {
    col().size(size.0, size.1).justify_end().child(dock(app, cx, pane))
}

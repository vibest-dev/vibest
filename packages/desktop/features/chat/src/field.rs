//! The dock at the lower edge of a conversation.

use rune::{Cx, El, col};
use vibest_kernel::{App, Builder};

pub fn register(_: &mut Builder) {}

/// The messages that wait, the line of work, what the agent asks and the field to write in.
pub fn dock(app: &App, cx: &mut Cx<App>, pane: &str) -> El {
    col().w_full().children(crate::card(app, cx, pane))
}

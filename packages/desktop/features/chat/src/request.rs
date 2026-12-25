//! What the agent asks the person, as a card.

use rune::{Cx, El};
use vibest_kernel::App;

/// The oldest open request of the session in the pane with this key. The dock draws it above the field.
pub fn card(_: &App, _: &mut Cx<App>, _: &str) -> Option<El> {
    None
}

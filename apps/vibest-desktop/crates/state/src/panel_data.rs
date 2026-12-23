//! panel-data.ts: what the panel's Overview and Agents say about a project.

use crate::focus::{FocusItem, FocusKind};
use crate::model::Session;

/// What a card of the Overview opens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FocusTarget<'i> {
    /// The session's terminal.
    Session(&'i Session),
    Issues,
}

pub fn focus_card_target(item: &FocusItem) -> Option<FocusTarget<'_>> {
    match &item.session {
        Some(session) if session.address.is_some() => Some(FocusTarget::Session(session)),
        _ => (item.kind == FocusKind::Issue).then_some(FocusTarget::Issues),
    }
}

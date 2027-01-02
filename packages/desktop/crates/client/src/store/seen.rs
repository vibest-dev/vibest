//! From apps/vibest-desktop/crates/app/src/store/seen.rs; changed: a pane is known by a number, and the window says whether it has the focus.
//!
//! What the person has in front of them: a session that finishes there is looked at, and makes no message.

use vibest_state::identity::RowId;

use super::Store;

/// A pane that shows a session, by a number that its feature gives it.
pub type PaneId = u64;

impl Store {
    /// The pane shows its session as it is now, by the key a tab has for it, or does not.
    pub fn set_picture(&mut self, pane: PaneId, key: Option<RowId>) {
        match key {
            Some(key) => self.pictures.insert(pane, key),
            None => self.pictures.remove(&pane),
        };
    }

    pub fn forget_pane(&mut self, pane: PaneId) {
        self.set_picture(pane, None);
    }

    /// The panes in front of the person, each with the key of its session: on screen with a current picture, in a
    /// window that is visible and has the focus.
    pub fn looked_at(&self, has_focus: bool) -> Vec<(PaneId, &RowId)> {
        if !self.visible || !has_focus {
            return vec![];
        }
        self.pictures.iter().map(|(pane, key)| (*pane, key)).collect()
    }
}

//! What the person has in front of them: a session that finishes there is looked at, and makes no message.

use gpui_kit::{Context, EntityId, Window};

use super::Store;

impl Store {
    /// The pane shows its session as it is now, by the key a tab has for it, or does not.
    pub fn set_picture(&mut self, pane: EntityId, key: Option<String>) {
        match key {
            Some(key) => self.pictures.insert(pane, key),
            None => self.pictures.remove(&pane),
        };
    }

    /// This pane is over all others until it goes.
    pub fn cover_panes(&mut self, pane: EntityId) {
        self.covers.push(pane);
    }

    pub fn forget_pane(&mut self, pane: EntityId, cx: &mut Context<Self>) {
        self.set_picture(pane, None);
        if self.covers.contains(&pane) {
            self.covers.retain(|cover| *cover != pane);
            cx.notify();
        }
    }

    /// The panes in front of the person, each with the key of its session: on screen with a current picture, in a
    /// window that is visible and has the focus. Under a look into a session no other pane is.
    pub fn looked_at(&self, window: &Window) -> Vec<(EntityId, &str)> {
        if !self.visible || !window.is_window_active() {
            return vec![];
        }
        let front = |pane: EntityId| self.covers.last().is_none_or(|cover| *cover == pane);
        let pictures = self.pictures.iter().map(|(pane, key)| (*pane, key.as_str()));
        pictures.filter(|(pane, _)| front(*pane)).collect()
    }
}

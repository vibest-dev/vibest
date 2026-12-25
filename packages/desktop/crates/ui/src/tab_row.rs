//! From features/panes/src/tabs.rs at 052e32768; changed: for every row of tabs.
//!
//! A row of tabs that may not all fit: it scrolls, keeps the chosen tab in view, and lists those out of sight in menus
//! beside it.

use rune::{El, ScrollPos, Tx};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit};
use vibest_kernel::{App, Slot};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::project_tabs::out_of_sight;

/// The widest a tab gets, enough for a title of a few words.
const WIDEST: f32 = 240.0;

/// How wide each of these tabs is: they share the room of the row, and scroll when they would get narrower than `least`.
pub fn tab_width(room: f32, tabs: usize, least: f32) -> f32 {
    let share = (room + PANEL_TAB_GAP) / tabs.max(1) as f32 - PANEL_TAB_GAP;
    share.floor().min(WIDEST).max(least)
}

/// What of a row is out of sight. Each row has a slot for it.
#[derive(Default)]
pub struct Unseen {
    /// How many tabs are out of sight before and after what shows of the row.
    tabs: (usize, usize),
    /// How wide the row was last laid out.
    width: f32,
}

impl Unseen {
    pub fn before<'a, T>(&self, tabs: &'a [T]) -> &'a [T] {
        &tabs[..self.tabs.0.min(tabs.len())]
    }

    pub fn after<'a, T>(&self, tabs: &'a [T]) -> &'a [T] {
        &tabs[tabs.len().saturating_sub(self.tabs.1)..]
    }

    /// The buttons before and after the row, `name`-before and `name`-after; None where every tab shows.
    pub fn buttons(&self, name: &str, k: &Kit) -> [Option<El>; 2] {
        let (before, after) = self.tabs;
        let left = Button::new(format!("‹ {before}"));
        let right = Button::new(format!("{after} ›"));
        [
            lists(left, &format!("{name}-before"), "before these", before, k),
            lists(right, &format!("{name}-after"), "after these", after, k),
        ]
    }
}

/// A button that lists tabs which do not show in the row; None when there are none.
pub fn lists(button: Button, name: &str, which: &str, count: usize, k: &Kit) -> Option<El> {
    let named = format!("{count} {} {which}", if count == 1 { "tab" } else { "tabs" });
    let button = button.variant(ButtonVariant::GhostMuted);
    let button = button.control_size(ControlSize::Small).help(format!("Tabs {which}"));
    (count > 0).then(|| button.build(k).key(name).label(named))
}

/// Makes the row with this key scroll. Tab after tab stands `step` further.
pub fn scrolls(
    row: El,
    key: &'static str,
    unseen: &'static Slot<Unseen>,
    tabs: usize,
    step: f32,
    chosen: Option<String>,
) -> El {
    row.key(key)
        .scroll_x()
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, tx: &mut Tx| {
            let now = out_of_sight(tabs, step, at.viewport[0], at.offset[0]);
            match app[unseen].tabs == now {
                true => tx.live_only(),
                false => app[unseen].tabs = now,
            }
        })
        // The chosen tab stays in view when the row gets narrower.
        .on_layout_tx(move |app: &mut App, [_, _, width, _], tx: &mut Tx| {
            if app[unseen].width == width {
                return tx.live_only();
            }
            app[unseen].width = width;
            if let Some(tab) = &chosen {
                tx.scroll_into_view_in(key, tab.as_str());
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tabs_grow_with_the_room_and_scroll_when_there_is_too_little() {
        assert_eq!(
            [tab_width(1000.0, 2, 152.0), tab_width(424.0, 2, 140.0)],
            [240.0, 210.0]
        );
        assert_eq!(tab_width(424.0, 4, 140.0), 140.0);
    }
}

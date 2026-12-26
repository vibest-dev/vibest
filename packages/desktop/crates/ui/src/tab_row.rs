//! From features/panes/src/tabs.rs at 052e32768; changed: for every row of tabs.
//!
//! A row of tabs that may not all fit: it scrolls, keeps the chosen tab in view, and lists those out of sight in menus
//! beside it.

use rune::{El, ScrollPos, ScrollSource, Tx};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit};
use vibest_kernel::{App, Slot};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::project_tabs::out_of_sight;

use crate::style::TAB_HEIGHT;

/// How wide each of these tabs is, and their row. As many show as fit at about their `usual` width, and share the room up
/// to that width. What they leave stays free, so that the others are out of sight whole.
pub fn short_tabs(room: f32, tabs: usize, usual: f32) -> (f32, f32) {
    let fit = ((room + PANEL_TAB_GAP) / (usual + PANEL_TAB_GAP)).round();
    let showing = fit.max(1.0).min(tabs as f32);
    let share = (room + PANEL_TAB_GAP) / showing - PANEL_TAB_GAP;
    let width = share.floor().clamp(TAB_HEIGHT, usual);
    let row = showing * (width + PANEL_TAB_GAP) - PANEL_TAB_GAP;
    (width, row.max(0.0))
}

/// What of a row is out of sight. Each row has a slot for it.
#[derive(Default)]
pub struct Unseen {
    /// How many tabs are out of sight before and after what shows of the row.
    tabs: (usize, usize),
    /// How wide the row was last laid out.
    width: f32,
    /// How far the row is scrolled.
    offset: f32,
    /// The chosen tab when the person has scrolled it out of sight, of how many tabs it was one, and the place of the
    /// first one that shows instead.
    passed: Option<(String, usize, usize)>,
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

/// How many of `parts` have to go, the first ones first, until a row that is `wide` with all of them fits in `room`.
pub fn too_many(room: f32, mut wide: f32, parts: impl IntoIterator<Item = f32>) -> usize {
    let goes = |part: &f32| {
        let is_cut = wide > room;
        wide -= part;
        is_cut
    };
    parts.into_iter().take_while(goes).count()
}

/// A button that lists tabs which do not show in the row; None when there are none.
pub fn lists(button: Button, name: &str, which: &str, count: usize, k: &Kit) -> Option<El> {
    let named = format!("{count} {} {which}", if count == 1 { "tab" } else { "tabs" });
    let button = button.variant(ButtonVariant::GhostMuted);
    let button = button.control_size(ControlSize::Small).help(format!("Tabs {which}"));
    (count > 0).then(|| button.build(k).key(name).label(named))
}

/// Makes the row with this key scroll. Tab after tab stands `step` further. `chosen` is the key and the place of the tab
/// that stays in view.
pub fn scrolls(
    row: El,
    key: &'static str,
    unseen: &'static Slot<Unseen>,
    tabs: usize,
    step: f32,
    chosen: Option<(String, usize)>,
) -> El {
    let stays = chosen.clone();
    row.key(key)
        .scroll_x()
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, tx: &mut Tx| {
            let now = out_of_sight(tabs, step, at.viewport[0], at.offset[0]);
            let row = &mut app[unseen];
            row.offset = at.offset[0];
            // The row is about to be laid out with another width.
            if row.width != at.viewport[0] {
                return tx.live_only();
            }
            let passed = stays.as_ref().filter(|(_, tab)| *tab < now.0 || *tab + now.1 >= tabs);
            match at.source {
                ScrollSource::Direct | ScrollSource::Momentum => {
                    row.passed = passed.map(|(tab, _)| (tab.clone(), tabs, now.0))
                }
                ScrollSource::Programmatic if passed.is_none() => row.passed = None,
                _ => {}
            }
            match row.tabs == now {
                true => tx.live_only(),
                false => row.tabs = now,
            }
        })
        // The chosen tab stays in view when the row gets narrower. After the person has scrolled it out of sight the tabs
        // that show stay instead: the lists beside the row come and go then, and the room for it with them.
        .on_layout_tx(move |app: &mut App, [_, _, width, _], tx: &mut Tx| {
            let row = &mut app[unseen];
            if row.width == width {
                return tx.live_only();
            }
            row.width = width;
            match (&row.passed, &chosen) {
                (Some((passed, of, first)), Some((tab, _))) if passed == tab && *of == tabs => {
                    row.offset = *first as f32 * step;
                    tx.scroll_to_x(key, row.offset);
                }
                (_, Some((tab, _))) => tx.scroll_into_view_in(key, tab.as_str()),
                _ => {}
            }
            row.tabs = out_of_sight(tabs, step, width, row.offset);
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_does_not_fit_goes() {
        let counts = [15.0, 12.0, 50.0, 27.0];
        assert_eq!(too_many(500.0, 478.0, counts), 0);
        assert_eq!(too_many(448.0, 478.0, counts), 3);
        // Without any of them the row scrolls.
        assert_eq!(too_many(346.0, 478.0, counts), 4);
    }

    #[test]
    fn as_many_tabs_as_fit_are_whole_and_leave_free_what_they_do_not_need() {
        assert_eq!(short_tabs(424.0, 2, 140.0), (140.0, 284.0));
        assert_eq!(short_tabs(424.0, 0, 140.0).1, 0.0);
        // Three of four and two of three that share the room, and two of four and one of two that leave some.
        assert_eq!(short_tabs(424.0, 4, 140.0), (138.0, 422.0));
        assert_eq!(short_tabs(270.0, 3, 140.0), (133.0, 270.0));
        assert_eq!(short_tabs(340.0, 4, 140.0), (140.0, 284.0));
        assert_eq!(short_tabs(190.0, 2, 140.0), (140.0, 140.0));
    }
}

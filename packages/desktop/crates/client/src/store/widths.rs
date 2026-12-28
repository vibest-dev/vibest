//! From the present client, apps/vibest-desktop/crates/app/src/ui/widths.rs at 1761c6f50; changed: the least widths stand
//! here, there is a test, and the panel is as wide without the sidebar as with it.
//!
//! How the window's width is shared out among its panes.

use super::{PanelMode, SIDEBAR_MAX, SIDEBAR_MIN, Store};
use vibest_state::identity::RowId;
use vibest_state::split_layout::Side;
use vibest_state::splits::{Item, Split};
use vibest_ui::style::{PANE_FRAME, PANE_GAP};

const MAIN_MIN: f32 = 320.;
const PANEL_MIN: f32 = 364.;
/// What the panel keeps when projects are put beside each other.
const PANEL_KEEPS: f32 = 400.;

pub struct Widths {
    /// As wide as it is when it is open, also while it is hidden.
    pub sidebar: f32,
    /// The conversation beside the panel, or the one pane there is.
    pub main: f32,
    /// 0 without a panel beside the conversation.
    pub panel: f32,
    /// What the conversation and the panel have beside the sidebar when it is open.
    beside: f32,
}

impl Widths {
    /// The share that makes the conversation this wide.
    pub fn share(&self, main: f32) -> f32 {
        (1. - (self.main + self.panel - main) / self.beside).max(0.)
    }
}

/// What an open sidebar takes from the page. It stands as far from the window as from the page, which is less than a pane
/// stands from the window.
pub fn sidebar_room(sidebar: f32) -> f32 {
    2. * PANE_GAP + sidebar - PANE_FRAME
}

/// Of the sidebar comes the width that the person chose for it, and whether it is open; `share` is the conversation's part
/// of the room that it and the panel have beside the open sidebar and how wide it is at least while the panel keeps its
/// own, None for a page of one pane. The conversation alone takes the sidebar's room when that is hidden, so that the
/// panel stays as it is.
///
/// The sidebar gives way first, down to its least width. Below that the conversation and the panel get narrower than
/// their own least widths, in the ratio of these.
pub fn share_out(window: f32, (chosen, is_open): (f32, bool), share: Option<(f32, f32)>) -> Widths {
    let (least, gap) = match share {
        Some(_) => (MAIN_MIN + PANEL_MIN, PANE_GAP),
        None => (MAIN_MIN, 0.),
    };
    let inside = window - 2. * PANE_FRAME - gap;
    let most = (inside - sidebar_room(0.) - least).min(SIDEBAR_MAX);
    let sidebar = chosen.min(most).max(SIDEBAR_MIN);
    let beside = (inside - sidebar_room(sidebar)).max(0.);
    let room = if is_open { beside } else { inside };
    let panel = share.map_or(0., |(share, main)| {
        let shrunk = (beside / least).min(1.);
        let wanted = ((1. - share) * beside).min((beside - main).max(PANEL_KEEPS));
        wanted.max(PANEL_MIN * shrunk).min(room - MAIN_MIN * shrunk)
    });
    Widths {
        sidebar,
        main: room - panel,
        panel,
        beside,
    }
}

pub(super) fn minimum(side: Side) -> f32 {
    if side == Side::Right { 200. } else { 100. }
}

impl Store {
    /// A fresh shell or agent takes half the focused leaf in the current room.
    pub fn can_split(&self, side: Side, room: (f32, f32)) -> bool {
        if self.shown_key().is_none() || self.panel_mode.is_full() {
            return false;
        }
        let Some(tree) = self.shown_layout() else { return false };
        tree.panes().into_iter().any(|(row, area)| {
            let (_, _, width, height) = vibest_ui::split::place(area.half(side), room);
            row == tree.focused() && width >= minimum(side) && height >= 80.
        })
    }

    /// Menu choices allow a narrow pane below, but need readable room to the right.
    pub fn offers_side(&self, source: &Item, target: &RowId, side: Side, window: (f32, f32)) -> bool {
        if self.shown_key().is_none() || self.focused_row() != Some(target) || self.panel_mode.is_full() {
            return false;
        }
        if matches!(source,Item::Row(row) if row==target) {
            // The row already has the keyboard: the command opens a new shell next to it.
            let panel = (self.panel_mode != PanelMode::Hidden).then(|| self.main_share());
            let width = share_out(window.0, (self.sidebar_width(), self.sidebar_open()), panel).main;
            return self.can_split(side, (width, window.1 - PANE_FRAME * 2.));
        }
        self.landing(source, target, Some(side), window, minimum(side))
            .is_some()
    }

    /// The part of the window that the middle takes when it shows this, or with None a row alone.
    pub(super) fn middle(&self, split: Option<&Split>, window: (f32, f32)) -> [f32; 4] {
        let share = split.map_or((self.main_share, 0.), |split| (split.share, self.least(split)));
        let panel = (self.panel_mode != PanelMode::Hidden).then_some(share);
        let room = share_out(window.0, (self.sidebar_width(), self.sidebar_open()), panel);
        let sidebar = if self.sidebar_open() {
            sidebar_room(room.sidebar)
        } else {
            0.
        };
        [sidebar + PANE_FRAME, PANE_FRAME, room.main, window.1 - PANE_FRAME * 2.]
    }

    /// The proposed tree can change the room shared with the right panel. Measure it, not the old tree. Two panes that
    /// change places add none, so they may be as small as they are.
    pub fn landing(
        &self,
        source: &Item,
        target: &RowId,
        side: Option<Side>,
        window: (f32, f32),
        least: f32,
    ) -> Option<(Split, [f32; 4])> {
        let next = self.proposed(source, target, side)?;
        let [from_left, from_top, width, height] = self.middle(Some(&next), window);
        let incoming = self.item_split(source);
        let swaps = side.is_none()
            && matches!(source, Item::Row(row) if self.split_of(row).is_some_and(|split| split.holds(target)));
        let mut bounds: Option<[f32; 4]> = None;
        for (row, area) in next.layout.panes() {
            let moves = match source {
                Item::Row(id) => id == row,
                Item::Split { .. } => incoming.is_some_and(|split| split.holds(row)),
            };
            if !moves {
                continue;
            }
            let (x, y, w, h) = vibest_ui::split::place(area, (width, height));
            if !swaps && (w < least || h < 80.) {
                return None;
            }
            bounds = Some(match bounds {
                None => [x, y, x + w, y + h],
                Some([left, top, right, bottom]) => [left.min(x), top.min(y), right.max(x + w), bottom.max(y + h)],
            });
        }
        let [left, top, right, bottom] = bounds?;
        let area = [left + from_left, top + from_top, right - left, bottom - top];
        Some((next, area))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_that_gets_narrow_takes_from_the_sidebar_first() {
        let share = Some((0.5, 0.));
        let wide = share_out(1200., (300., true), share);
        assert_eq!((wide.sidebar, wide.main, wide.panel), (300., 441., 441.));
        let narrow = share_out(960., (300., true), share);
        assert_eq!((narrow.sidebar, narrow.main, narrow.panel), (258., 320., 364.));
        let alone = share_out(1200., (300., false), None);
        assert_eq!((alone.main, alone.panel), (1188., 0.));
    }

    #[test]
    fn the_panel_is_as_wide_without_the_sidebar_as_with_it() {
        let hidden = share_out(1200., (300., false), Some((0.5, 0.)));
        assert_eq!((hidden.main, hidden.panel), (743., 441.));
        // Dragged while the sidebar is hidden, it stays there when the sidebar comes back.
        let share = Some((hidden.share(hidden.main + 40.), 0.));
        let dragged = share_out(1200., (300., false), share);
        assert_eq!((dragged.main.round(), dragged.panel.round()), (783., 401.));
        assert_eq!(share_out(1200., (300., true), share).panel.round(), 401.);
    }

    #[test]
    fn projects_beside_each_other_take_room_from_the_panel_until_that_has_only_its_own() {
        let two = Some((0.5, 800.));
        let wide = share_out(1600., (300., true), two);
        assert_eq!((wide.main, wide.panel), (800., 482.));
        let narrow = share_out(1400., (300., true), two);
        assert_eq!((narrow.main, narrow.panel), (682., 400.));
        let hidden = share_out(1400., (300., false), two);
        assert_eq!(
            (hidden.main, hidden.panel),
            (984., 400.),
            "the panel is as wide without the sidebar"
        );
    }
}

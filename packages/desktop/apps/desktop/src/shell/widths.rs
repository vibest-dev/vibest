//! From the present client, apps/vibest-desktop/crates/app/src/ui/widths.rs at 1761c6f50; changed: the least widths stand
//! here, there is a test, and the panel is as wide without the sidebar as with it.
//!
//! How the window's width is shared out among its panes.

use vibest_client::store::{SIDEBAR_MAX, SIDEBAR_MIN};
use vibest_ui::style::PANE_FRAME;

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

/// Of the sidebar comes the width that the person chose for it, and whether it is open; `share` is the conversation's part
/// of the room that it and the panel have beside the open sidebar and how wide it is at least while the panel keeps its
/// own, None for a page of one pane. The conversation alone takes the sidebar's room when that is hidden, so that the
/// panel stays as it is.
///
/// The sidebar gives way first, down to its least width. Below that the conversation and the panel get narrower than
/// their own least widths, in the ratio of these.
pub fn share_out(window: f32, (chosen, is_open): (f32, bool), share: Option<(f32, f32)>) -> Widths {
    let (least, gap) = match share {
        Some(_) => (MAIN_MIN + PANEL_MIN, PANE_FRAME),
        None => (MAIN_MIN, 0.),
    };
    let inside = window - 2. * PANE_FRAME - gap;
    let most = (inside - PANE_FRAME - least).min(SIDEBAR_MAX);
    let sidebar = chosen.min(most).max(SIDEBAR_MIN);
    let beside = (inside - sidebar - PANE_FRAME).max(0.);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_that_gets_narrow_takes_from_the_sidebar_first() {
        let share = Some((0.5, 0.));
        let wide = share_out(1200., (300., true), share);
        assert_eq!((wide.sidebar, wide.main, wide.panel), (300., 442., 442.));
        let narrow = share_out(960., (300., true), share);
        assert_eq!((narrow.sidebar, narrow.main, narrow.panel), (260., 320., 364.));
        let alone = share_out(1200., (300., false), None);
        assert_eq!((alone.main, alone.panel), (1192., 0.));
    }

    #[test]
    fn the_panel_is_as_wide_without_the_sidebar_as_with_it() {
        let hidden = share_out(1200., (300., false), Some((0.5, 0.)));
        assert_eq!((hidden.main, hidden.panel), (746., 442.));
        // Dragged while the sidebar is hidden, it stays there when the sidebar comes back.
        let share = Some((hidden.share(hidden.main + 40.), 0.));
        let dragged = share_out(1200., (300., false), share);
        assert_eq!((dragged.main.round(), dragged.panel.round()), (786., 402.));
        assert_eq!(share_out(1200., (300., true), share).panel.round(), 402.);
    }

    #[test]
    fn projects_beside_each_other_take_room_from_the_panel_until_that_has_only_its_own() {
        let two = Some((0.5, 800.));
        let wide = share_out(1600., (300., true), two);
        assert_eq!((wide.main, wide.panel), (800., 484.));
        let narrow = share_out(1400., (300., true), two);
        assert_eq!((narrow.main, narrow.panel), (684., 400.));
        let hidden = share_out(1400., (300., false), two);
        assert_eq!(
            (hidden.main, hidden.panel),
            (988., 400.),
            "the panel is as wide without the sidebar"
        );
    }
}

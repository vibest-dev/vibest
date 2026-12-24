//! From the present client, apps/vibest-desktop/crates/app/src/ui/widths.rs at 1761c6f50; changed: the least widths stand
//! here, and there is a test.
//!
//! How the window's width is shared out among its panes.

use vibest_client::store::{SIDEBAR_MAX, SIDEBAR_MIN};
use vibest_ui::style::{EDGE, GAP};

const MAIN_MIN: f32 = 320.;
const PANEL_MIN: f32 = 364.;

pub struct Widths {
    /// 0 while the sidebar is hidden.
    pub sidebar: f32,
    /// The conversation beside the panel, or the one pane there is.
    pub main: f32,
    /// 0 without a panel beside the conversation.
    pub panel: f32,
}

/// `sidebar` is the width the person chose for it, None while it is hidden; `share` is the conversation's part of the
/// room it has beside the panel, None for a page of one pane.
///
/// The sidebar gives way first, down to its least width. Below that the conversation and the panel get narrower than
/// their own least widths, in the ratio of these.
pub fn share_out(window: f32, sidebar: Option<f32>, share: Option<f32>) -> Widths {
    let (least, gap) = match share {
        Some(_) => (MAIN_MIN + PANEL_MIN, GAP),
        None => (MAIN_MIN, 0.),
    };
    let inside = window - 2. * EDGE;
    let sidebar = sidebar.map(|chosen| {
        let most = (inside - GAP - gap - least).min(SIDEBAR_MAX);
        chosen.min(most).max(SIDEBAR_MIN)
    });
    let room = (inside - sidebar.map_or(0., |sidebar| sidebar + GAP) - gap).max(0.);
    let main = share.map_or(room, |share| {
        let shrunk = (room / least).min(1.);
        (share * room).min(room - PANEL_MIN * shrunk).max(MAIN_MIN * shrunk)
    });
    Widths {
        sidebar: sidebar.unwrap_or(0.),
        main,
        panel: room - main,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_that_gets_narrow_takes_from_the_sidebar_first() {
        let share = Some(0.5);
        let wide = share_out(1200., Some(300.), share);
        assert_eq!((wide.sidebar, wide.main, wide.panel), (300., 438., 438.));
        let narrow = share_out(960., Some(300.), share);
        assert_eq!((narrow.sidebar, narrow.main, narrow.panel), (252., 320., 364.));
        let alone = share_out(1200., None, None);
        assert_eq!((alone.sidebar, alone.main, alone.panel), (0., 1188., 0.));
    }
}

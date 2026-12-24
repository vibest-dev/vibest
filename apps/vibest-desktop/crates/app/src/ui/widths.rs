//! How the window's width is shared out among its panes.

use crate::style::{EDGE, GAP, MAIN_MIN, PANEL_MIN, SIDEBAR_MAX, SIDEBAR_MIN};

pub struct Widths {
    /// 0 while the sidebar is hidden.
    pub sidebar: f32,
    /// The conversation beside the panel, or the one pane there is.
    pub main: f32,
    /// 0 without a panel beside the conversation.
    pub panel: f32,
}

impl Widths {
    /// All of the room beside the sidebar.
    pub fn page(&self) -> f32 {
        match self.panel {
            0. => self.main,
            panel => self.main + GAP + panel,
        }
    }

    /// These widths on their way to `to`, of which `part` is done.
    pub fn toward(&self, to: &Widths, part: f32) -> Widths {
        let at = |from: f32, to: f32| from * (1. - part) + to * part;
        Widths {
            sidebar: at(self.sidebar, to.sidebar),
            main: at(self.main, to.main),
            panel: at(self.panel, to.panel),
        }
    }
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

//! panel-tabs.ts: how wide the panel's tabs are, and how their strip scrolls when they do not fit.

const TAB_WIDTH: f32 = 140.;
/// PANEL_TAB_GAP.
pub const TAB_GAP: f32 = 4.;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TabSize {
    pub width: f32,
    pub compact: bool,
}

pub fn panel_tab_size(room: f32) -> TabSize {
    TabSize {
        width: room.min(TAB_WIDTH),
        compact: room < TAB_WIDTH,
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TabStrip {
    pub left: f32,
    pub fade_left: bool,
    pub fade_right: bool,
}

/// The strip in `room`, scrolled to `offset`, or just far enough to show the tab `reveal`.
pub fn panel_tab_strip(room: f32, count: usize, offset: f32, reveal: Option<usize>) -> TabStrip {
    let width = panel_tab_size(room).width;
    let stride = width + TAB_GAP;
    let overflow = (count as f32 * stride - TAB_GAP - room).max(0.);
    let mut left = offset.min(overflow).max(0.);
    if let Some(reveal) = reveal {
        let start = reveal as f32 * stride;
        left = start.min(left.max(start + width - room));
    }
    TabStrip {
        left,
        fade_left: left > 1.,
        fade_right: left < overflow - 1.,
    }
}

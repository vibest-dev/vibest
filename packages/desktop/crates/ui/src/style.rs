//! The names that some values of DESIGN.md have at their places in this client. All values, in points, are in `tokens`,
//! which is generated from DESIGN.md at the root of the repository. The zoom changes all of them.

use rune::TextStyle;
use rune_kit::{Kit, MarkdownStyle, ScrollBarStyle, TableShrink};

pub use crate::tokens::*;

/// Inside a pane. Its frame is separate.
pub const GAP: f32 = SPACING_2;
pub const EDGE: f32 = SPACING_2;

pub const CONTROL_INSET_X: f32 = SPACING_2;
pub const INLINE_GAP: f32 = SPACING_2;
pub const INLINE_GAP_TIGHT: f32 = SPACING_1;

/// How far the buttons of the row at the top of a pane are from the pane's edge.
pub const BAR_PAD: f32 = SPACING_1_5;

/// The words that a search found, among others.
pub const TEXT_SM_SEMIBOLD: TextStyle = TextStyle {
    weight: TEXT_BASE_SEMIBOLD.weight,
    ..TEXT_SM
};

/// How Markdown looks, wherever it stands. What is bold in it is as bold as a heading: Rune's own goes to 670, which is
/// heavy to read, Chinese most of all.
pub fn markdown_look(k: &Kit) -> MarkdownStyle {
    let weight = TEXT_BASE_SEMIBOLD.weight;
    let bar = ScrollBarStyle::from_kit(k).thumb_only().always_visible();
    let look = MarkdownStyle::from_kit(k)
        .strong_weight(weight)
        .body_font(TEXT_SM_PROSE)
        .code_block_font(TEXT_SM_MONO)
        .inline_code_font(TEXT_SM_MONO.size / TEXT_SM_PROSE.size, TEXT_SM_MONO.weight)
        .prose_width(SIZE_READ)
        .code_scroll_bar(bar)
        .table_shrink(TableShrink::Optimal)
        .table_scroll_bar(k.c.border_base, k.c.border_strong)
        .heading_font(1, TEXT_BASE_SEMIBOLD)
        .link_icons(SIZE_ICON_SM, INLINE_GAP_TIGHT);
    let small = TextStyle {
        weight,
        ..TEXT_SM_PROSE
    };
    (2..=6).fold(look, |look, level| look.heading_font(level, small))
}

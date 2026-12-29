//! The names that some values of DESIGN.md have at their places in this client. All values, in points, are in `tokens`,
//! which is generated from DESIGN.md at the root of the repository. The zoom changes all of them.

use rune::{Color, TextStyle};
use rune_kit::{Kit, ListMarker, MarkdownStyle, ScrollBarStyle, TableShrink};

use crate::theme::Palette;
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

/// The ground behind code blocks and table headers, matching `canvas` in DESIGN.md (`#fafafa` in light, `#111111` in
/// dark).
pub fn markdown_surface(k: &Kit) -> Color {
    k.ext::<Palette>().canvas
}

/// How Markdown looks, wherever it stands. What is bold in it is as bold as a heading: Rune's own goes to 670, which is
/// heavy to read, Chinese most of all.
pub fn markdown_look(k: &Kit) -> MarkdownStyle {
    let weight = TEXT_BASE_SEMIBOLD.weight;
    let ground = markdown_surface(k);
    let bar = ScrollBarStyle::from_kit(k).thumb_only().always_visible();
    let look = MarkdownStyle::from_kit(k)
        .strong_weight(weight)
        .body_font(TEXT_SM_PROSE)
        .code_block_font(TEXT_SM_MONO)
        .code_block(ground, k.c.border_muted)
        .inline_code_font(TEXT_SM_MONO.size / TEXT_SM_PROSE.size, TEXT_SM_MONO.weight)
        .prose_width(SIZE_READ)
        .code_scroll_bar(bar)
        .table_shrink(TableShrink::Optimal)
        .table_header_fill(ground)
        .table_scroll_bar(k.c.border_base, k.c.border_strong)
        .list_markers_outside(true)
        .list_marker_shapes([ListMarker::Disc, ListMarker::Circle, ListMarker::Square])
        .list_nested_indent(SPACING_4, SPACING_4 + SPACING_3)
        .diagram_surface(
            ground,
            k.c.border_muted,
            k.c.text_base.alpha(if k.dark { 0.035 } else { 0.03 }),
        )
        .heading_font(1, TEXT_BASE_SEMIBOLD);
    let small = TextStyle {
        weight,
        ..TEXT_SM_PROSE
    };
    (2..=6).fold(look, |look, level| look.heading_font(level, small))
}

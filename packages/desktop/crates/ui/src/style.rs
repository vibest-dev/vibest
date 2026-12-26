//! From the present client, apps/vibest-desktop/crates/app/src/style.rs and the numbers its build.rs took from the
//! layout for herdr-app at 1761c6f50; changed: Rune's text styles.
//!
//! The sizes and text styles of the interface, in points. The zoom changes all of them. Their values are in DESIGN.md at
//! the root of the repository, from which `tokens` is generated. Here are the places they are for, and the few numbers of
//! this client that differ from DESIGN.md until their controls are drawn again.

use rune::TextStyle;
use rune_kit::{Kit, MarkdownStyle};

pub use crate::tokens::*;

/// Around the window's panes, and between two of them.
pub const GAP: f32 = SPACING_2;
pub const EDGE: f32 = SPACING_2;

pub const CARD_INSET_X: f32 = SPACING_3;
pub const CARD_INSET_Y: f32 = SPACING_1_5;
pub const CONTROL_INSET_X: f32 = SPACING_2;
pub const INLINE_GAP: f32 = SPACING_2;
pub const INLINE_GAP_TIGHT: f32 = SPACING_1;

/// How far the buttons of the row at the top of a pane are from the pane's edge.
pub const BAR_PAD: f32 = SPACING_1_5;
pub const SIDEBAR_FOOTER: f32 = 32.0;

pub const ROW_HEIGHT: f32 = 24.0;
pub const MENU_ROW: f32 = 30.0;

const REGULAR: f32 = 400.0;
const MEDIUM: f32 = 500.0;
const SEMIBOLD: f32 = 600.0;

/// The heading of a part of a page.
pub const SECTION: TextStyle = TextStyle::new(13.0, SEMIBOLD).lh(18.0);
pub const SECTION_MEDIUM: TextStyle = TextStyle::new(13.0, MEDIUM).lh(18.0);
/// What an agent asks the person, which a page is about, and the text under it.
pub const QUESTION: TextStyle = TextStyle::new(25.0, SEMIBOLD).lh(34.0);
pub const READING: TextStyle = TextStyle::new(15.0, REGULAR).lh(26.0);
/// Code within a text.
pub const CODE: TextStyle = TextStyle::new(13.0, REGULAR).lh(18.0).mono();

/// How Markdown looks. Its bold is as bold as a heading. Rune's own goes to 670, which is heavy to read, Chinese most
/// of all.
pub fn markdown_look(k: &Kit) -> MarkdownStyle {
    MarkdownStyle::from_kit(k).strong_weight(SEMIBOLD)
}

/// Markdown that a page is about, a size larger than elsewhere.
pub fn reading_look(k: &Kit) -> MarkdownStyle {
    let heading = |size| TextStyle::new(size, SEMIBOLD).lh(26.0);
    let look = markdown_look(k).body_font(READING);
    let look = look.heading_font(1, heading(18.0)).heading_font(2, heading(16.0));
    (3..=6).fold(look, |look, level| look.heading_font(level, heading(15.0)))
}

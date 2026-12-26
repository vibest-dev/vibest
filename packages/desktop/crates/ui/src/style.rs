//! From the present client, apps/vibest-desktop/crates/app/src/style.rs and the numbers its build.rs took from the
//! layout for herdr-app at 1761c6f50; changed: Rune's text styles.
//!
//! The sizes and text styles of the interface, in points. The zoom changes all of them.

use rune::TextStyle;
use rune_kit::{Kit, MarkdownStyle};

/// Around the window's panes, and between two of them.
pub const GAP: f32 = 8.0;
pub const EDGE: f32 = 8.0;
pub const PANE_RADIUS: f32 = 10.0;

/// Cards, buttons, fields and everything that floats.
pub const RADIUS: f32 = 8.0;
/// Tags and key caps.
pub const RADIUS_SMALL: f32 = 4.0;

pub const CARD_INSET_X: f32 = 12.0;
pub const CARD_INSET_Y: f32 = 6.0;
pub const CONTROL_INSET_X: f32 = 8.0;
pub const INLINE_GAP: f32 = 8.0;
pub const INLINE_GAP_TIGHT: f32 = 4.0;
/// Between the lines that say one thing, and between the rows of a list.
pub const LINE_GAP: f32 = 2.0;
/// Between the parts of a page that is read.
pub const PART_GAP: f32 = 16.0;

/// The row at the top of a pane, and how far its buttons are from the pane's edge.
pub const BAR_HEIGHT: f32 = 34.0;
pub const BAR_PAD: f32 = 6.0;
pub const SIDEBAR_FOOTER: f32 = 32.0;

pub const ROW_HEIGHT: f32 = 24.0;
pub const TAB_HEIGHT: f32 = 28.0;
pub const MENU_ROW: f32 = 30.0;
/// An icon that is pressed, with the room around it.
pub const HIT_BOX: f32 = 24.0;
pub const CHROME_ICON: f32 = 16.0;
pub const INLINE_ICON: f32 = 14.0;
/// Before the name of something that needs the person.
pub const DOT: f32 = 6.0;

/// A field that searches a page grows up to here.
pub const SEARCH_MAX: f32 = 320.0;
/// A page that is read is no wider.
pub const TEXT_WIDTH: f32 = 760.0;
/// Between which the columns of a board stay.
pub const COLUMN_MIN: f32 = 240.0;
pub const COLUMN_MAX: f32 = 400.0;
/// The room of an age such as "12d" at the end of a row, so that what is before it stands in line.
pub const AGE_WIDTH: f32 = 28.0;

const REGULAR: f32 = 400.0;
const MEDIUM: f32 = 500.0;
const SEMIBOLD: f32 = 600.0;

/// The heading of a page.
pub const TITLE: TextStyle = TextStyle::new(18.0, SEMIBOLD).lh(24.0);
/// The heading of a part of a page.
pub const SECTION: TextStyle = TextStyle::new(13.0, SEMIBOLD).lh(18.0);
pub const SECTION_MEDIUM: TextStyle = TextStyle::new(13.0, MEDIUM).lh(18.0);
/// The heading of a dialog.
pub const HEADING: TextStyle = TextStyle::new(16.0, SEMIBOLD).lh(24.0);
pub const BODY: TextStyle = TextStyle::new(14.0, REGULAR).lh(20.0);
pub const BODY_MEDIUM: TextStyle = TextStyle::new(14.0, MEDIUM).lh(20.0);
/// What an agent asks the person, which a page is about, and the text under it.
pub const QUESTION: TextStyle = TextStyle::new(25.0, SEMIBOLD).lh(34.0);
pub const READING: TextStyle = TextStyle::new(15.0, REGULAR).lh(26.0);
/// What stands beside or under something: a time, a count, a path.
pub const META: TextStyle = TextStyle::new(12.0, REGULAR).lh(16.0);
pub const META_MEDIUM: TextStyle = TextStyle::new(12.0, MEDIUM).lh(16.0);
/// Code within a text.
pub const CODE: TextStyle = TextStyle::new(13.0, REGULAR).lh(18.0).mono();
/// The text of a file and of its changes, as large as a terminal's usual text.
pub const TERMINAL: TextStyle = TextStyle::new(14.0, REGULAR).lh(20.0).mono();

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

//! From the present client, apps/vibest-desktop/crates/app/src/ui/parts.rs and icons.rs at 281337fb5; changed: Rune draws
//! the card, in one colour that is lighter at its top.
//!
//! The card of an app icon, and a project's.

use std::path::Path;

use rune::{Color, El, ImageCache, SurfaceFit, TextStyle, el, row, text};
use vibest_kernel::{App, Slot};

/// The corner of a card, and the size of its letters, in sizes of the card.
const CORNER: f32 = 0.3;
const LETTERS: f32 = 0.46;
/// Pixels of a picture for each point: as many as the finest screen has.
const SCALE: f32 = 2.0;

/// The pictures that were read. There are none before the window opens.
pub(crate) static PICTURES: Slot<Option<ImageCache>> = Slot::new();

/// An app icon without what is on it.
pub(crate) fn card(fill: Color, size: f32) -> El {
    row()
        .size(size, size)
        .center()
        .radius(size * CORNER)
        .gradient(fill.mix(Color::WHITE, 0.14), fill)
        .border(0.5, Color::BLACK.alpha(0.15))
}

/// A project's favicon on white, or its letters in white on its colour.
pub fn project_tile(app: &App, letters: &str, fill: Color, favicon: Option<&Path>, size: f32) -> El {
    let Some((picture, pictures)) = favicon.zip(app[&PICTURES].as_ref()) else {
        let font = TextStyle::new(size * LETTERS, 600.0).lh(size);
        let letters = text(letters).font(font).color(Color::WHITE);
        return card(fill, size).a11y_hidden().child(letters);
    };
    let room = size - 2.0;
    let picture = pictures.file_scaled(picture, room, SCALE);
    card(Color::WHITE, size).a11y_hidden().child(
        el().size(room, room)
            .radius(size * CORNER - 1.0)
            .pixels_fit(picture.pixels(), SurfaceFit::Fit),
    )
}

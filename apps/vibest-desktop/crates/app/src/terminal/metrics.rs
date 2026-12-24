//! What herdr-app's GPUI fork gives its terminal and stock GPUI does not: the font's raw tables, and glyphs placed by cell.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

use gpui_kit::{FontId, LineLayout, Pixels, ShapedGlyphs, ShapedLine, ShapedRun, SharedString, WindowTextSystem, px};

use super::look;
use crate::style::{MONO, MONO_FILE};

/// A font's metrics in font units.
pub struct FontUnits {
    pub units_per_em: f32,
    pub ascent: f32,
    pub descent: f32,
    pub line_gap: f32,
}

pub fn font_units(text: &WindowTextSystem, id: FontId) -> FontUnits {
    let units_per_em = text.units_per_em(id) as f32;
    FontUnits {
        units_per_em,
        ascent: text.ascent(id, px(units_per_em)).into(),
        descent: text.descent(id, px(units_per_em)).into(),
        line_gap: 0.,
    }
}

type Tables = HashMap<(SharedString, [u8; 4]), Option<&'static [u8]>>;

thread_local! {
    /// Those of the installed fonts, kept for as long as the app runs: a person uses few.
    static INSTALLED: RefCell<Tables> = RefCell::default();
}

/// An OpenType table of the terminal's font, by its tag. Without it `font_units` and the glyphs' own sizes stand in.
pub fn font_table(tag: &[u8; 4]) -> Option<&'static [u8]> {
    let font = look::terminal_font();
    if font.as_ref() != MONO {
        let read = |(font, tag): &(SharedString, [u8; 4])| installed(font, *tag);
        return INSTALLED.with_borrow_mut(|tables| *tables.entry((font, *tag)).or_insert_with_key(read));
    }
    ttf_parser::RawFace::parse(MONO_FILE, 0)
        .ok()?
        .table(ttf_parser::Tag::from_bytes(tag))
}

#[cfg(target_os = "macos")]
fn installed(font: &str, tag: [u8; 4]) -> Option<&'static [u8]> {
    // CoreText gives another font when it has none of this name.
    let found = core_text::font::new_from_name(font, 12.).ok()?;
    let table = found.get_font_table(u32::from_be_bytes(tag))?;
    (found.family_name() == font).then(|| &*Box::leak(Box::from(table.bytes())))
}

#[cfg(not(target_os = "macos"))]
fn installed(_: &str, _: [u8; 4]) -> Option<&'static [u8]> {
    None
}

pub trait CellPositions {
    /// Starts each cell's glyphs where the cell starts: `positions` is each cell's first byte and its x, in byte order.
    fn with_cell_positions(self, positions: &[(usize, Pixels)], width: Pixels) -> Self;
}

impl CellPositions for ShapedLine {
    fn with_cell_positions(mut self, positions: &[(usize, Pixels)], width: Pixels) -> Self {
        let mut current = None;
        let mut shift = px(0.);
        let runs = self
            .runs
            .iter()
            .map(|run| {
                let glyphs = run.glyphs.iter().cloned().map(|mut glyph| {
                    let cell = positions
                        .partition_point(|(start, _)| *start <= glyph.index)
                        .saturating_sub(1);
                    if current != Some(cell) {
                        current = Some(cell);
                        shift = positions[cell].1 - glyph.position.x;
                    }
                    glyph.position.x += shift;
                    glyph
                });
                ShapedRun {
                    font_id: run.font_id,
                    glyphs: ShapedGlyphs::from_vec(glyphs.collect()),
                }
            })
            .collect();
        let line = LineLayout {
            font_size: self.font_size,
            width,
            ascent: self.ascent,
            descent: self.descent,
            runs,
            len: self.len,
        };
        *self = Arc::new(line);
        self
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::installed;

    #[test]
    fn an_installed_font_has_its_own_tables() {
        let head = ttf_parser::head::Table::parse(installed("Courier New", *b"head").unwrap());
        assert_eq!(head.unwrap().units_per_em, 2048);
        assert!(installed("No such font", *b"head").is_none());
    }
}

//! What herdr-app's GPUI fork gives its terminal and stock GPUI does not: a font's raw tables, and glyphs placed by cell.

use std::sync::Arc;

use gpui_kit::{FontId, LineLayout, Pixels, ShapedGlyphs, ShapedLine, ShapedRun, WindowTextSystem, px};
use objc2_core_foundation::CFString;
use objc2_core_text::{CTFont, CTFontTableOptions};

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

/// An OpenType table of a font, by its tag.
pub fn font_table(text: &WindowTextSystem, id: FontId, tag: [u8; 4]) -> Option<Vec<u8>> {
    let family = CFString::from_str(&text.get_font_for_id(id)?.family);
    // SAFETY: a null matrix is the identity.
    let font = unsafe { CTFont::with_name(&family, 12., std::ptr::null()) };
    // SAFETY: no options are set, and an absent table is None.
    let table = unsafe { font.table(u32::from_be_bytes(tag), CTFontTableOptions(0)) }?;
    Some(table.to_vec())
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

// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/grid/metrics.rs), MIT.
// Changed by vibest: the font is the person's, and its cell and lines are measured as herdr-app does (src/terminal.rs in
// https://github.com/herdrdev/herdr-app at 51704c84ae953579165ea68210111b4cdb20f0fd, Apache-2.0).
//! The terminal's cell: the font as a text style, a cell of whole device pixels, and the tracking that sets glyphs one
//! cell apart.

use rune::{Family, TextStyle};
use ttf_parser::{Face, LineMetrics};
use vibest_ui::look::MONO;
use vibest_ui::style::TEXT_SM_MONO;

/// The font a terminal writes in.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Font {
    pub family: Family,
    pub size: f32,
    pub weight: f32,
    pub bold: f32,
    pub ligatures: bool,
    /// How much higher and wider a cell is than the font makes it.
    pub line_height: f32,
    pub cell_width: f32,
}

impl Default for Font {
    fn default() -> Self {
        Self {
            family: Family::Named(MONO),
            size: TEXT_SM_MONO.size,
            weight: TEXT_SM_MONO.weight,
            bold: 600.0,
            ligatures: false,
            line_height: 1.0,
            cell_width: 1.0,
        }
    }
}

/// The fonts Rune has loaded (`rune::text::metrics_stamp`): none while it still loads one of this machine, and measures
/// another in its place.
pub(crate) type Loaded = Option<(u64, u64)>;

/// How a font is drawn on a screen of this scale.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Metrics {
    pub style: TextStyle,
    pub bold: f32,
    /// A cell's width and height in points.
    pub cell: (f32, f32),
    /// Device pixels a point.
    pub scale: f32,
    /// The line the letters stand on, from the top of a cell.
    pub baseline: f32,
    /// Where underlines and strikethroughs start, from the top of a cell, and how thick they are.
    pub underline: f32,
    pub thick: f32,
    pub strike: f32,
    pub strike_thick: f32,
    /// The files of the font itself: regular, bold, and both in italics.
    pub faces: [u64; 4],
}

impl Metrics {
    pub fn new(font: &Font, scale: f32) -> Self {
        let mut style = TextStyle::new(font.size, font.weight).family(font.family);
        if !font.ligatures {
            style = style.features("'calt' 0, 'liga' 0");
        }
        let em = font.size * scale;
        let letters = rune::text::layout("M", &[], style, None);
        let face = letters
            .glyph_runs()
            .next()
            .and_then(|run| Face::parse(run.font_data(), run.font_index()).ok());
        let cell = face.map_or_else(
            || Cell::usual(em),
            |face| Cell::measured(&face, em, font.line_height, font.cell_width),
        );
        let faces = [
            (font.weight, false),
            (font.bold, false),
            (font.weight, true),
            (font.bold, true),
        ];
        let faces = faces.map(|(weight, italic)| {
            let style = TextStyle {
                weight,
                italic,
                ..style
            };
            let letters = rune::text::layout("M", &[], style, None);
            letters.glyph_runs().next().map_or(0, |run| run.font().id())
        });
        let width = cell.width / scale;
        let advance = rune::text::advance("MMMMMMMMMM", style) / 10.0;
        let metrics = Self {
            style: style.tracking(width - advance),
            bold: font.bold,
            cell: (width, cell.height / scale),
            scale,
            baseline: cell.baseline / scale,
            underline: cell.underline / scale,
            thick: cell.thick / scale,
            strike: cell.strike / scale,
            strike_thick: cell.strike_thick / scale,
            faces,
        };
        Self {
            style: metrics.stand_on(metrics.style, metrics.baseline),
            ..metrics
        }
    }

    /// Puts a text's letters on a line this far below the top of its row. Rune rounds the face's height above and below
    /// that line, and has half of what the line height leaves above it.
    pub fn stand_on(&self, style: TextStyle, baseline: f32) -> TextStyle {
        let (ascent, descent) = rune::text::primary_extents(style).unwrap_or((0.95, 0.3));
        let pixels = |ems: f32| (ems * style.size * self.scale).round();
        let height = 2.0 * (baseline * self.scale).round() - pixels(ascent) + pixels(descent);
        style.lh(height / self.scale)
    }
}

/// A cell and the lines in it, in device pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Cell {
    width: f32,
    height: f32,
    baseline: f32,
    underline: f32,
    thick: f32,
    strike: f32,
    strike_thick: f32,
}

impl Cell {
    fn usual(em: f32) -> Self {
        Self {
            width: (em * 0.6).round(),
            height: (em * 1.25).round(),
            baseline: em.round(),
            underline: (em * 1.1).round(),
            thick: 1.0,
            strike: (em * 0.7).round(),
            strike_thick: 1.0,
        }
    }

    /// What the font says about itself, in the order in which Ghostty asks.
    fn measured(face: &Face, em: f32, line_height: f32, cell_width: f32) -> Self {
        let unit = em / f32::from(face.units_per_em());
        let of = |units: i16| f32::from(units) * unit;
        let tables = face.tables();
        let (ascent, descent, gap) = match tables.os2.filter(|os2| os2.use_typographic_metrics()) {
            Some(os2) => (
                os2.typographic_ascender(),
                os2.typographic_descender(),
                os2.typographic_line_gap(),
            ),
            None => (tables.hhea.ascender, tables.hhea.descender, tables.hhea.line_gap),
        };
        let (ascent, descent, gap) = (of(ascent), of(descent), of(gap));
        let face_height = ascent - descent + gap;
        let height = face_height.round().max(1.0);
        let face_baseline = gap / 2.0 - descent;
        let baseline_bottom = (face_baseline - (height - face_height) / 2.0).round();
        let baseline = height - baseline_bottom;
        let (height, top) = adjusted_cell_height(height, face_height, baseline_bottom - face_baseline, line_height);
        let baseline = baseline + top;

        let measured_height = |c| Some(face.glyph_bounding_box(face.glyph_index(c)?)?.height());
        let ex = tables.os2.and_then(|os2| os2.x_height()).filter(|height| *height > 0);
        let ex = ex.or_else(|| measured_height('x')).map_or(ascent * 0.5625, of);
        let underline = tables.post.map(|post| post.underline_metrics);
        let strike = tables.os2.map(|os2| os2.strikeout_metrics());
        let thick = underline.map(|line| line.thickness).filter(|thick| *thick > 0);
        let thick = thick.map_or(ex * 0.15, of);
        let strike_thick = strike.map(|line| line.thickness).filter(|thick| *thick > 0);
        let strike_thick = strike_thick.map_or(thick, of);
        let said = |line: &LineMetrics| line.thickness != 0 || line.position != 0;
        let underline = underline.filter(said).map_or(-thick, |line| of(line.position));
        let strike = strike
            .filter(said)
            .map_or((ex + strike_thick) * 0.5, |line| of(line.position));

        let widest = (' '..='~')
            .filter_map(|c| face.glyph_hor_advance(face.glyph_index(c)?))
            .max();
        let face_width = widest.map_or(em * 0.6, |units| f32::from(units) * unit);
        Self {
            width: adjusted_cell_width(face_width.round().max(1.0), cell_width),
            height,
            baseline,
            underline: (baseline - underline).round(),
            thick: thick.ceil().max(1.0),
            strike: (baseline - strike).round(),
            strike_thick: strike_thick.ceil().max(1.0),
        }
    }
}

// Ghostty's `Metrics` modifier: the cell times (1 + percent / 100) in f64, rounded. Taking the
// product in f32 from the multiplier can land on the other side of a half pixel (30 px at 1.05).
fn adjusted_cell_width(width: f32, multiplier: f32) -> f32 {
    let percent = ((f64::from(multiplier) - 1.0) * 100.0 * 1e4).round() / 1e4;
    ((f64::from(width) * (1.0 + percent / 100.0)).round() as f32).max(1.0)
}

// Ghostty puts an odd extra pixel on the edge that best centres the face.
fn adjusted_cell_height(height: f32, face_height: f32, face_y: f32, multiplier: f32) -> (f32, f32) {
    let adjusted = (height * multiplier).round().max(1.0);
    let half = (adjusted - height) / 2.0;
    let top = if face_y - (height - face_height) / 2.0 > 0.0 {
        half.ceil()
    } else {
        half.floor()
    };
    (adjusted, top)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cell_is_as_the_font_says() {
        let file = include_bytes!("../../../apps/desktop/assets/fonts/JetBrainsMono-Variable.ttf");
        let face = Face::parse(file, 0).unwrap();
        let cell = Cell::measured(&face, 28.0, 1.0, 1.0);
        let usual = Cell {
            width: 17.0,
            height: 37.0,
            baseline: 29.0,
            underline: 33.0,
            thick: 2.0,
            strike: 20.0,
            strike_thick: 2.0,
        };
        assert_eq!(cell, usual);
        let larger = Cell::measured(&face, 28.0, 1.2, 1.05);
        assert_eq!(
            larger,
            Cell {
                width: 18.0,
                height: 44.0,
                baseline: 32.0,
                underline: 36.0,
                strike: 23.0,
                ..usual
            }
        );
    }
}

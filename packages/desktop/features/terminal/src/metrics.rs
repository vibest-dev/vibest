// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/grid/metrics.rs), MIT.
// Changed by vibest: the font is the person's, and the cell has the face's own height, as the present client's has.
//! The terminal's cell: the font as a text style, a cell of whole device pixels, and the tracking that sets glyphs one
//! cell apart.

use rune::{Family, TextStyle};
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
    /// Where underlines and strikethroughs start, from the top of a cell, and how thick they are.
    pub underline: f32,
    pub strike: f32,
    pub thick: f32,
}

impl Metrics {
    pub fn new(font: &Font, scale: f32) -> Self {
        let device = |points: f32| (points * scale).round().max(1.0) / scale;
        let mut style = TextStyle::new(font.size, font.weight).family(font.family);
        if !font.ligatures {
            style = style.features("'calt' 0, 'liga' 0");
        }
        let advance = rune::text::advance("MMMMMMMMMM", style) / 10.0;
        let (ascent, descent) = rune::text::primary_extents(style).unwrap_or((0.95, 0.3));
        let (ascent, face) = (ascent * font.size, (ascent + descent) * font.size);
        let width = device(device(advance) * font.cell_width);
        let height = device(device(face) * font.line_height);
        let baseline = (height - face) / 2.0 + ascent;
        // ponytail: the usual places and thickness, since Rune does not tell what the font itself says about them.
        let thick = device(font.size * 0.05);
        Self {
            style: style.tracking(width - advance).lh(height),
            bold: font.bold,
            cell: (width, height),
            scale,
            underline: device(baseline + font.size * 0.1).min(height - 2.0 * thick),
            strike: device(baseline - font.size * 0.3),
            thick,
        }
    }
}

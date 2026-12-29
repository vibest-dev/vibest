// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/grid/rows.rs), MIT.
// Changed by vibest: the rows of our engine, which hands out a row that did not change as the same `Arc`, so the last
// frame is all there is to keep; fonts, icons, underlines and right-to-left rows are drawn as herdr-app draws them
// (src/terminal.rs in https://github.com/herdrdev/herdr-app at 51704c84ae953579165ea68210111b4cdb20f0fd, Apache-2.0).
//! The rows of a terminal's screen, shaped once and drawn again while they stay the same.

use std::rc::Rc;
use std::sync::Arc;

use rune::text::MeasuredGlyphRun;
use rune::{Color, GridRow, Shape, Span, TextStyle};
use rune_font::{FontRef, GlyphId, GlyphScratch, OutlineSink};
use vibest_terminal::bidi::{bidi_row, bidi_shaping_order};
use vibest_terminal::vt::{Cell, Rgb, Underline};

use crate::metrics::{Loaded, Metrics};
use crate::sprites::{Place, curve, is_sprite, paint};

/// The rows of the last frame, and what they were drawn with.
#[derive(Default)]
pub(crate) struct Rows {
    with: Option<(Metrics, bool, Loaded)>,
    rows: Vec<(Arc<Vec<Cell>>, Rc<GridRow>)>,
}

impl Rows {
    pub fn draw(&mut self, rows: &[Arc<Vec<Cell>>], metrics: &Metrics, right_to_left: bool) -> Vec<Rc<GridRow>> {
        let with = Some((*metrics, right_to_left, rune::text::metrics_stamp()));
        let last = std::mem::take(&mut self.rows);
        let last = if self.with == with { last } else { vec![] };
        self.with = with;
        self.rows = rows
            .iter()
            .map(|cells| {
                let same = last.iter().find(|(known, _)| Arc::ptr_eq(known, cells));
                let row = same.map_or_else(
                    || Rc::new(grid_row(cells, metrics, right_to_left)),
                    |(_, row)| row.clone(),
                );
                (cells.clone(), row)
            })
            .collect();
        self.rows.iter().map(|(_, row)| row.clone()).collect()
    }
}

pub(crate) fn rgb(Rgb(r, g, b): Rgb) -> Color {
    Color::srgb_u8(r, g, b)
}

fn text_color(cell: &Cell) -> Color {
    rgb(cell.fg).alpha(if cell.faint { 0.6 } else { 1.0 })
}

/// A row as the grid draws it: the backgrounds, the text that keeps to its columns by itself as one line, cells that
/// must be put on their column, and everything drawn as shapes.
pub(crate) fn grid_row(cells: &[Cell], metrics: &Metrics, right_to_left: bool) -> GridRow {
    let bidi = right_to_left.then(|| bidi_row(cells)).flatten();
    let cells = bidi.as_ref().map_or(cells, |row| &row.cells);
    let map = bidi.as_ref().map(|row| row.map.as_slice());
    let (cell_w, cell_h) = metrics.cell;
    let mut shape = Shape::new();
    let mut line = String::with_capacity(cells.len());
    let mut spans: Vec<Span> = vec![];
    let mut pinned: Vec<(usize, usize, String, TextStyle, Color)> = vec![];
    let mut column = 0;
    while column < cells.len() {
        let cell = &cells[column];
        let color = text_color(cell);
        let mut chars = cell.text.chars();
        let single = chars.next().filter(|_| chars.next().is_none());
        let mut columns = 1;
        if let Some(c) = single.filter(|&c| is_sprite(c)) {
            let place = Place {
                x: column as f32 * cell_w,
                w: cell_w,
                h: cell_h,
                scale: metrics.scale,
            };
            paint(&mut shape, c, place, color);
            line.push(' ');
        } else if blank(cell) {
            line.push(' ');
        } else if let Some(c) = single.filter(|&c| keeps_to_its_column(c)) {
            let start = line.len();
            line.push(c);
            let weight = cell.bold.then_some(metrics.bold);
            match spans.last_mut() {
                Some(last) if last.color == Some(color) && last.weight == weight && last.italic == cell.italic => {
                    last.end = line.len() as u32;
                }
                _ => {
                    let mut span = Span::new(start, line.len()).color(color);
                    span.weight = weight;
                    span.italic = cell.italic;
                    spans.push(span);
                }
            }
        } else {
            let mut style = metrics.style.tracking(0.0);
            if cell.bold {
                style.weight = metrics.bold;
            }
            style.italic = cell.italic;
            if map.is_some() {
                let same = cells[column..]
                    .iter()
                    .take_while(|other| looks_like(cell, other))
                    .count();
                let order = bidi_shaping_order(cells, column..column + same, map);
                columns = order.first().map_or(1, |last| last + 1 - column);
            }
            let letters = columns;
            let text: String = cells[column..column + letters]
                .iter()
                .rev()
                .map(|cell| cell.text.as_str())
                .collect();
            if cell.wide {
                columns = 2;
            }
            if letters > 1 {
                let room = letters as f32 * cell_w;
                style.tracking = (room - rune::text::advance(&text, style)) / letters as f32;
            } else if !cell.wide || cell.italic || !text.starts_with(is_asian) {
                style = borrowed(
                    &text,
                    style,
                    metrics,
                    cell.wide,
                    cells.get(column + 1).is_none_or(blank),
                );
            }
            if letters == 1 && cell.wide && text.starts_with(is_asian) {
                style = grown(&text, style, metrics);
            }
            pinned.push((column, columns, text, style, color));
            line.extend(std::iter::repeat_n(' ', columns));
        }
        column += columns;
    }
    line.truncate(line.trim_end_matches(' ').len());

    let mut row = GridRow::new(line, spans, metrics.style);
    for (from, to, background) in runs(cells.len(), |column| cells[column].painted_bg()) {
        row = row.fill(from as u16, to as u16, rgb(background));
    }
    for (column, columns, text, style, color) in pinned {
        row = row.cell(column as u16, columns as u16, text, style, color);
    }
    // The second half of a wide character has nothing of its own.
    let whole = |column: usize| match column.checked_sub(1) {
        Some(before) if cells[before].wide => &cells[before],
        _ => &cells[column],
    };
    let across = |from: usize, to: usize| (from as f32 * cell_w, (to - from) as f32 * cell_w);
    for (from, to, (kind, line)) in runs(cells.len(), |column| {
        let cell = whole(column);
        let text = text_color(cell);
        let line = cell.underline_color.map_or(text, |own| rgb(own).alpha(text.a));
        cell.underline.map(|kind| (kind, line))
    }) {
        let (x, w) = across(from, to);
        shape = underline(shape, kind, x, w, metrics, line);
    }
    for (from, to, line) in runs(cells.len(), |column| {
        let cell = whole(column);
        cell.strike.then(|| text_color(cell))
    }) {
        let (x, w) = across(from, to);
        shape = shape.rect([x, metrics.strike, w, metrics.strike_thick], line);
    }
    row.shape(shape)
}

/// Underlines the cells from `x` on, `w` points wide. Where the font is low, a line of several parts stays in its row.
fn underline(shape: Shape, kind: Underline, x: f32, w: f32, metrics: &Metrics, color: Color) -> Shape {
    let Metrics {
        cell: (cell_w, cell_h),
        underline: top,
        thick,
        scale,
        ..
    } = *metrics;
    let cells = (w / cell_w).round() as usize;
    match kind {
        Underline::Single => shape.rect([x, top, w, thick], color),
        Underline::Double => {
            // A line above and a line below where the single one is, as Ghostty draws it.
            let top = top.min(cell_h - 2.0 * thick);
            shape
                .rect([x, top - thick, w, thick], color)
                .rect([x, top + thick, w, thick], color)
        }
        Underline::Curly => {
            // GPUI's wave is three thicknesses tall and nine long.
            let middle = (top - thick).min(cell_h - 3.0 * thick) + 1.5 * thick;
            let steps = (w / thick * 2.0).ceil().max(1.0);
            let points = (0..=steps as usize).map(|i| {
                let at = w * i as f32 / steps;
                let wave = (at / (9.0 * thick) * std::f32::consts::TAU).sin();
                [x + at, middle + 0.8 * thick * wave]
            });
            curve(shape, points.collect(), false, thick, color)
        }
        Underline::Dotted => {
            // Dots wider than the line and about a dot apart, at least one a cell, as Ghostty draws them.
            let (width, radius) = (cell_w * scale, std::f32::consts::FRAC_1_SQRT_2 * thick * scale);
            let count = (width / (4.0 * radius)).ceil();
            let count = count.min((width / (3.0 * radius)).floor());
            let count = count.min((width / (2.0 * radius + 1.0)).floor()).max(1.0);
            let (step, dot) = (cell_w / count, 2.0 * radius / scale);
            let top = (top + (thick - dot) / 2.0).min(cell_h - dot);
            (0..cells * count as usize).fold(shape, |shape, i| {
                let left = x + step * (i as f32 + 0.5) - dot / 2.0;
                shape.rounded_rect([left, top, dot, dot], dot / 2.0, color)
            })
        }
        Underline::Dashed => {
            // In every cell a dash, a gap, and the start of the next dash, as Ghostty draws it.
            let dash = ((cell_w * scale / 3.0).floor() + 1.0) / scale;
            (0..cells).fold(shape, |shape, i| {
                let left = x + i as f32 * cell_w;
                shape
                    .rect([left, top, dash.min(cell_w), thick], color)
                    .rect([left + 2.0 * dash, top, (cell_w - 2.0 * dash).max(0.0), thick], color)
            })
        }
    }
}

/// The stretches of columns that have the same of something.
fn runs<T: PartialEq>(columns: usize, of: impl Fn(usize) -> Option<T>) -> Vec<(usize, usize, T)> {
    let mut runs: Vec<(usize, usize, T)> = vec![];
    for column in 0..columns {
        let Some(new) = of(column) else { continue };
        match runs.last_mut() {
            Some((_, end, last)) if *end == column && *last == new => *end += 1,
            _ => runs.push((column, column + 1, new)),
        }
    }
    runs
}

fn blank(cell: &Cell) -> bool {
    cell.text.is_empty() || cell.text == " "
}

fn looks_like(cell: &Cell, other: &Cell) -> bool {
    (cell.fg, cell.faint, cell.bold, cell.italic) == (other.fg, other.faint, other.bold, other.italic)
}

/// A character every font of fixed width has, one cell wide.
fn keeps_to_its_column(c: char) -> bool {
    c.is_ascii_graphic() || ('\u{00A0}'..='\u{024F}').contains(&c)
}

/// Chinese, Japanese and Korean, and nothing that is drawn in colour.
fn is_asian(c: char) -> bool {
    ('\u{2E80}'..='\u{FFEF}').contains(&c)
}

fn is_icon(c: char) -> bool {
    matches!(c, '\u{E000}'..='\u{F8FF}' | '\u{F0000}'..='\u{10FFFD}')
}

/// A character that another font draws, because the terminal's own lacks it. It stands upright in slanted text, and in
/// two cells keeps its size, unless it is an emoji. In one, an icon is as large as its cell lets it be, and larger when
/// the next cell is free; anything else is smaller when it is wider than its cell.
// ponytail: an icon starts at the left of its cell, since the grid gives no way to move it into the middle.
fn borrowed(text: &str, mut style: TextStyle, metrics: &Metrics, wide: bool, next_is_free: bool) -> TextStyle {
    let (cell_w, cell_h) = metrics.cell;
    let letters = rune::text::layout(text, &[], style, None);
    let Some(run) = letters
        .glyph_runs()
        .next()
        .filter(|run| !metrics.faces.contains(&run.font().id()))
    else {
        return style;
    };
    style.italic = false;
    if wide {
        let colour = FontRef::from_index(run.font_data(), run.font_index())
            .is_ok_and(|font| font.sbix().is_ok_and(|pictures| pictures.is_some()));
        return if colour { emoji(style, metrics) } else { style };
    }
    if text.starts_with(is_icon) {
        let Some([x0, y0, x1, y1]) = outline(run) else {
            return style;
        };
        let room = if next_is_free { 2.0 * 0.75 } else { 0.9 };
        style.size = (cell_w * room / (x1 - x0)).min(cell_h * 0.72 / (y1 - y0));
        return metrics.stand_on(style, (cell_h + (y0 + y1) * style.size) / 2.0);
    }
    // Rune would look in the font of the system's own menus first.
    if text.starts_with(|c| ('\u{2000}'..='\u{2BFF}').contains(&c)) {
        style.family = metrics.symbols;
    }
    let width = rune::text::advance(text, style);
    if width <= cell_w {
        return style;
    }
    style.size *= cell_w / width;
    metrics.stand_on(style, metrics.baseline)
}

/// How much larger than the text a Chinese, Japanese or Korean character is at most. It is as wide as its size, and its
/// two cells are 1.2 times that.
const ASIAN_GROWS: f32 = 1.1;

/// Chinese characters larger than the text, and never past their cells.
pub(crate) fn grown(text: &str, mut style: TextStyle, metrics: &Metrics) -> TextStyle {
    let room = 2.0 * metrics.cell.0 * text.chars().count() as f32;
    style.size *= (room / rune::text::advance(text, style)).min(ASIAN_GROWS);
    metrics.stand_on(style, metrics.baseline)
}

/// macOS draws its emoji larger than their font up to 24 points, by a quarter up to 16, around the same middle.
fn emoji(mut style: TextStyle, metrics: &Metrics) -> TextStyle {
    let size = style.size;
    style.size = (1.25 * size).min(12.0 + size / 2.0).max(size);
    metrics.stand_on(style, metrics.baseline + 0.375 * (style.size - size))
}

/// The edges of the first letter's outline, from the point it stands on, for a size of 1.
fn outline(run: MeasuredGlyphRun<'_>) -> Option<[f32; 4]> {
    let font = FontRef::from_index(run.font_data(), run.font_index()).ok()?;
    let letter = GlyphId(u16::try_from(run.glyphs().next()?.id).ok()?);
    let drawn = font.outline_glyph(letter, &[], &mut GlyphScratch::new(), &mut Nowhere);
    let edges = drawn.ok()?.bbox?;
    let em = f32::from(font.head().ok()?.units_per_em);
    Some([edges.x_min, edges.y_min, edges.x_max, edges.y_max].map(|units| units / em))
}

/// Takes an outline of which only the edges are wanted.
struct Nowhere;

impl OutlineSink for Nowhere {
    fn move_to(&mut self, _: f32, _: f32) {}
    fn line_to(&mut self, _: f32, _: f32) {}
    fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {}
    fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {}
    fn close(&mut self) {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metrics::Font;

    #[test]
    fn a_chinese_character_is_larger_than_the_text() {
        let metrics = Metrics::new(&Font::default(), 2.0);
        let wide = |text: &str| Cell {
            text: text.into(),
            wide: true,
            ..Cell::default()
        };
        let row = grid_row(&[wide("中"), Cell::default()], &metrics, false);
        assert_eq!(row.cells[0].style().size, metrics.style.size * ASIAN_GROWS);
    }

    #[test]
    fn an_emoji_is_as_large_as_macos_draws_it() {
        let metrics = Metrics::new(&Font::default(), 2.0);
        let drawn = |size| emoji(TextStyle { size, ..metrics.style }, &metrics).size;
        assert_eq!(
            [14.0, 16.0, 20.0, 24.0, 32.0].map(drawn),
            [17.5, 20.0, 22.0, 24.0, 32.0]
        );
    }
}

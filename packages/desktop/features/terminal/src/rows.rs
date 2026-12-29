// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/grid/rows.rs), MIT.
// Changed by vibest: the rows of our engine, which hands out a row that did not change as the same `Arc`, so the last
// frame is all there is to keep; fonts, icons and right-to-left rows are drawn as herdr-app draws them.
//! The rows of a terminal's screen, shaped once and drawn again while they stay the same.

use std::rc::Rc;
use std::sync::Arc;

use rune::{Color, El, GridRow, LineCap, Shape, Span, TextStyle, row, text};
use vibest_terminal::bidi::{bidi_row, bidi_shaping_order};
use vibest_terminal::vt::{Cell, Rgb, Underline};

use crate::metrics::{Loaded, Metrics};
use crate::sprites::{Place, is_sprite, paint};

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
            style = if single.is_some_and(is_icon) {
                icon_style(&text, style, metrics, cells.get(column + 1).is_none_or(blank))
            } else {
                fitting(&text, style, columns as f32 * cell_w, letters)
            };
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
            shape.stroke_with(points.collect::<Vec<_>>(), false, thick, LineCap::Butt, color)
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

fn is_icon(c: char) -> bool {
    matches!(c, '\u{E000}'..='\u{F8FF}' | '\u{F0000}'..='\u{10FFFD}')
}

/// Chinese, Japanese and Korean, which take two cells a character.
fn is_cjk(c: char) -> bool {
    matches!(c,
        '\u{2E80}'..='\u{303E}'
        | '\u{3041}'..='\u{A4CF}'
        | '\u{AC00}'..='\u{D7A3}'
        | '\u{F900}'..='\u{FAFF}'
        | '\u{FE30}'..='\u{FE6F}'
        | '\u{FF01}'..='\u{FF60}'
        | '\u{FFE0}'..='\u{FFE6}'
        | '\u{20000}'..='\u{3FFFD}')
}

/// How much larger a Chinese, Japanese or Korean character gets at most. It is as wide as its size, and its two cells
/// are 1.2 times that with Geist Mono: as wide as they are it would be too large beside Latin letters, and its lines would
/// touch.
const CJK_GROWS: f32 = 1.1;

/// Makes a text of another font fit its cells: smaller when it is too wide, a Chinese one larger when it leaves room, and
/// several letters spread over them.
fn fitting(text: &str, mut style: TextStyle, room: f32, letters: usize) -> TextStyle {
    let advance = rune::text::advance(text, style);
    let scale = scale(text, advance, room);
    style.size *= scale;
    if letters > 1 {
        style.tracking = (room - advance * scale) / letters as f32;
    }
    style
}

/// An emoji takes two cells too, and keeps its size.
fn scale(text: &str, advance: f32, room: f32) -> f32 {
    (room / advance).min(if text.starts_with(is_cjk) { CJK_GROWS } else { 1.0 })
}

/// A text as the grid sets it, for what is not in the grid: a Chinese character has the size and the cells it has there.
pub(crate) fn line(words: &str, metrics: &Metrics, color: Color) -> El {
    let stretch = |(words, style, width): (&str, TextStyle, f32)| {
        let words = text(words.to_owned()).font(style).color(color);
        words.w(width).shrink_by(0.0)
    };
    row().h(metrics.cell.1).children(stretches(words, metrics).map(stretch))
}

/// How wide [`line`] sets a text.
pub(crate) fn width(words: &str, metrics: &Metrics) -> f32 {
    stretches(words, metrics).map(|(_, _, width)| width).sum()
}

/// The stretches of Chinese characters and of others, each with its style and its width.
fn stretches<'a>(mut rest: &'a str, metrics: &Metrics) -> impl Iterator<Item = (&'a str, TextStyle, f32)> {
    std::iter::from_fn(move || {
        let is_chinese = is_cjk(rest.chars().next()?);
        let end = rest.find(|c| is_cjk(c) != is_chinese).unwrap_or(rest.len());
        let (words, after) = rest.split_at(end);
        rest = after;
        if !is_chinese {
            return Some((words, metrics.style, rune::text::advance(words, metrics.style)));
        }
        let letters = words.chars().count();
        let room = 2.0 * letters as f32 * metrics.cell.0;
        Some((words, fitting(words, metrics.style.tracking(0.0), room, letters), room))
    })
}

/// An icon the terminal's own font does not have is drawn as large as its cell lets it, and larger when the next cell
/// is free.
// ponytail: it starts at the left of its cell, since the grid gives no way to move it into the middle.
fn icon_style(text: &str, mut style: TextStyle, metrics: &Metrics, next_is_free: bool) -> TextStyle {
    let (cell_w, cell_h) = metrics.cell;
    let own = (rune::text::advance(text, style) + metrics.style.tracking - cell_w).abs() < 0.1;
    if let Some(ink) = rune::text::ink(text, style).filter(|_| !own) {
        let [_, _, w, h] = ink.bounds;
        let room = if next_is_free { 2.0 * 0.75 } else { 0.9 };
        style.size *= (cell_w * room / w.max(1.0)).min(cell_h * 0.72 / h.max(1.0));
    }
    style
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metrics::Font;

    #[test]
    fn a_character_of_another_font_fits_its_cells() {
        // At size 14 two cells of Geist Mono are 17 wide, and a Chinese character 14.
        assert_eq!(scale("中", 14.0, 17.0), 1.1);
        assert_eq!(scale("中", 14.0, 15.0), 15.0 / 14.0, "never past its cells");
        assert_eq!(scale("中", 14.0, 14.0), 1.0, "a font whose letters are half as wide");
        assert_eq!(scale("中", 17.5, 17.0), 17.0 / 17.5);
        for other in ["🙂", "\u{F07B}", "→"] {
            assert_eq!(scale(other, 14.0, 17.0), 1.0, "only Chinese grows");
            assert_eq!(scale(other, 17.5, 17.0), 17.0 / 17.5);
        }
    }

    #[test]
    fn a_chinese_word_has_one_size_in_the_grid_and_beside_it() {
        let metrics = Metrics::new(&Font::default(), 2.0);
        let cell = |text: &str, wide| Cell {
            text: text.into(),
            wide,
            ..Cell::default()
        };
        let cells = [
            cell("a", false),
            cell("中", true),
            Cell::default(),
            cell("文", true),
            Cell::default(),
            cell("🙂", true),
            Cell::default(),
        ];
        let row = grid_row(&cells, &metrics, false);
        let large = metrics.style.size * CJK_GROWS;
        // The Latin letter is not a cell of its own.
        let sizes: Vec<f32> = row.cells.iter().map(|cell| cell.style().size).collect();
        assert_eq!(sizes[..2], [large, large]);
        assert!(sizes[2] <= metrics.style.size, "an emoji of two cells keeps its size");

        let beside: Vec<_> = stretches("a中文", &metrics).collect();
        assert_eq!(beside[0].1, metrics.style);
        assert_eq!((beside[1].0, beside[1].1.size), ("中文", large));
        assert_eq!(beside[1].2, 4.0 * metrics.cell.0, "two cells each");
    }
}

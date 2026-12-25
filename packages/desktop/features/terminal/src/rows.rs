// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/grid/rows.rs), MIT.
// Changed by vibest: the rows of our engine, which hands out a row that did not change as the same `Arc`, so the last
// frame is all there is to keep; fonts, icons and right-to-left rows are drawn as herdr-app draws them.
//! The rows of a terminal's screen, shaped once and drawn again while they stay the same.

use std::rc::Rc;
use std::sync::Arc;

use rune::{Color, GridRow, Shape, Span, TextStyle};
use vibest_terminal::bidi::{bidi_row, bidi_shaping_order};
use vibest_terminal::vt::{Cell, Rgb};

use crate::draw::{draw_cell_art, underline};
use crate::metrics::{Loaded, Metrics};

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
        let x = column as f32 * cell_w;
        let mut columns = 1;
        if single.is_some_and(|c| draw_cell_art(&mut shape, c, x, cell_w, cell_h, metrics.scale, color)) || blank(cell)
        {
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
        shape = shape.rect([x, metrics.strike, w, metrics.thick], line);
    }
    row.shape(shape)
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

/// Makes a text of another font fit its cells: smaller when it is too wide, and several letters spread over them.
fn fitting(text: &str, mut style: TextStyle, room: f32, letters: usize) -> TextStyle {
    let advance = rune::text::advance(text, style);
    if advance > room {
        style.size *= room / advance;
    } else if letters > 1 {
        style.tracking = (room - advance) / letters as f32;
    }
    style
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

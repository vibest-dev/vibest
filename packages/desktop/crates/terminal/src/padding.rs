//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/terminal.rs), Apache-2.0.
//! Changed by vibest: a file of its own, whose colours are the terminal's.
//!
//! What the background of a full screen program does to the few pixels around the grid.

use std::ops::Range;

use crate::vt::{Frame, Rgb};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GridEdge {
    Top,
    Bottom,
    Left,
    Right,
}

const BAND_CELLS: usize = 4;

pub fn padding_background(frame: &Frame, previous: Option<Option<Rgb>>) -> Option<Option<Rgb>> {
    let (top, rest) = frame.rows.split_first()?;
    if let Some(previous) = previous {
        let (bottom, middle) = rest
            .split_last()
            .map_or((&[][..], rest), |(row, rest)| (row.as_slice(), rest));
        let perimeter = top.iter().chain(bottom).chain(
            middle
                .iter()
                .flat_map(|row| row.first().into_iter().chain(row.last().filter(|_| row.len() > 1))),
        );
        let (matches, total) = perimeter.fold((0, 0), |(matches, total), cell| {
            (matches + usize::from(cell.bg == previous), total + 1)
        });
        // A popup can cover the interior without changing the surrounding surface.
        if matches >= BAND_CELLS && matches * 5 >= total * 4 {
            return Some(previous);
        }
    }

    let cells = || frame.rows.iter().flat_map(|row| row.iter());
    let (mut candidate, mut votes, mut retained, mut total) = (None, 0, 0, 0);
    for cell in cells() {
        total += 1;
        retained += usize::from(Some(cell.bg) == previous);
        if votes == 0 {
            (candidate, votes) = (cell.bg, 1);
        } else if cell.bg == candidate {
            votes += 1;
        } else {
            votes -= 1;
        }
    }
    if retained >= BAND_CELLS && retained * 10 >= total * 7 {
        return previous;
    }
    let matches = cells().filter(|cell| cell.bg == candidate).count();
    (matches >= BAND_CELLS && matches * 5 >= total * 4).then_some(candidate)
}

fn padding_edge_band(len: usize, background: impl Fn(usize) -> Option<Rgb>, base: Option<Rgb>) -> Option<Option<Rgb>> {
    let mut band = None;
    let mut previous_accent = false;
    let mut from = 0;
    while from < len {
        let color = background(from);
        let mut end = from + 1;
        while end < len && background(end) == color {
            end += 1;
        }
        let accent = end - from < BAND_CELLS;
        if accent {
            // Gaps in an edge row separate controls, even if the controls share a color.
            if color.is_none() || color == base || previous_accent {
                return None;
            }
        } else if band.is_some_and(|band| band != color) {
            return None;
        } else {
            band = Some(color);
        }
        previous_accent = accent;
        from = end;
    }
    band
}

pub fn padding_runs(frame: &Frame, base: Option<Rgb>, mut paint: impl FnMut(GridEdge, Range<usize>, Rgb)) {
    use GridEdge::*;
    let Some(first) = frame.rows.first().filter(|row| !row.is_empty()) else {
        return;
    };
    let rows = frame.rows.len();
    let cols = first.len();
    let top = padding_edge_band(cols, |x| first[x].bg, base).unwrap_or(base);
    let bottom =
        padding_edge_band(cols, |x| frame.rows[rows - 1].get(x).and_then(|cell| cell.bg), base).unwrap_or(base);
    if let Some(color) = top {
        paint(Top, 0..cols, color);
    }
    if let Some(color) = bottom {
        paint(Bottom, 0..cols, color);
    }
    for (edge, x) in [(Left, 0), (Right, cols - 1)] {
        // A full-width bar also covers the side margins beside its first or last row.
        let start = usize::from(top != base);
        let end = rows.saturating_sub(usize::from(bottom != base)).max(start);
        let side = padding_edge_band(
            end - start,
            |y| frame.rows[start + y].get(x).and_then(|cell| cell.bg),
            base,
        )
        .unwrap_or(base);
        if let Some(color) = top.filter(|_| start > 0) {
            paint(edge, 0..start, color);
        }
        if let Some(color) = side.filter(|_| start < end) {
            paint(edge, start..end, color);
        }
        if let Some(color) = bottom.filter(|_| end < rows) {
            paint(edge, end..rows, color);
        }
    }
}

#[cfg(test)]
#[path = "padding_tests.rs"]
mod tests;

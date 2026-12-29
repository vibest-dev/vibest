// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/grid/{mod,paint,shell,pointer}.rs), MIT.
// Changed by vibest: what is drawn and in which order is herdr-app's (src/terminal.rs in
// https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef, Apache-2.0): pictures in three
// layers, the colour of the pixels around the grid, right-to-left rows and its cursors. Nothing blinks.
//! A terminal's screen as it is drawn, and what is over it.

use std::rc::Rc;
use std::sync::Arc;

use rune::{Color, Cursor, Drag, El, LineCap, Phase, Pixels, Shape, Tx, el, icon, row, text};
use rune_kit::Kit;
use vibest_kernel::App;
use vibest_terminal::bidi::{bidi_row, bidi_visual_runs};
use vibest_terminal::padding::{GridEdge, padding_runs};
use vibest_terminal::pointer::Scroll;
use vibest_terminal::session::{Command, Fit, Image, Screen, Scrolled, Status};
use vibest_terminal::vt::{Cell, CursorShape, Frame, Placement};
use vibest_ui::icons;
use vibest_ui::parts::pill;
use vibest_ui::style::{BORDER_LINE, EDGE, INLINE_GAP, RADIUS_MD, SIZE_ICON, SPACING_1, SPACING_2, TEXT_SM};
use vibest_ui::theme::Palette;

use crate::input::Preedit;
use crate::metrics::Metrics;
use crate::rows::{grid_row, line, rgb, width};
use crate::{Pane, Settings, send};

const SCROLLBAR_W: f32 = 8.0;
const THUMB: f32 = 4.0;

/// A picture and where it is; None when it is not here.
type Picture = (Placement, Option<Pixels>);

/// Where a pane of this size has its grid.
#[derive(Clone, Copy, PartialEq)]
pub(crate) struct Layout {
    pub size: (f32, f32),
    pub metrics: Metrics,
    /// The corner of the first cell.
    pub origin: (f32, f32),
    pub fit: Fit,
}

impl Layout {
    pub fn new(size: (f32, f32), metrics: Metrics, padding: (f32, f32)) -> Self {
        let (cell_w, cell_h) = metrics.cell;
        let room = |size: f32, padding: f32, cell: f32| ((size - 2.0 * padding) / cell).floor().max(1.0);
        let cols = room(size.0, padding.0, cell_w).max(2.0);
        let rows = room(size.1, padding.1, cell_h);
        let snap = |points: f32| (points * metrics.scale).round() / metrics.scale;
        Self {
            size,
            metrics,
            // Rows rarely fill the height exactly. What is left goes below, so that panes side by side begin alike.
            origin: (snap(padding.0), snap(padding.1)),
            fit: Fit {
                cols: cols as u16,
                rows: rows as u16,
                cell: metrics.cell,
                scale: metrics.scale,
            },
        }
    }
}

/// The colours of a theme that a terminal's place is drawn in.
#[derive(Clone, Copy)]
pub(crate) struct Colors {
    accent: Color,
    border: Color,
    muted: Color,
    text: Color,
    cursor: Color,
}

impl Colors {
    pub fn new(p: &Palette) -> Self {
        Self {
            accent: p.link,
            border: p.border,
            muted: p.muted_foreground,
            text: p.terminal_foreground,
            cursor: p.terminal_cursor,
        }
    }
}

/// The screen: the background, the grid and all that moves with it. `wrap` gets the grid itself.
pub(crate) fn screen(
    pane: &Pane,
    settings: &Settings,
    layout: &Layout,
    colors: &Colors,
    focused: bool,
    wrap: impl FnOnce(El) -> El,
) -> El {
    let screen = pane.terminal.screen();
    let frame = &screen.frame;
    let metrics = &layout.metrics;
    let (cell_w, cell_h) = metrics.cell;
    let (left, top) = layout.origin;
    let right_to_left = settings.right_to_left;
    let columns = frame.rows.first().map_or(0, |cells| cells.len());
    let (width, height) = (columns as f32 * cell_w, frame.rows.len() as f32 * cell_h);
    let over_the_grid = |shape: Shape| el().absolute(left, top).size(width, height).inert().shape(shape);

    let pictures = pictures(pane, &screen);
    let picture = |(placement, pixels): &Picture| {
        let [x, y, w, h] = placement.pixel_geometry(cell_w, cell_h, metrics.scale);
        let picture = el().absolute(left + x, top + y).size(w, h).inert();
        let Some(pixels) = pixels else {
            let sign = icon(&icons::IMAGE, SIZE_ICON.min(w).min(h)).color(colors.muted);
            return picture.center().child(sign.key("missing-picture"));
        };
        picture.pixels(pixels)
    };
    let over_text = |picture: &&Picture| picture.0.z >= 0 || picture.0.cell_pixels.is_some();

    let mut found = Shape::new();
    for selected in [false, true] {
        for span in frame.search_spans.iter().filter(|span| span.selected == selected) {
            let color = colors.accent.alpha(if selected { 0.55 } else { 0.28 });
            for (from, to) in shown(frame, right_to_left, span.row, span.start, span.end) {
                let (x, w) = (from as f32 * cell_w, (to + 1 - from) as f32 * cell_w);
                found = found.rect([x, f32::from(span.row) * cell_h, w, cell_h], color);
            }
        }
    }
    let mut link = Shape::new();
    for &(row, from, to) in &screen.link {
        let first = frame
            .rows
            .get(usize::from(row))
            .and_then(|cells| cells.get(usize::from(from)));
        let color = first.map_or(colors.text, |cell| rgb(cell.fg));
        for (from, to) in shown(frame, right_to_left, row, from, to) {
            let (x, w) = (from as f32 * cell_w, (to + 1 - from) as f32 * cell_w);
            let y = f32::from(row) * cell_h + metrics.underline;
            link = link.rect([x, y, w, metrics.thick], color);
        }
    }

    let rows = pane.rows.borrow_mut().draw(&frame.rows, metrics, right_to_left);
    let mut grid = rune::grid(columns as u16, cell_w, cell_h, rows).size(width, height);
    if let Some(cursor) = frame.cursor {
        grid = grid.grid_caret(cursor.x, cursor.y);
    }
    el().key("screen")
        // The last picture stays while the pane gets narrower.
        .size(layout.size.0.max(left + width), layout.size.1)
        .fill(rgb(frame.bg).alpha(settings.opacity))
        .cursor(match (screen.link.is_empty(), screen.mouse) {
            (false, _) => Cursor::Pointer,
            (true, true) => Cursor::Default,
            (true, false) => Cursor::Text,
        })
        .instant_changes()
        // ponytail: a picture under the text is under the cells' backgrounds too, since the grid draws both.
        .children(pictures.iter().filter(|picture| !over_text(picture)).map(picture))
        .children(frame.alt_screen.then(|| edges(&screen, layout)))
        .children((!found.is_empty()).then(|| over_the_grid(found)))
        .child(wrap(grid.key("grid").absolute(left, top)))
        .children((!link.is_empty()).then(|| over_the_grid(link)))
        .children(pictures.iter().filter(over_text).map(picture))
        .children(cursor(frame, layout, right_to_left, focused))
        .children(
            screen
                .other_size
                .then(|| hatch(layout, (left + width, top + height), colors)),
        )
}

/// The pictures on the screen, each uploaded once.
fn pictures(pane: &Pane, screen: &Screen) -> Vec<Picture> {
    let mut kept = pane.pictures.borrow_mut();
    let last = std::mem::take(&mut *kept);
    let mut drawn = vec![];
    for (placement, image) in &screen.images {
        let Some(image) = image else {
            drawn.push((placement.clone(), None));
            continue;
        };
        let known = |kept: &[(Arc<Image>, Pixels)]| {
            let same = kept.iter().find(|(known, _)| Arc::ptr_eq(known, image));
            same.map(|(_, pixels)| pixels.clone())
        };
        let pixels = known(&kept).or_else(|| known(&last)).unwrap_or_else(|| {
            // Rune takes the pixels as its own.
            Pixels::from_rgba(image.width, image.height, image.rgba.clone())
        });
        kept.push((image.clone(), pixels.clone()));
        drawn.push((placement.clone(), Some(pixels)));
    }
    drawn
}

/// The columns a stretch of a row is drawn in. A right-to-left row shows its cells in another order.
fn shown(frame: &Frame, right_to_left: bool, row: u16, from: u16, to: u16) -> Vec<(usize, usize)> {
    let cells = frame
        .rows
        .get(usize::from(row))
        .map_or(&[][..], |cells| cells.as_slice());
    let (from, to) = (usize::from(from), usize::from(to).min(cells.len().saturating_sub(1)));
    if cells.is_empty() || from > to {
        return vec![];
    }
    match right_to_left.then(|| bidi_row(cells)).flatten() {
        Some(row) => bidi_visual_runs(&row.map, from, to),
        None => vec![(from, to)],
    }
}

/// The cell a column of a row is drawn in.
pub(crate) fn shown_at(frame: &Frame, right_to_left: bool, (column, row): (u16, u16)) -> (u16, u16) {
    let at = shown(frame, right_to_left, row, column, column);
    (at.first().map_or(column, |(from, _)| *from as u16), row)
}

/// The pixels around the grid of a program that fills the screen.
fn edges(screen: &Screen, layout: &Layout) -> El {
    let frame = &screen.frame;
    let (cell_w, cell_h) = layout.metrics.cell;
    let ((left, top), (right, bottom)) = (layout.origin, layout.size);
    let columns = frame.rows.first().map_or(0, |cells| cells.len());
    let x = |column: usize| left + column as f32 * cell_w;
    let y = |row: usize| top + row as f32 * cell_h;
    let (end_x, end_y) = (x(columns), y(frame.rows.len()));
    // The last picture stays while the pane gets narrower.
    let right = right.max(end_x);
    let mut shape = Shape::new();
    padding_runs(frame, screen.padding, |edge, run, color| {
        let [x0, y0, x1, y1] = match edge {
            GridEdge::Top | GridEdge::Bottom => {
                let x0 = if run.start == 0 { 0.0 } else { x(run.start) };
                let x1 = if run.end == columns { right } else { x(run.end) };
                let (y0, y1) = if edge == GridEdge::Top {
                    (0.0, top)
                } else {
                    (end_y, bottom)
                };
                [x0, y0, x1, y1]
            }
            GridEdge::Left => [0.0, y(run.start), left, y(run.end)],
            GridEdge::Right => [end_x, y(run.start), right, y(run.end)],
        };
        if x0 < x1 && y0 < y1 {
            shape = std::mem::take(&mut shape).rect([x0, y0, x1 - x0, y1 - y0], rgb(color));
        }
    });
    el().absolute(0.0, 0.0).size(right, bottom).inert().shape(shape)
}

fn cursor(frame: &Frame, layout: &Layout, right_to_left: bool, focused: bool) -> Option<El> {
    let cursor = frame.cursor?;
    let (cell_w, cell_h) = layout.metrics.cell;
    let (column, row) = shown_at(frame, right_to_left, (cursor.x, cursor.y));
    let cell = frame.rows.get(usize::from(cursor.y))?.get(usize::from(cursor.x));
    let columns = if cell.is_some_and(|cell| cell.wide) { 2 } else { 1 };
    let color = rgb(cursor.color);
    let width = f32::from(columns) * cell_w;
    let at = el()
        .key("cursor")
        // The caret a reader follows is the grid's.
        .a11y_hidden()
        .absolute(
            layout.origin.0 + f32::from(column) * cell_w,
            layout.origin.1 + f32::from(row) * cell_h,
        )
        .size(width, cell_h)
        .inert();
    Some(match cursor.shape {
        CursorShape::Block if focused => {
            // The character under it is drawn again, in the colour of the background.
            let under = cell.filter(|cell| !cell.text.is_empty()).map(|cell| {
                let under = Cell {
                    text: cell.text.clone(),
                    fg: frame.bg,
                    bold: cell.bold,
                    italic: cell.italic,
                    wide: cell.wide,
                    ..Cell::default()
                };
                let row = grid_row(&[under], &layout.metrics, false);
                rune::grid(columns, cell_w, cell_h, vec![Rc::new(row)])
            });
            at.fill(color).children(under)
        }
        CursorShape::Bar if focused => at.shape(Shape::new().rect([0.0, 0.0, 2.0, cell_h], color)),
        CursorShape::Underline if focused => at.shape(Shape::new().rect([0.0, cell_h - 2.0, width, 2.0], color)),
        _ => at.border(1.0, color),
    })
}

/// Marks the room a terminal does not fill, because another window decides its size.
fn hatch(layout: &Layout, (end_x, end_y): (f32, f32), colors: &Colors) -> El {
    let (width, height) = layout.size;
    let strip = |x: f32, y: f32, w: f32, h: f32| {
        let mut shape = Shape::new();
        // The lines of both strips meet.
        let mut at = x - h - (x + y).rem_euclid(10.0);
        while at < x + w {
            let (from, to) = ([at - x, h], [at - x + h, 0.0]);
            shape = shape.segment(
                from,
                to,
                0.75,
                LineCap::Butt,
                colors.border.alpha(colors.border.a * 0.42),
            );
            at += 10.0;
        }
        el().absolute(x, y).size(w, h).clip_soft(0.0).inert().shape(shape)
    };
    let mut hatch = el().absolute(0.0, 0.0).size(width, height).inert();
    let mut line = Shape::new();
    if end_x < width {
        hatch = hatch.child(strip(end_x, 0.0, width - end_x, end_y.min(height)));
        line = line.rect([end_x, 0.0, 1.0, end_y.min(height)], colors.border);
    }
    if end_y < height {
        hatch = hatch.child(strip(0.0, end_y, width, height - end_y));
        line = line.rect([0.0, end_y, (end_x + 1.0).min(width), 1.0], colors.border);
    }
    hatch.shape(line)
}

/// Where the thumb of the scrollbar starts and how long it is, on a track of this length.
fn thumb(scrolled: Scrolled, track: f32, shortest: f32) -> Option<(f32, f32)> {
    let hidden = scrolled.total.checked_sub(scrolled.len).filter(|hidden| *hidden > 0)?;
    let long = (track * scrolled.len as f32 / scrolled.total as f32).clamp(shortest.min(track), track);
    Some((
        (track - long) * scrolled.offset.min(hidden) as f32 / hidden as f32,
        long,
    ))
}

pub(crate) fn scrollbar_place(layout: &Layout) -> El {
    let track = f32::from(layout.fit.rows) * layout.metrics.cell.1;
    el().key("scrollbar")
        .absolute(layout.size.0 - SCROLLBAR_W, layout.origin.1)
        .size(SCROLLBAR_W, track)
}

pub(crate) fn scrollbar(pane: &Pane, id: &str, settings: &Settings, layout: &Layout, colors: &Colors) -> El {
    let screen = pane.terminal.peek();
    let cell_h = layout.metrics.cell.1;
    let track = f32::from(layout.fit.rows) * cell_h;
    let bar = el().size(SCROLLBAR_W, track);
    let shows = settings.scrollbar && !screen.frame.alt_screen && screen.cols > 4;
    let scrolled = screen.scrolled;
    let Some((top, long)) = thumb(scrolled, track, cell_h).filter(|_| shows) else {
        return bar;
    };
    let id = id.to_owned();
    let hidden = (scrolled.total - scrolled.len) as f32;
    bar.cursor(Cursor::Default)
        .instant_changes()
        .shape(Shape::new().rect([3.5, 0.0, 1.0, track], colors.muted.alpha(0.35)))
        .child(
            el().absolute(2.0, top)
                .size(THUMB, long)
                .radius(THUMB / 2.0)
                .fill(colors.muted),
        )
        .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| {
            if drag.phase == Phase::Down {
                let on_thumb = (top..top + long).contains(&drag.y);
                drag.data = if on_thumb { drag.y - top } else { long / 2.0 };
            }
            if drag.phase != Phase::Up {
                let way = ((drag.y - drag.data) / (track - long).max(1.0)).clamp(0.0, 1.0);
                send(app, &id, Command::Scroll(Scroll::Row((way * hidden).round() as usize)));
            }
            tx.live_only();
        })
}

/// What an input method is composing, from the cursor on: on the terminal's background, so that the cells under it do
/// not show through, and with a caret where the input method has it.
pub(crate) fn preedit(
    preedit: &Preedit,
    screen: &Screen,
    colors: &Colors,
    layout: &Layout,
    (column, row): (u16, u16),
) -> El {
    let metrics = &layout.metrics;
    let (cell_w, cell_h) = metrics.cell;
    let caret = preedit
        .cursor
        .map(|(start, _)| width(preedit.text.get(..start).unwrap_or(&preedit.text), metrics));
    let long = width(&preedit.text, metrics);
    let width = long.max(cell_w) + 1.0;
    let x = f32::from(column) * cell_w;
    let end = f32::from(layout.fit.cols) * cell_w;
    // A long composition stays on screen with its caret.
    let x = if width <= end {
        x.min(end - width)
    } else {
        (end - 2.0 - caret.unwrap_or(width)).min(0.0)
    };
    // Lower than the underline of a cell, which touches the feet of a Chinese character.
    let under = Shape::new().rect([0.0, cell_h - 2.0 * metrics.thick, long, metrics.thick], colors.text);
    el().key("preedit")
        .absolute(layout.origin.0 + x, layout.origin.1 + f32::from(row) * cell_h)
        .size(width, cell_h)
        .fill(rgb(screen.frame.bg))
        .inert()
        .shape(under)
        .child(line(&preedit.text, metrics, colors.text))
        .children(caret.map(|at| el().absolute(at, 0.0).size(1.0, cell_h).fill(colors.cursor)))
}

/// What is said over the screen: that another window decides its size, that the core is gone.
pub(crate) fn notes(id: &str, screen: &Screen, size: (f32, f32), top: f32, p: &Palette, k: &Kit) -> Vec<El> {
    let chip = || {
        let chip = row()
            .items_center()
            .gap(INLINE_GAP)
            .px(SPACING_2)
            .py(SPACING_1)
            .shrink()
            .min_w(0.0)
            .radius(RADIUS_MD);
        chip.fill(p.popover).border(BORDER_LINE, p.border)
    };
    let along = |key: &'static str, y: f32| row().key(key).absolute(0.0, y).w(size.0).px(EDGE);
    let mut notes = vec![];
    if screen.other_size {
        let id = id.to_owned();
        let fit = pill("Click to fit", false).on_press(move |app: &mut App, tx: &mut Tx| {
            send(app, &id, Command::TakeSize);
            tx.focus(crate::key(&id), false);
        });
        let words = text("Terminal size differs from this pane")
            .font(TEXT_SM)
            .color(p.foreground)
            .wrap()
            .shrink()
            .min_w(0.0);
        let chip = chip().child(words).child(fit.build(k).key("fit"));
        notes.push(along("size", top).justify_end().child(chip));
    }
    let said = |said: &str| chip().child(text(said.to_owned()).font(TEXT_SM).color(p.muted_foreground));
    let bottom = size.1 - 34.0;
    match &screen.status {
        Status::Reconnecting => {
            let note = along("status", bottom).justify_end().inert();
            notes.push(note.child(said("Reconnecting to herdr-core…")));
        }
        Status::Ended(_) => {
            let note = along("status", bottom).justify_end().inert();
            notes.push(note.child(said("The program has ended.")));
        }
        // `still` lies over a terminal that is refused.
        Status::Refused(_) | Status::Connecting | Status::Live => {}
    }
    notes.extend(
        screen
            .sending
            .map(|what| along("sending", bottom).inert().child(said(what))),
    );
    notes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_thumb_shows_where_the_screen_is_in_the_history() {
        let at = |offset| {
            let scrolled = Scrolled {
                total: 100,
                offset,
                len: 25,
            };
            thumb(scrolled, 200.0, 20.0)
        };
        assert_eq!([at(0), at(75)], [Some((0.0, 50.0)), Some((150.0, 50.0))]);
        assert_eq!(thumb(Scrolled::default(), 200.0, 20.0), None);
    }
}

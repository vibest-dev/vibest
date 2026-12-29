//! Text-file line comments rendered inside Rune's `CodeEditor`: gutter `+` button, line/gutter fills for selected and
//! commented lines, inline comment cards and editors placed via `CodeEditor::line_room`, and room-aware scroll/line
//! mapping.

use std::collections::HashMap;
use std::ops::{Range, RangeInclusive};

use rune::{Cursor, El, LineFill, TextEdit, TextStyle, Tx, col, icon, row};
use rune_kit::Kit;
use rune_kit::code_editor::{CodeLayoutSnapshot, FoldRange, GutterLineFill};
use rune_kit::line_selection::{LineSelection, Lines};
use vibest_kernel::App;
use vibest_state::comments::{Place, Review};

use super::{CommentActions, CommentBox, comment_card, editor};
use crate::icons;
use crate::style::{
    BORDER_FOCUS, INLINE_GAP_TIGHT, OPACITY_TINT_DARK, OPACITY_TINT_LIGHT, RADIUS_XS, SIZE_ICON, SIZE_ICON_XS,
};
use crate::theme::Palette;

/// Cache key for measured `line_room` heights: `(comment.id, is_editing)`.
pub type RoomKey = (u64, bool);

const EDITOR_ESTIMATE: f32 = 128.0;
const CARD_ESTIMATE: f32 = 76.0;

/// Precomputed UTF-8 byte offsets of each line in a text file, built once per file version so hover, drag, draw, and
/// find queries avoid rescanning the full buffer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LineIndex {
    starts: Vec<usize>,
    len: usize,
    ends_with_newline: bool,
}

impl LineIndex {
    pub fn new(text: &str) -> Self {
        let bytes = text.as_bytes();
        let mut starts = Vec::new();
        if !bytes.is_empty() {
            starts.push(0);
            for (at, &byte) in bytes.iter().enumerate() {
                if byte == b'\n' && at + 1 < bytes.len() {
                    starts.push(at + 1);
                }
            }
        }
        Self {
            starts,
            len: bytes.len(),
            ends_with_newline: bytes.last() == Some(&b'\n'),
        }
    }

    /// Number of non-trailing-empty lines (matching `str::lines().count()`).
    pub fn line_count(&self) -> usize {
        self.starts.len()
    }

    /// Number of gutter rows drawn by `CodeEditor` (matching `'\n'` count + 1).
    pub fn gutter_line_count(&self) -> usize {
        if self.len == 0 {
            1
        } else {
            self.starts.len() + usize::from(self.ends_with_newline)
        }
    }

    /// Starting UTF-8 byte offset of 0-based `line`, or `len` when past the end.
    pub fn line_start(&self, line_0based: usize) -> usize {
        self.starts.get(line_0based).copied().unwrap_or(self.len)
    }

    /// 0-based line index containing UTF-8 `byte`.
    pub fn byte_to_line(&self, byte: usize) -> usize {
        if self.starts.is_empty() {
            return 0;
        }
        self.starts.partition_point(|&start| start <= byte).saturating_sub(1)
    }

    /// Whole lines of the indexed text, by their 1-based inclusive line numbers (including trailing newlines).
    pub fn byte_range(&self, lines: &RangeInclusive<usize>) -> Range<usize> {
        let end_of = |count: usize| {
            if count == 0 {
                0
            } else {
                self.starts.get(count).copied().unwrap_or(self.len)
            }
        };
        end_of(lines.start().saturating_sub(1))..end_of(*lines.end())
    }
}

/// Element key for the `+` comment button shown on 1-based line `line_1based`.
pub fn plus_key(line_1based: usize) -> String {
    format!("code-plus-{line_1based}")
}

/// Whether 0-based `line` is hidden inside any collapsed fold.
pub fn is_line_hidden(folds: &[FoldRange], line: usize) -> bool {
    folds.iter().any(|fold| fold.collapsed && fold.contains_body_line(line))
}

/// Normalized 1-based inclusive line range of an active gutter selection, clamped to `1..=line_count`.
pub fn selected_line_range(selection: &LineSelection<u32>, line_count: usize) -> Option<RangeInclusive<usize>> {
    if line_count == 0 {
        return None;
    }
    let sel = selection.selected()?;
    let lo = (sel.start.min(sel.end) as usize).clamp(1, line_count);
    let hi = (sel.start.max(sel.end) as usize).clamp(1, line_count);
    Some(lo..=hi)
}

/// 1-based `(start, end)` lines spanned by a non-empty `TextEdit` selection, preserving selection direction so `end`
/// is the active focus line where the `+` button sits. Returns `None` when the caret is collapsed.
pub fn lines_of_edit_selection(code: &TextEdit, lines: &LineIndex) -> Option<Lines<u32>> {
    let count = lines.line_count();
    if count == 0 || code.anchor == code.focus {
        return None;
    }
    let bytes = code.text.as_bytes();
    let anchor = code.anchor.min(bytes.len());
    let focus = code.focus.min(bytes.len());
    let probe = |pos: usize, other: usize| {
        if pos > other && pos > 0 && bytes[pos - 1] == b'\n' {
            pos - 1
        } else {
            pos
        }
    };
    let start = (lines.byte_to_line(probe(anchor, focus)) + 1).min(count);
    let end = (lines.byte_to_line(probe(focus, anchor)) + 1).min(count);
    Some(Lines {
        start: u32::try_from(start).unwrap_or(u32::MAX),
        end: u32::try_from(end).unwrap_or(u32::MAX),
    })
}

/// The 1-based inclusive lines that pressing `+` on 0-based `line` comments on: the current gutter selection when
/// `line` lies within it, otherwise that single line.
pub fn comment_range_for(
    selection: &LineSelection<u32>,
    line_0based: usize,
    line_count: usize,
) -> Option<RangeInclusive<usize>> {
    if line_0based >= line_count {
        return None;
    }
    let line = line_0based + 1;
    if let Some(selected) = selected_line_range(selection, line_count)
        && selected.contains(&line)
    {
        return Some(selected);
    }
    Some(line..=line)
}

/// The 0-based source lines that should show a `+` comment button in the gutter (suppressed while dragging).
pub fn plus_lines(hovered: Option<usize>, selection: &LineSelection<u32>, line_count: usize) -> Vec<usize> {
    if line_count == 0 || selection.tracking() {
        return vec![];
    }
    let mut lines = Vec::with_capacity(2);
    if let Some(line) = hovered.filter(|&line| line < line_count) {
        lines.push(line);
    }
    if let Some(sel) = selection.selected() {
        let end = (sel.end as usize).saturating_sub(1);
        if end < line_count && !lines.contains(&end) {
            lines.push(end);
        }
    }
    lines
}

/// The `+` button pinned over a line number in a code/text file, matching Changes' comment button.
pub fn plus_button(line_0based: usize, k: &Kit, p: &Palette, on_press: impl Fn(&mut App, &mut Tx) + 'static) -> El {
    let line_no = line_0based + 1;
    row()
        .key(plus_key(line_no))
        .role("button")
        .label(format!("Comment on line {line_no}"))
        .focusable(true)
        .size(SIZE_ICON, SIZE_ICON)
        .center()
        .radius(RADIUS_XS)
        .fill(p.link)
        .cursor(Cursor::Pointer)
        .child(icon(&icons::PLUS, SIZE_ICON_XS).color(k.c.white))
        .on_press(on_press)
}

/// Code and gutter line fills for saved comments, the active comment in the editor, and any active gutter selection.
pub fn code_fills(
    lines: &LineIndex,
    review: Option<&Review>,
    places: &HashMap<u64, Place>,
    selection: &LineSelection<u32>,
    p: &Palette,
) -> (Vec<LineFill>, Vec<GutterLineFill>) {
    if review.is_none() && selection.selected().is_none() {
        return (vec![], vec![]);
    }
    let line_count = lines.line_count();
    let mut code = vec![];
    let mut gutter = vec![];
    let saved_bg = p.link.alpha(OPACITY_TINT_LIGHT);
    let active_bg = p.link.alpha(OPACITY_TINT_DARK);
    if let Some(review) = review {
        let writing_id = review.writing.as_ref().map(|comment| comment.id);
        for comment in &review.comments {
            if writing_id == Some(comment.id) {
                continue;
            }
            if let Some(range) = places.get(&comment.id).and_then(Place::text_lines) {
                let bytes = lines.byte_range(range);
                code.push(LineFill::new(bytes.start, bytes.end).bg(saved_bg).radius(0.0));
                gutter.push(
                    GutterLineFill::new(range.start().saturating_sub(1), range.end().saturating_sub(1))
                        .bg(saved_bg)
                        .left_bar(BORDER_FOCUS, p.link),
                );
            }
        }
        if let Some(comment) = &review.writing
            && let Some(range) = places.get(&comment.id).and_then(Place::text_lines)
        {
            let bytes = lines.byte_range(range);
            code.push(LineFill::new(bytes.start, bytes.end).bg(active_bg).radius(0.0));
            gutter.push(
                GutterLineFill::new(range.start().saturating_sub(1), range.end().saturating_sub(1))
                    .bg(active_bg)
                    .left_bar(BORDER_FOCUS, p.link)
                    .number_color(p.foreground),
            );
        }
    }
    if let Some(range) = selected_line_range(selection, line_count) {
        let bytes = lines.byte_range(&range);
        code.push(LineFill::new(bytes.start, bytes.end).bg(active_bg).radius(0.0));
        gutter.push(
            GutterLineFill::new(range.start().saturating_sub(1), range.end().saturating_sub(1))
                .bg(active_bg)
                .number_color(p.foreground),
        );
    }
    (code, gutter)
}

/// Whether `review.writing` currently has a visible inline `line_room` in code view.
pub fn is_writing_placed(review: &Review, places: &HashMap<u64, Place>, folds: &[FoldRange]) -> bool {
    let Some(writing) = review.writing.as_ref() else {
        return false;
    };
    let Some(range) = places.get(&writing.id).and_then(Place::text_lines) else {
        return false;
    };
    !is_line_hidden(folds, range.end().saturating_sub(1))
}

fn room_height(heights: &HashMap<RoomKey, f32>, key: RoomKey) -> f32 {
    let default = if key.1 { EDITOR_ESTIMATE } else { CARD_ESTIMATE };
    heights.get(&key).copied().unwrap_or(default)
}

/// Sorted, merged `(0-based source line, total height)` spans for every visible inline comment room in a `CodeEditor`,
/// omitting lines hidden inside collapsed folds.
pub fn visible_room_spans(
    review: Option<&Review>,
    places: &HashMap<u64, Place>,
    folds: &[FoldRange],
    heights: &HashMap<RoomKey, f32>,
) -> Vec<(usize, f32)> {
    let Some(review) = review else {
        return vec![];
    };
    let writing = review.writing.as_ref();
    let mut raw = Vec::new();
    for comment in &review.comments {
        let Some(range) = places.get(&comment.id).and_then(Place::text_lines) else {
            continue;
        };
        let line = range.end().saturating_sub(1);
        if is_line_hidden(folds, line) {
            continue;
        }
        let is_editing = writing.is_some_and(|editing| editing.id == comment.id);
        raw.push((line, room_height(heights, (comment.id, is_editing))));
    }
    if let Some(new) = writing.filter(|new| new.id == 0)
        && let Some(range) = places.get(&0).and_then(Place::text_lines)
    {
        let line = range.end().saturating_sub(1);
        if !is_line_hidden(folds, line) {
            raw.push((line, room_height(heights, (new.id, true))));
        }
    }
    raw.sort_unstable_by_key(|&(line, _)| line);
    let mut merged: Vec<(usize, f32)> = Vec::with_capacity(raw.len());
    for (line, height) in raw {
        if !height.is_finite() || height <= 0.0 {
            continue;
        }
        if let Some(last) = merged.last_mut()
            && last.0 == line
        {
            last.1 += height;
        } else {
            merged.push((line, height));
        }
    }
    merged
}

/// Vertical viewport scroll offset for 0-based `line` positioned `above` points below the top edge, counting visible
/// inline comment rooms above `line` and respecting collapsed folds in `snap`.
pub fn scroll_y_for_line(snap: &CodeLayoutSnapshot, line: usize, above: f32, rooms: &[(usize, f32)]) -> f32 {
    let Some(row) = snap.visual_row_for_line_col(line, 0) else {
        return 0.0;
    };
    let shift: f32 = rooms
        .iter()
        .filter(|&&(r_line, h)| r_line < line && h.is_finite() && h > 0.0 && !snap.folds().is_line_hidden(r_line))
        .map(|&(_, h)| h)
        .sum();
    let offset = if above.is_finite() { above } else { 0.0 };
    (snap.pad_y() + row.y + shift - offset).max(0.0)
}

/// 0-based source line standing at viewport vertical position `scroll_y` (including `snap.pad_y()`), counting visible
/// inline comment rooms and respecting collapsed folds in `snap`. A position inside a room maps to the line above it.
pub fn line_at_scroll_y(snap: &CodeLayoutSnapshot, scroll_y: f32, rooms: &[(usize, f32)]) -> usize {
    let sy = if scroll_y.is_finite() && scroll_y > 0.0 {
        scroll_y
    } else {
        0.0
    };
    let vis_y = (sy - snap.pad_y()).max(0.0);
    let mut shift = 0.0f32;
    for &(r_line, h) in rooms {
        if !h.is_finite() || h <= 0.0 || snap.folds().is_line_hidden(r_line) {
            continue;
        }
        let Some(metrics) = snap.visible_line_for_source(r_line) else {
            continue;
        };
        if metrics.source_line != r_line {
            continue;
        }
        let room_top = metrics.y + metrics.height + shift;
        if vis_y < room_top {
            break;
        }
        if vis_y < room_top + h {
            return r_line;
        }
        shift += h;
    }
    let text_y = (vis_y - shift).max(0.0);
    snap.visual_row_at_y(text_y).map_or(0, |row| row.source_line)
}

/// One inline comment card or editor placed under a 0-based source line of a `CodeEditor`.
pub struct CodeRoom {
    pub line: usize,
    pub height: f32,
    pub el: El,
}

/// Builds all inline comment cards and the inline editor for a `CodeEditor`, returning the rooms and whether the
/// active editor was placed inline (when false, the bottom bar shows it instead).
#[allow(clippy::too_many_arguments)]
pub fn code_rooms(
    review: Option<&Review>,
    places: &HashMap<u64, Place>,
    folds: &[FoldRange],
    state: &CommentBox,
    heights: &HashMap<RoomKey, f32>,
    unwrapped_width: Option<f32>,
    code_font: TextStyle,
    actions: &CommentActions,
    on_height: impl Fn(&mut App, RoomKey, f32, &mut Tx) + Clone + 'static,
    k: &Kit,
) -> (Vec<CodeRoom>, bool) {
    let Some(review) = review else {
        return (vec![], false);
    };
    let writing = review.writing.as_ref();
    let mut rooms = vec![];
    let mut writing_placed = false;
    let wrap = |room_key: RoomKey, inner: El| -> (f32, El) {
        let height = room_height(heights, room_key);
        let on_height = on_height.clone();
        let inner = inner.on_layout_tx(move |app: &mut App, [_, _, _, h], tx: &mut Tx| {
            if h.is_finite() && h > 0.0 {
                let measured = h.ceil() + 2.0 * INLINE_GAP_TIGHT;
                on_height(app, room_key, measured, tx);
            } else {
                tx.live_only();
            }
        });
        let el = match unwrapped_width {
            Some(width) => col()
                .w_full()
                .items_start()
                .py(INLINE_GAP_TIGHT)
                .preserve_focus_on_press(false)
                .child(inner.w(width).sticky_left(0.0)),
            None => col()
                .w_full()
                .py(INLINE_GAP_TIGHT)
                .preserve_focus_on_press(false)
                .child(inner),
        };
        (height, el)
    };

    for comment in &review.comments {
        let Some(place) = places.get(&comment.id) else { continue };
        let Some(range) = place.text_lines() else { continue };
        let line = range.end().saturating_sub(1);
        if is_line_hidden(folds, line) {
            continue;
        }
        if let Some(editing) = writing.filter(|editing| editing.id == comment.id) {
            let (height, el) = wrap(
                (editing.id, true),
                editor(editing, Some(place), &state.words, code_font, None, actions, k),
            );
            rooms.push(CodeRoom { line, height, el });
            writing_placed = true;
        } else {
            let (height, el) = wrap(
                (comment.id, false),
                comment_card(comment, Some(place), false, code_font, actions, k),
            );
            rooms.push(CodeRoom { line, height, el });
        }
    }
    if let Some(new) = writing.filter(|new| new.id == 0)
        && let Some(place) = places.get(&0)
        && let Some(range) = place.text_lines()
    {
        let line = range.end().saturating_sub(1);
        if !is_line_hidden(folds, line) {
            let (height, el) = wrap(
                (0, true),
                editor(new, Some(place), &state.words, code_font, None, actions, k),
            );
            rooms.push(CodeRoom { line, height, el });
            writing_placed = true;
        }
    }
    (rooms, writing_placed)
}

#[cfg(test)]
mod tests;

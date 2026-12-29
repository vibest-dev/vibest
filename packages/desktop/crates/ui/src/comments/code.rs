//! Text-file line comments rendered inside Rune's `CodeEditor`: gutter `+` button, line/gutter fills for selected and
//! commented lines, inline comment cards and editors placed via `CodeEditor::line_room`, and room-aware scroll/line
//! mapping.

use std::collections::HashMap;
use std::ops::{Range, RangeInclusive};

use rune::{Cursor, El, LineFill, TextStyle, Tx, col, icon, row};
use rune_kit::Kit;
use rune_kit::code_editor::{CodeLayoutSnapshot, FoldRange, GutterLineFill};
use rune_kit::line_selection::LineSelection;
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
mod tests {
    use std::rc::Rc;

    use rune::{Cx, Env, Key, KeyEvent, Mods, Runtime, TextEdit, el};
    use rune_kit::code_editor::{CodeEditor, CodeLayoutHandle, GutterEvent, GutterPhase};
    use rune_kit::line_selection::{Column, LineEvent};
    use vibest_kernel::{Builder, Slot};
    use vibest_state::comments::Comment;

    use super::*;
    use crate::style::TEXT_SM;

    fn dummy_actions() -> CommentActions {
        CommentActions {
            edit_words: Rc::new(|_| unreachable!()),
            keep: Rc::new(|_| {}),
            cancel: Rc::new(|_| {}),
            cancel_escape: Rc::new(|_, _| {}),
            edit: Rc::new(|_, _, _| {}),
            remove: Rc::new(|_, _| {}),
            open: Rc::new(|_, _, _| {}),
            toggle_list: Rc::new(|_| {}),
            toggle_agents: Rc::new(|_| {}),
            send: Rc::new(|_| {}),
        }
    }

    #[test]
    fn line_index_matches_line_count_gutter_lines_and_byte_ranges() {
        for sample in ["", "\n", "\n\n", "one", "one\n", "one\ntwo\nthree", "a\r\nb\r\n"] {
            let idx = LineIndex::new(sample);
            assert_eq!(idx.line_count(), sample.lines().count(), "sample={sample:?}");
            assert_eq!(
                idx.gutter_line_count(),
                sample.bytes().filter(|&b| b == b'\n').count() + 1,
                "sample={sample:?}"
            );
        }
        let text = "one\ntwo\nthree\n";
        let idx = LineIndex::new(text);
        assert_eq!(idx.line_count(), 3);
        assert_eq!(idx.gutter_line_count(), 4);
        assert_eq!(idx.line_start(0), 0);
        assert_eq!(idx.line_start(1), 4);
        assert_eq!(idx.line_start(2), 8);
        assert_eq!(idx.line_start(9), text.len());
        assert_eq!(&text[idx.byte_range(&(2..=2))], "two\n");
        assert_eq!(&text[idx.byte_range(&(2..=9))], "two\nthree\n");
        assert_eq!(idx.byte_range(&(9..=9)), text.len()..text.len());
        assert_eq!(idx.byte_to_line(0), 0);
        assert_eq!(idx.byte_to_line(4), 1);
        assert_eq!(idx.byte_to_line(10), 2);
    }

    #[test]
    fn gutter_selection_drives_comment_range_and_plus_button_lines() {
        let mut selection = LineSelection::<u32>::default();
        assert_eq!(comment_range_for(&selection, 4, 7), Some(5..=5));
        assert_eq!(plus_lines(Some(4), &selection, 7), vec![4]);
        assert!(plus_lines(Some(7), &selection, 7).is_empty());

        // Drag from line 5 to line 6: suppressed while dragging, then exposes line 6 and comments on 5..=6.
        let _ = selection.step(
            LineEvent::Press {
                at: 5,
                column: Column::Numbers,
                shift: false,
            },
            |&n| Some(n),
        );
        let _ = selection.step(LineEvent::Move { at: 6 }, |_| None);
        assert!(plus_lines(Some(5), &selection, 7).is_empty());
        let _ = selection.step(LineEvent::Release, |_| None);

        assert_eq!(selected_line_range(&selection, 7), Some(5..=6));
        assert_eq!(comment_range_for(&selection, 4, 7), Some(5..=6));
        assert_eq!(comment_range_for(&selection, 5, 7), Some(5..=6));
        assert_eq!(comment_range_for(&selection, 1, 7), Some(2..=2));
        assert_eq!(plus_lines(Some(1), &selection, 7), vec![1, 5]);
        assert_eq!(plus_lines(Some(5), &selection, 7), vec![5]);
    }

    #[test]
    fn code_rooms_place_cards_and_editors_and_omit_lines_hidden_in_collapsed_folds() {
        let text = "fn main() {\n    one();\n    two();\n}\n";
        let mut comment = Comment::on_text_lines("main.rs".into(), 2..=3, text).unwrap();
        comment.text = "Check both calls.".into();
        let mut review = Review {
            writing: Some(comment),
            ..Review::default()
        };
        review.keep_writing();
        review.writing = Some(Comment::on_text_lines("main.rs".into(), 1..=1, text).unwrap());

        let mut places = HashMap::new();
        for item in review.all() {
            if let Some(place) = item.place_in_text(text, None) {
                places.insert(item.id, place);
            }
        }
        let kit = Kit::neutral(false);
        let state = CommentBox::default();
        let heights = HashMap::new();
        let actions = dummy_actions();

        let (rooms, placed) = code_rooms(
            Some(&review),
            &places,
            &[],
            &state,
            &heights,
            None,
            TEXT_SM,
            &actions,
            |_, _, _, _| {},
            &kit,
        );
        assert!(placed);
        assert_eq!(rooms.len(), 2);
        assert_eq!(rooms[0].line, 2);
        assert_eq!(rooms[1].line, 0);

        // Collapsing lines 0..=2 hides line 2 (saved card) while keeping line 0 (fold header, editor).
        let collapsed = [FoldRange::collapsed(0, 2)];
        let (rooms, placed) = code_rooms(
            Some(&review),
            &places,
            &collapsed,
            &state,
            &heights,
            None,
            TEXT_SM,
            &actions,
            |_, _, _, _| {},
            &kit,
        );
        assert!(placed);
        assert_eq!(rooms.len(), 1);
        assert_eq!(rooms[0].line, 0);

        // Moving the editor onto hidden line 2 reports writing_placed = false so the bottom bar shows it.
        review.writing = Some(Comment::on_text_lines("main.rs".into(), 2..=2, text).unwrap());
        places.insert(0, Place::TextLines(2..=2));
        assert!(!is_writing_placed(&review, &places, &collapsed));
    }

    #[test]
    fn scroll_and_line_conversions_count_visible_rooms_and_ignore_folded_ones() {
        let src = (1..=12).map(|n| format!("line {n}")).collect::<Vec<_>>().join("\n");
        let code = TextEdit::new(&src);
        let kit = Kit::neutral(false);
        let pad_y = 8.0;

        // Two cards on line 1 (1-based line 2) and one card on line 4 (1-based line 5).
        let mut review = Review::default();
        for (id, line) in [(1, 2), (2, 2), (3, 5)] {
            let mut comment = Comment::on_text_lines("a.log".into(), line..=line, &src).unwrap();
            comment.id = id;
            comment.text = format!("note {id}");
            review.comments.push(comment);
        }
        let mut places = HashMap::new();
        for comment in &review.comments {
            places.insert(comment.id, comment.place_in_text(&src, None).unwrap());
        }
        let heights = HashMap::from([((1, false), 60.0), ((2, false), 40.0), ((3, false), 90.0)]);
        let spans = visible_room_spans(Some(&review), &places, &[], &heights);
        assert_eq!(spans, vec![(1, 100.0), (4, 90.0)]);

        let handle = CodeLayoutHandle::new();
        drop(
            CodeEditor::new(&code)
                .padding(8.0, pad_y)
                .layout_handle(&handle)
                .build(&kit),
        );
        let snap = handle.snapshot().unwrap();
        let row7_y = snap.visible_line_for_source(7).unwrap().y;
        let line1 = snap.visible_line_for_source(1).unwrap();

        // Line 7 sits below both rooms (100 + 90 = 190 pt).
        let expected_y = pad_y + row7_y + 190.0;
        assert!((scroll_y_for_line(&snap, 7, 0.0, &spans) - expected_y).abs() < 0.5);
        assert!((scroll_y_for_line(&snap, 7, 120.0, &spans) - (expected_y - 120.0)).abs() < 0.5);
        // Round-trip back from visual scroll_y to 0-based source line.
        assert_eq!(line_at_scroll_y(&snap, expected_y + 1.0, &spans), 7);
        // Landing inside the 100 pt room under line 1 maps back to line 1.
        let inside_room_1 = pad_y + line1.y + line1.height + 50.0;
        assert_eq!(line_at_scroll_y(&snap, inside_room_1, &spans), 1);
        // Landing right after the 100 pt room hits line 2.
        let line_2_y = pad_y + line1.y + line1.height + 100.0 + 1.0;
        assert_eq!(line_at_scroll_y(&snap, line_2_y, &spans), 2);

        // Collapsing lines 0..=2 hides line 1's 100 pt room, leaving only line 4's 90 pt room.
        let collapsed = [FoldRange::collapsed(0, 2)];
        let folded_spans = visible_room_spans(Some(&review), &places, &collapsed, &heights);
        assert_eq!(folded_spans, vec![(4, 90.0)]);
        let folded_handle = CodeLayoutHandle::new();
        drop(
            CodeEditor::new(&code)
                .padding(8.0, pad_y)
                .folds(&collapsed)
                .layout_handle(&folded_handle)
                .build(&kit),
        );
        let folded_snap = folded_handle.snapshot().unwrap();
        let folded_row7_y = folded_snap.visible_line_for_source(7).unwrap().y;
        assert!(folded_row7_y < row7_y);
        let folded_y = pad_y + folded_row7_y + 90.0;
        assert!((scroll_y_for_line(&folded_snap, 7, 0.0, &folded_spans) - folded_y).abs() < 0.5);
        assert_eq!(line_at_scroll_y(&folded_snap, folded_y + 1.0, &folded_spans), 7);
    }

    #[test]
    fn gutter_drag_and_plus_claim_keep_editor_focus_and_text_selection() {
        #[derive(Default)]
        struct TestState {
            code: TextEdit,
            lines: LineIndex,
            hovered: Option<usize>,
            selection: LineSelection<u32>,
            commented: Vec<RangeInclusive<usize>>,
        }
        static STATE: Slot<TestState> = Slot::new();

        fn register(app: &mut Builder) {
            app.slot(&STATE);
        }

        fn claim_gutter(part: &mut El) {
            if part.key_ref() == Some("gutter") {
                *part = std::mem::replace(part, el()).claims_drag_axis(false);
                return;
            }
            for child in &mut part.children {
                claim_gutter(child);
            }
        }

        fn view(app: &App, _: &mut Cx<App>) -> El {
            let k = Kit::neutral(false);
            let p = k.ext::<Palette>();
            let state = &app[&STATE];
            let count = state.lines.line_count();
            let mut ed = CodeEditor::new(&state.code)
                .width(Some(320.0))
                .rows(5)
                .read_only(true)
                .on_edit(|app: &mut App| &mut app[&STATE].code)
                .on_gutter_press(|app: &mut App, ev: GutterEvent, _| {
                    let count = app[&STATE].lines.line_count();
                    if count == 0 || (ev.phase == GutterPhase::Down && ev.line >= count) {
                        return true;
                    }
                    let clamped = GutterEvent {
                        line: ev.line.min(count - 1),
                        anchor_line: ev.anchor_line.min(count - 1),
                        ..ev
                    };
                    let _ = app[&STATE].selection.step(clamped.to_line_event(), |&n| Some(n));
                    false
                })
                .on_line_hover(|app: &mut App, line: Option<usize>, tx: &mut Tx| {
                    let next = line.filter(|&line| line < app[&STATE].lines.line_count());
                    if app[&STATE].hovered != next {
                        app[&STATE].hovered = next;
                    } else {
                        tx.live_only();
                    }
                })
                .on_key(|app: &mut App, event: &KeyEvent, _| {
                    let count = app[&STATE].lines.line_count();
                    let Some(range) = selected_line_range(&app[&STATE].selection, count) else {
                        return false;
                    };
                    match event.key {
                        Key::Enter => {
                            app[&STATE].commented.push(range);
                            app[&STATE].selection = LineSelection::default();
                            true
                        }
                        Key::Escape => {
                            app[&STATE].selection = LineSelection::default();
                            let pos = app[&STATE].code.focus;
                            app[&STATE].code.set_caret(pos);
                            true
                        }
                        _ => false,
                    }
                });
            for line in plus_lines(state.hovered, &state.selection, count) {
                let button = plus_button(line, &k, &p, move |app: &mut App, _| {
                    let count = app[&STATE].lines.line_count();
                    if let Some(range) = comment_range_for(&app[&STATE].selection, line, count) {
                        app[&STATE].commented.push(range);
                    }
                });
                ed = ed.line_button(line, button);
            }
            let mut built = ed.build(&k);
            claim_gutter(&mut built);
            built
        }

        let src = "one\ntwo\nthree\nfour\n";
        let mut app = App::new(&[register]);
        app[&STATE].code = TextEdit::new(src);
        app[&STATE].lines = LineIndex::new(src);

        let mut rt = Runtime::new(app, view, (360.0, 240.0), Env::new(true, 1.0));
        let settle = |rt: &mut Runtime<App>| {
            rt.frame(0.0);
            rt.settle_all();
            rt.frame(1.0 / 60.0);
        };
        settle(&mut rt);

        // Hover line 2 (0-based 1) so code-plus-2 mounts, then drag vertically from code-plus-2 onto line 3.
        let line_h = Kit::neutral(false).ty.mono.line_px();
        let gutter = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("gutter"))
            .unwrap()
            .rect;
        rt.pointer_move(gutter[0] + 10.0, gutter[1] + 8.0 + line_h * 1.5);
        settle(&mut rt);
        let plus2 = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("code-plus-2"))
            .unwrap()
            .rect;
        let start = (plus2[0] + plus2[2] * 0.5, plus2[1] + plus2[3] * 0.5);
        let end = (start.0, start.1 + line_h);
        rt.pointer_down(start.0, start.1);
        rt.frame(1.0 / 60.0);
        rt.pointer_move(end.0, end.1);
        rt.frame(1.0 / 60.0);
        rt.pointer_up(end.0, end.1);
        settle(&mut rt);

        assert!(rt.state[&STATE].commented.is_empty(), "drag must not fire plus click");
        assert!(
            rt.state[&STATE].code.focused,
            "gutter drag must focus editor for Cmd+C / Enter / Escape"
        );
        assert_eq!(rt.state[&STATE].code.selected(), "two\nthree\n");
        assert_eq!(selected_line_range(&rt.state[&STATE].selection, 4), Some(2..=3));

        // Escape clears both line_selection and editor selection.
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: Mods::NONE,
        });
        settle(&mut rt);
        assert_eq!(selected_line_range(&rt.state[&STATE].selection, 4), None);
        assert_eq!(rt.state[&STATE].code.selected(), "");

        // Drag again and press Enter to comment on lines 2..=3 directly from the keyboard.
        rt.pointer_down(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 1.5);
        rt.frame(1.0 / 60.0);
        rt.pointer_move(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 2.5);
        rt.frame(1.0 / 60.0);
        rt.pointer_up(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 2.5);
        settle(&mut rt);
        assert_eq!(rt.state[&STATE].code.selected(), "two\nthree\n");

        rt.key(KeyEvent {
            key: Key::Enter,
            mods: Mods::NONE,
        });
        settle(&mut rt);
        let expected = 2..=3;
        assert_eq!(rt.state[&STATE].commented, [expected]);
    }
}

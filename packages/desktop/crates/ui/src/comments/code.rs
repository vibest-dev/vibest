//! Text-file line comments rendered inside Rune's `CodeEditor`: gutter `+` button, line/gutter fills for selected and
//! commented lines, and inline comment cards and editors placed via `CodeEditor::line_room`.

use std::collections::HashMap;
use std::ops::{Range, RangeInclusive};

use rune::{Cursor, El, LineFill, TextStyle, Tx, col, icon, row};
use rune_kit::Kit;
use rune_kit::code_editor::{FoldRange, GutterLineFill};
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

/// Element key for the `+` comment button shown on 1-based line `line_1based`.
pub fn plus_key(line_1based: usize) -> String {
    format!("code-plus-{line_1based}")
}

/// Whole lines of a text, by their 1-based inclusive line numbers.
pub fn line_byte_range(text: &str, lines: &RangeInclusive<usize>) -> Range<usize> {
    let end_of = |count: usize| text.split_inclusive('\n').take(count).map(str::len).sum();
    end_of(lines.start().saturating_sub(1))..end_of(*lines.end())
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
    text: &str,
    review: Option<&Review>,
    places: &HashMap<u64, Place>,
    selection: &LineSelection<u32>,
    p: &Palette,
) -> (Vec<LineFill>, Vec<GutterLineFill>) {
    let line_count = text.lines().count();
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
                let bytes = line_byte_range(text, range);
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
            let bytes = line_byte_range(text, range);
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
        let bytes = line_byte_range(text, &range);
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
    let wrap = |room_key: RoomKey, default_h: f32, inner: El| -> (f32, El) {
        let height = heights.get(&room_key).copied().unwrap_or(default_h);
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
                EDITOR_ESTIMATE,
                editor(editing, Some(place), &state.words, code_font, None, actions, k),
            );
            rooms.push(CodeRoom { line, height, el });
            writing_placed = true;
        } else {
            let (height, el) = wrap(
                (comment.id, false),
                CARD_ESTIMATE,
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
                EDITOR_ESTIMATE,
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

    use rune_kit::line_selection::{Column, LineEvent};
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
}

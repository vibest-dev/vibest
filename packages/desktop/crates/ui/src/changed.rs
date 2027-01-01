//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/status.rs and changes/mod.rs at c1ba40413;
//! changed: Rune's elements.
//!
//! A changed file: the letter and the colour of its state, its line counts, and the text of code. And the mark of a pull
//! request.

use rune::{Color, Drag, DragHandler, El, Family, Phase, Picked, TextStyle, Tx, el, icon, row, text};
use rune_kit::diff::{DiffLine, DiffRowKind, DiffRowMeta, DiffState, DiffView, LineRange, LineRef, Side};
use rune_kit::{Kit, ScrollBarStyle};
use vibest_kernel::App;
use vibest_state::changes::FileStatus;
use vibest_state::pulls::PullState;

use crate::icons;
use crate::look::or_mono;
use crate::style::{
    BORDER_LINE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, SIZE_ICON_SM, TEXT_SM_MONO, TEXT_XS, TEXT_XS_MEDIUM,
};
use crate::theme::Palette;

/// How far Rune insets the comment button from the right edge of the line numbers.
const PLUS_INSET: f32 = 10.0;
/// Rune's combined left and right padding around a diff code cell (12 + 24).
const CODE_PAD_X: f32 = 36.0;

/// Only what came and what went has a colour: most files are modified.
pub fn status_color(status: FileStatus, p: &Palette) -> Color {
    match status {
        FileStatus::Added => p.done,
        FileStatus::Modified => p.muted_foreground,
        FileStatus::Deleted | FileStatus::Conflicted => p.destructive_foreground,
    }
}

pub fn status_letter(status: FileStatus, p: &Palette) -> El {
    let letter = match status {
        FileStatus::Added => "A",
        FileStatus::Modified => "M",
        FileStatus::Deleted => "D",
        FileStatus::Conflicted => "U",
    };
    text(letter).font(TEXT_XS_MEDIUM).color(status_color(status, p))
}

/// The line over the changes of a file, in Changes and on the page of a pull request: what became of the file and its path.
/// `fold` stands before them, and what the caller adds at the end.
pub fn file_head(fold: Option<El>, (state, tone): (&str, Color), path: El, p: &Palette) -> El {
    row()
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .children(fold)
        .child(text(state).font(TEXT_XS).color(tone))
        .child(path.truncate_head().grow(1.0).shrink().min_w(0.0))
}

/// "+3" and "−1"; a file without either shows neither.
pub fn line_counts(add: u64, del: u64, p: &Palette) -> impl Iterator<Item = El> {
    line_count_words(add, del, p).map(|(words, color)| text(words).font(TEXT_XS).color(color))
}

/// What `line_counts` says, in TEXT_XS, for a place that measures it first.
pub fn line_count_words(add: u64, del: u64, p: &Palette) -> impl Iterator<Item = (String, Color)> {
    let added = (add > 0).then(|| (format!("+{add}"), status_color(FileStatus::Added, p)));
    let removed = (del > 0).then(|| (format!("−{del}"), status_color(FileStatus::Deleted, p)));
    added.into_iter().chain(removed)
}

/// The colour of the state of a pull request. The purple of a merged one is nowhere else, so it has no name in DESIGN.md.
pub fn pull_color(state: PullState, p: &Palette) -> Color {
    match state {
        PullState::Open => p.done,
        PullState::Draft => p.muted_foreground,
        PullState::Merged => p.ansi[5],
        PullState::Closed => p.destructive_foreground,
    }
}

/// The state of a pull request as an icon in a list.
pub fn pull_icon(state: PullState, p: &Palette) -> El {
    pull_icon_sized(state, SIZE_ICON_SM, p)
}

/// The state of a pull request as an icon at a given size (e.g. `BADGE_ICON` inside a badge).
pub fn pull_icon_sized(state: PullState, size: f32, p: &Palette) -> El {
    let glyph = match state {
        PullState::Open => &icons::PULL_REQUEST,
        PullState::Draft => &icons::PULL_REQUEST_DRAFT,
        PullState::Merged => &icons::GIT_MERGE,
        PullState::Closed => &icons::PULL_REQUEST_CLOSED,
    };
    icon(glyph, size).color(pull_color(state, p))
}

/// The text of a file and of its changes: the terminal's font, as large as the person has it there.
pub fn code_font(family: &str, size: f32) -> TextStyle {
    let family = Family::try_intern(&or_mono(family)).unwrap_or(Family::Mono);
    let lines = TEXT_SM_MONO.line_height / TEXT_SM_MONO.size;
    TextStyle::new(size, TEXT_SM_MONO.weight)
        .family(family)
        .lh((size * lines).round())
}

/// Leave at least as much space for the code as for the line numbers. Below that, keep the scroll bar visible.
pub fn diff_view(
    app: &App,
    k: &Kit,
    get: impl Fn(&App) -> &DiffState + Send + Sync + 'static,
    edit: impl Fn(&mut App) -> &mut DiffState + Copy + Send + Sync + 'static,
    setup: impl FnOnce(DiffView<App>) -> DiffView<App>,
) -> El {
    let state = get(app);
    let view = setup(DiffView::new(get, edit).focusable(true));
    let plus_room = k.text_size(16.0) + INLINE_GAP_TIGHT;
    let minimum = 2.0 * (view.annotation_gutter_w(state, 0) + plus_room);
    let wraps = state.wrap();
    let view = view.decorate_row(move |_, meta, mut row| {
        match meta.kind {
            DiffRowKind::Line => {
                fit_line(&mut row, meta, plus_room, wraps);
                select_by_numbers(&mut row, edit);
            }
            DiffRowKind::Gap(_) if wraps => {
                row.expand_memo();
                if let Some(inner) = row
                    .children
                    .iter_mut()
                    .find(|child| child.key.as_deref() == Some("inner"))
                {
                    inner.children.retain(|child| child.key.as_deref() != Some("header"));
                }
                row = row.clip_x();
            }
            _ => {}
        }
        row.data(meta)
    });
    let view = match wraps {
        true => view.scroll_bar(true),
        false => view.scroll_bar_styled(ScrollBarStyle::from_kit(k).always_visible()),
    };
    view.build(app, k).on_layout(move |app: &mut App, [_, _, width, _]| {
        edit(app).set_wrap(width >= minimum);
    })
}

/// A drag along the line numbers selects up to the line under the pointer. Rune counts every line as one row high, also one
/// that wraps or has a comment below it.
fn select_by_numbers(line: &mut El, edit: impl Fn(&mut App) -> &mut DiffState + Copy + Send + Sync + 'static) {
    line.expand_memo();
    for part in &mut line.children {
        let side = match part.key.as_deref() {
            Some("line" | "gutter") => {
                select_by_numbers(part, edit);
                continue;
            }
            Some("no") => Side::Old,
            Some("nn") => Side::New,
            _ => continue,
        };
        let follow = DragHandler::new(move |_: &mut App, drag: &mut Drag, tx: &mut Tx| {
            // Letting go counts too: the wheel may have brought another line under a pointer that rests.
            if drag.phase == Phase::Down || drag.cancelled() {
                return;
            }
            let ([x, y], is_up) = (drag.window_point(), drag.dy < 0.0);
            // On the numbers, however far to the side the pointer is.
            tx.element_at(x - drag.dx, y, move |app: &mut App, under: Option<Picked>, _| {
                let state = edit(app);
                let under = under.and_then(|under| under.data::<DiffRowMeta>().copied());
                if let Some(row) = under.or_else(|| last_in_sight(state, is_up)) {
                    select_to(state, row, side);
                }
            });
        });
        *part = std::mem::replace(part, el()).chain_on_drag_handler(follow);
    }
}

/// The line nearest to a pointer that is above the lines, or below them.
fn last_in_sight(state: &DiffState, is_up: bool) -> Option<DiffRowMeta> {
    let rows = state.visible_rows().filter_map(|row| state.row_meta(row));
    let mut lines = rows.filter(|row| row.kind == DiffRowKind::Line);
    if is_up { lines.next() } else { lines.next_back() }
}

fn select_to(state: &mut DiffState, row: DiffRowMeta, side: Side) {
    let old = row.old_line.map(|line| LineRef::new(Side::Old, line));
    let new = row.new_line.map(|line| LineRef::new(Side::New, line));
    let end = if side == Side::Old { old.or(new) } else { new.or(old) };
    let (Some(selected), Some(end)) = (state.selection(), end) else {
        return;
    };
    if selected.file == row.file && selected.end != end {
        state.set_selection(Some(LineRange { end, ..selected }));
        state.set_cursor(Some(DiffLine {
            file: row.file,
            at: end,
        }));
    }
}

/// DiffView caches each visible line and puts a line with comments next to its notes in an extra row.
fn fit_line(line: &mut El, meta: DiffRowMeta, plus_room: f32, wraps: bool) {
    line.expand_memo();
    for part in &mut line.children {
        match part.key.as_deref() {
            Some("line") => fit_line(part, meta, plus_room, wraps),
            Some("gutter") => {
                part.set_pr(plus_room);
                if let Some(plus) = part
                    .children
                    .iter_mut()
                    .find(|child| child.key.as_deref() == Some("plus"))
                {
                    plus.set_ml(PLUS_INSET);
                    if let Some(number) = meta.new_line.or(meta.old_line) {
                        plus.set_label(format!("Comment on line {number}"));
                    }
                }
            }
            Some("code") => {
                part.set_pl(INLINE_GAP);
                if wraps {
                    if let Some(code) = part
                        .children
                        .iter_mut()
                        .find(|child| child.key.as_deref() == Some("text"))
                    {
                        *code = std::mem::replace(code, el()).wrap_anywhere();
                        // Rune cached the text shape before the row decorator changed its wrapping.
                        if let Some(text) = &mut code.text {
                            text.clear_shape();
                        }
                    }
                } else {
                    part.set_pr((CODE_PAD_X - plus_room - INLINE_GAP).max(INLINE_GAP));
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use rune::{Cx, col};
    use rune_kit::Kit;
    use rune_kit::diff::{DiffLine, DiffState, LineRef, Side, parse};
    use vibest_kernel::testing::Window;
    use vibest_kernel::{App, Builder, Slot};

    use super::*;

    #[test]
    fn diff_margin_plus_names_its_line_for_screen_readers() {
        static DIFF: Slot<DiffState> = Slot::new();
        fn register(app: &mut Builder) {
            app.slot(&DIFF);
        }
        fn view(app: &App, _: &mut Cx<App>) -> El {
            let k = Kit::neutral(false);
            col().w_full().h_full().child(diff_view(
                app,
                &k,
                |app| &app[&DIFF],
                |app| &mut app[&DIFF],
                |view| view.on_comment(|_: &mut App, _, _| {}),
            ))
        }

        let patch = "diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n";
        let mut app = App::new(&[register]);
        app[&DIFF].set_files(parse(patch));
        app[&DIFF].set_cursor(Some(DiffLine {
            file: 0,
            at: LineRef::new(Side::New, 2),
        }));

        let mut rt = Window::new(app, view, (640.0, 320.0));
        rt.settle();

        let plus_el = |row: &str| {
            let suffix = format!("/{row}/gutter/plus");
            rt.elements()
                .into_iter()
                .find(|el| !el.exiting && el.path.ends_with(&suffix))
                .expect("margin plus element")
        };
        assert_eq!(plus_el("df0.c1").label.as_deref(), Some("Comment on line 1"));
        assert_eq!(plus_el("df0.o2").label.as_deref(), Some("Comment on line 2"));

        let cursor_plus = plus_el("df0.n2");
        assert_eq!(cursor_plus.role, "button");
        assert_eq!(cursor_plus.label.as_deref(), Some("Comment on line 2"));
    }

    #[test]
    fn gap_hunk_header_hides_while_wrapping_and_stays_when_unwrapped() {
        static DIFF: Slot<DiffState> = Slot::new();
        fn register(app: &mut Builder) {
            app.slot(&DIFF);
        }
        fn view(app: &App, _: &mut Cx<App>) -> El {
            let k = Kit::neutral(false);
            col().w_full().h_full().child(diff_view(
                app,
                &k,
                |app| &app[&DIFF],
                |app| &mut app[&DIFF],
                |view| view,
            ))
        }

        let patch = "diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs\n@@ -4,2 +4,2 @@\n keep\n-old\n+new\n";
        let mut app = App::new(&[register]);
        app[&DIFF].set_files(parse(patch));

        let mut rt = Window::new(app, view, (640.0, 320.0));
        rt.settle();
        rt.settle();
        assert!(rt.has_text("3 unchanged lines"));
        assert!(!rt.has_text("@@ -4"));

        rt.set_viewport((100.0, 320.0), 1.0);
        rt.settle();
        rt.settle();
        assert!(rt.has_text("3 unchanged lines"));
        assert!(rt.has_text("@@ -4"));
    }
}

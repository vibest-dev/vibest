//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/status.rs and changes/mod.rs at c1ba40413;
//! changed: Rune's elements.
//!
//! A changed file: the letter and the colour of its state, its line counts, and the text of code. And the mark of a pull
//! request.

use rune::{Color, El, Family, TextStyle, el, icon, row, text};
use rune_kit::diff::{DiffRowKind, DiffState, DiffView};
use rune_kit::{Kit, ScrollBarStyle};
use vibest_kernel::App;
use vibest_state::changes::FileStatus;
use vibest_state::pulls::PullState;

use crate::icons;
use crate::style::{BORDER_LINE, INLINE_GAP, LIST_ROW_HEIGHT, SIZE_ICON_SM, TEXT_SM_MONO, TEXT_XS, TEXT_XS_MEDIUM};
use crate::theme::Palette;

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

/// The state of a pull request as an icon.
pub fn pull_icon(state: PullState, p: &Palette) -> El {
    let glyph = match state {
        PullState::Open => &icons::PULL_REQUEST,
        PullState::Draft => &icons::PULL_REQUEST_DRAFT,
        PullState::Merged => &icons::GIT_MERGE,
        PullState::Closed => &icons::PULL_REQUEST_CLOSED,
    };
    icon(glyph, SIZE_ICON_SM).color(pull_color(state, p))
}

/// The text of a file and of its changes: the terminal's font, as large as the person has it there.
pub fn code_font(family: &str, size: f32) -> TextStyle {
    let family = Family::try_intern(family).unwrap_or(Family::Mono);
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
    let minimum = 2.0 * view.annotation_gutter_w(state, 0);
    let view = if state.wrap() {
        // Rune places the 16-point comment button ten points inside the gutter, over the code's left inset.
        let overhang = (k.text_size(16.0) - 10.0).max(0.0);
        view.scroll_bar(true).decorate_row(move |_, meta, mut row| {
            match meta.kind {
                DiffRowKind::Line => fit_line(&mut row, overhang),
                // The hunk header after the expand buttons stays on one line.
                DiffRowKind::Gap(_) => {
                    row.expand_memo();
                    return row.clip_x();
                }
                _ => {}
            }
            row
        })
    } else {
        view.scroll_bar_styled(ScrollBarStyle::from_kit(k).always_visible())
    };
    view.build(app, k).on_layout(move |app: &mut App, [_, _, width, _]| {
        edit(app).set_wrap(width >= minimum);
    })
}

/// DiffView caches each visible line and puts a line with comments next to its notes in an extra row.
fn fit_line(line: &mut El, overhang: f32) {
    line.expand_memo();
    for part in &mut line.children {
        match part.key.as_deref() {
            Some("line") => fit_line(part, overhang),
            Some("gutter") => {
                part.set_pr(overhang);
            }
            Some("code") => {
                part.set_pl((12.0 - overhang).max(0.0));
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
            }
            _ => {}
        }
    }
}

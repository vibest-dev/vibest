//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/status.rs and changes/mod.rs at c1ba40413;
//! changed: Rune's elements.
//!
//! A changed file: the letter and the colour of its state, its line counts, and the text of code. And the mark of a pull
//! request.

use rune::{Color, El, Family, TextStyle, icon, text};
use vibest_state::changes::FileStatus;
use vibest_state::model::ThemeColor;
use vibest_state::pulls::PullState;

use crate::icons;
use crate::parts::themed;
use crate::style::{INLINE_ICON, META, TERMINAL};
use crate::theme::Palette;

const LETTER: TextStyle = TextStyle::new(12.0, 600.0).lh(16.0);

pub fn status_color(status: FileStatus, p: &Palette) -> Color {
    let tone = match status {
        FileStatus::Added => ThemeColor::Ansi2,
        FileStatus::Modified if p.background.luminance() > p.foreground.luminance() => {
            return p.ansi[3].mix(p.foreground, 0.55);
        }
        FileStatus::Modified => ThemeColor::Ansi3,
        FileStatus::Deleted | FileStatus::Conflicted => ThemeColor::Ansi1,
    };
    themed(tone, p)
}

pub fn status_letter(status: FileStatus, p: &Palette) -> El {
    let letter = match status {
        FileStatus::Added => "A",
        FileStatus::Modified => "M",
        FileStatus::Deleted => "D",
        FileStatus::Conflicted => "U",
    };
    text(letter).font(LETTER).color(status_color(status, p))
}

/// "+3" and "−1"; a file without either shows neither.
pub fn line_counts(add: u64, del: u64, p: &Palette) -> impl Iterator<Item = El> {
    line_count_words(add, del, p).map(|(words, color)| text(words).font(META).color(color))
}

/// What `line_counts` says, in META, for a place that measures it first.
pub fn line_count_words(add: u64, del: u64, p: &Palette) -> impl Iterator<Item = (String, Color)> {
    let added = (add > 0).then(|| (format!("+{add}"), status_color(FileStatus::Added, p)));
    let removed = (del > 0).then(|| (format!("−{del}"), status_color(FileStatus::Deleted, p)));
    added.into_iter().chain(removed)
}

/// The state of a pull request as an icon.
pub fn pull_icon(state: PullState, p: &Palette) -> El {
    let glyph = match state {
        PullState::Open => &icons::PULL_REQUEST,
        PullState::Draft => &icons::PULL_REQUEST_DRAFT,
        PullState::Merged => &icons::GIT_MERGE,
        PullState::Closed => &icons::PULL_REQUEST_CLOSED,
    };
    icon(glyph, INLINE_ICON).color(themed(state.color(), p))
}

/// The text of a file and of its changes: the terminal's font, as large as the person has it there.
pub fn code_font(family: &str, size: f32) -> TextStyle {
    let family = Family::try_intern(family).unwrap_or(Family::Mono);
    let lines = TERMINAL.line_height / TERMINAL.size;
    TextStyle::new(size, TERMINAL.weight)
        .family(family)
        .lh((size * lines).round())
}

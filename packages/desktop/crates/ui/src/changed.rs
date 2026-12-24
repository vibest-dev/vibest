//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/status.rs and changes/mod.rs at c1ba40413;
//! changed: Rune's elements.
//!
//! A changed file: the letter and the colour of its state, its line counts, and the text of code.

use rune::{Color, El, Family, TextStyle, text};
use vibest_state::changes::FileStatus;
use vibest_state::model::ThemeColor;

use crate::parts::themed;
use crate::style::{META, TERMINAL};
use crate::theme::Palette;

const LETTER: TextStyle = TextStyle::new(12.0, 600.0).lh(16.0);

pub fn status_color(status: FileStatus, p: &Palette) -> Color {
    let tone = match status {
        FileStatus::Added => ThemeColor::Ansi2,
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
    let count = |words: String, status| text(words).font(META).color(status_color(status, p));
    let added = (add > 0).then(|| count(format!("+{add}"), FileStatus::Added));
    let removed = (del > 0).then(|| count(format!("−{del}"), FileStatus::Deleted));
    added.into_iter().chain(removed)
}

/// The text of a file and of its changes: the terminal's font, as large as the person has it there.
pub fn code_font(family: &str, size: f32) -> TextStyle {
    let family = Family::try_intern(family).unwrap_or(Family::Mono);
    let lines = TERMINAL.line_height / TERMINAL.size;
    TextStyle::new(size, TERMINAL.weight)
        .family(family)
        .lh((size * lines).round())
}

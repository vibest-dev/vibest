//! The state of a changed file: its letter and its colour.

use gpui_kit::{App, FontWeight, Hsla, IntoElement, ParentElement as _, Styled as _, div};
use vibest_state::changes::FileStatus;
use vibest_state::model::ThemeColor;

use crate::style::{META, palette, scaled, themed};

pub fn status_color(status: FileStatus, cx: &App) -> Hsla {
    let tone = match status {
        FileStatus::Added => ThemeColor::Ansi2,
        FileStatus::Modified => ThemeColor::Ansi3,
        FileStatus::Deleted | FileStatus::Conflicted => ThemeColor::Ansi1,
    };
    themed(tone, palette(cx))
}

pub fn status_letter(status: FileStatus, cx: &App) -> impl IntoElement + use<> {
    let letter = match status {
        FileStatus::Added => "A",
        FileStatus::Modified => "M",
        FileStatus::Deleted => "D",
        FileStatus::Conflicted => "U",
    };
    div()
        .flex_none()
        .text_size(scaled(META))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(status_color(status, cx))
        .child(letter)
}

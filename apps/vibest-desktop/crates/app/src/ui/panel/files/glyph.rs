//! The small sign of a file, by its name, and the letter git gives it.

use gpui_kit::component::h_flex;
use gpui_kit::{AnyElement, App, FontWeight, Hsla, IntoElement, ParentElement, Styled, div, px};
use vibest_state::changes::FileStatus;
use vibest_state::file_meta::{FileVisualKind, file_visual};
use vibest_state::model::ThemeColor;

use crate::style::{INLINE_ICON, META, RADIUS_SMALL, color, palette};
use crate::ui::parts::icon;

pub fn theme_color(tone: ThemeColor, cx: &App) -> Hsla {
    let p = palette(cx);
    color(match tone {
        ThemeColor::Ansi1 => p.ansi[1],
        ThemeColor::Ansi2 => p.ansi[2],
        ThemeColor::Ansi3 => p.ansi[3],
        ThemeColor::Ansi4 => p.ansi[4],
        ThemeColor::Ansi5 => p.ansi[5],
        ThemeColor::Ansi6 => p.ansi[6],
        ThemeColor::Muted => p.muted,
    })
}

/// A file in a row of a list or a tree.
pub fn file_glyph(path: &str, cx: &App) -> AnyElement {
    let visual = file_visual(path);
    let sign = match (visual.kind, visual.badge) {
        (FileVisualKind::File, _) => {
            return icon("mods/files/file.svg", INLINE_ICON)
                .text_color(theme_color(visual.color, cx))
                .into_any_element();
        }
        (_, Some("CFG")) => "≡",
        (_, sign) => sign.unwrap_or("▧"),
    };
    h_flex()
        .w(px(INLINE_ICON))
        .flex_none()
        .justify_center()
        .text_size(px(META))
        .font_weight(FontWeight::MEDIUM)
        .text_color(theme_color(visual.color, cx))
        .child(sign)
        .into_any_element()
}

/// A file with room around it: a tinted label such as RS.
pub fn file_badge(path: &str, cx: &App) -> AnyElement {
    let visual = file_visual(path);
    let tone = theme_color(visual.color, cx);
    let badge = h_flex().h(px(20.)).flex_none().justify_center();
    let label = match (visual.kind, visual.badge) {
        (FileVisualKind::File, _) => {
            return badge
                .w(px(28.))
                .child(icon("mods/files/file.svg", INLINE_ICON).text_color(tone))
                .into_any_element();
        }
        (_, label) => label.unwrap_or("IMG"),
    };
    badge
        .min_w(px(28.))
        .px(px(3.))
        .rounded(px(RADIUS_SMALL))
        .bg(tone.alpha(0.12))
        .text_color(tone)
        .text_size(px(META))
        .font_weight(FontWeight::BOLD)
        .child(label)
        .into_any_element()
}

pub fn status_color(status: FileStatus, cx: &App) -> Hsla {
    theme_color(
        match status {
            FileStatus::Added => ThemeColor::Ansi2,
            FileStatus::Modified => ThemeColor::Ansi3,
            FileStatus::Deleted | FileStatus::Conflicted => ThemeColor::Ansi1,
        },
        cx,
    )
}

/// The letter of a changed file.
pub fn status_letter(status: FileStatus, cx: &App) -> impl IntoElement + use<> {
    let letter = match status {
        FileStatus::Added => "A",
        FileStatus::Modified => "M",
        FileStatus::Deleted => "D",
        FileStatus::Conflicted => "U",
    };
    div()
        .flex_none()
        .text_size(px(META))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(status_color(status, cx))
        .child(letter)
}

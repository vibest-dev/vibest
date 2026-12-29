//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/empty.rs at c1ba40413; changed: Rune's
//! elements.
//!
//! The Files page without an open file: what is changed in the folder.

use rune::{El, ScrollSpec, col, icon, row, text};
use rune_kit::{Button, ButtonVariant, Kit};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::model::locale_compare;
use vibest_ui::changed::status_letter;
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::parts::{empty_state, faded, file_glyph, file_words, list_row};
use vibest_ui::style::{EDGE, INLINE_GAP, LIST_ROW_PADDING, SIZE_ICON, TEXT_SM_MEDIUM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::{Files, open_file};

/// How many changed files are listed.
const CHANGED: usize = 60;

fn changed_in(
    files: &Files,
) -> Option<(
    &vibest_client::folder::Folder,
    Vec<(&str, vibest_state::changes::FileStatus)>,
)> {
    let folder = files.page.folder()?;
    let (root, marks) = (folder.root(), folder.marks());
    let inside = format!("{}/", root.cwd.as_deref().unwrap_or_default().trim_end_matches('/'));
    let changed = marks
        .marks
        .iter()
        .filter_map(|(path, status)| Some((path.strip_prefix(&inside)?, *status)))
        .collect();
    Some((folder, changed))
}

pub fn has_changes(files: &Files) -> bool {
    changed_in(files).is_some_and(|(_, changed)| !changed.is_empty())
}

pub fn view(files: &Files, k: &Kit, p: &Palette) -> El {
    let Some((folder, mut changed)) = changed_in(files) else {
        return col();
    };
    let (root, marks) = (folder.root(), folder.marks());
    if changed.is_empty() {
        return empty_state("No file open", "Pick or filter a file on the right", p);
    }
    changed.sort_by(|(a, _), (b, _)| locale_compare(a, b));
    let total = match marks.more {
        0 => changed.len().to_string(),
        _ => format!("{}+", changed.len()),
    };
    let rows = changed.iter().take(CHANGED).map(|(path, status)| {
        let file = root.file(path);
        draggable(list_row(false, p), file.clone())
            .key(format!("changed-{path}"))
            .label(*path)
            .focusable(true)
            .child(file_glyph(path, p))
            .children(file_words(path, p))
            .child(status_letter(*status, p))
            .on_press(move |app: &mut App| open_file(app, file.clone()))
    });
    let title = row()
        .shrink()
        .min_w(0.)
        .gap(INLINE_GAP)
        .center_y()
        .child(icon(&icons::GIT_COMPARE, SIZE_ICON).color(p.muted_foreground))
        .child(
            text(format!("Uncommitted changes ({total})"))
                .font(TEXT_SM_MEDIUM)
                .color(p.foreground)
                .wrap()
                .shrink(),
        );
    let diff = Button::new("Open diff")
        .variant(ButtonVariant::Ghost)
        .skin_with(faded)
        .on_press(|app: &mut App| app[&STORE].show_changes())
        .build(k)
        .key("files-empty-open-changes");
    let shown = changed.len().min(CHANGED);
    let more = (shown < changed.len() || marks.more > 0).then(|| {
        let words = format!("Showing {shown} of {total}; Open diff shows them all");
        let words = text(words).font(TEXT_XS).color(p.muted_foreground);
        row().px(LIST_ROW_PADDING).child(words.wrap().shrink())
    });
    let page = col()
        .key("files-empty-changed")
        .w_full()
        .h_full()
        .padding(EDGE)
        .gap(INLINE_GAP)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(
            row()
                .w_full()
                .pl(LIST_ROW_PADDING)
                .justify_between()
                .flex_wrap()
                .gap(INLINE_GAP)
                .child(title)
                .child(diff),
        )
        .child(
            col()
                .label("Changed files")
                .role("list")
                .focus_group()
                .w_full()
                .children(rows),
        )
        .children(more);
    k.scroll_bar(page)
}

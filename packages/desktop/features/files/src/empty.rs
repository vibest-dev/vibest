//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/empty.rs at c1ba40413; changed: Rune's
//! elements.
//!
//! The Files page without an open file: what is changed in the folder.

use rune::{El, ScrollSpec, col, icon, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::model::locale_compare;
use vibest_state::panel_tabs::file_name;
use vibest_ui::changed::status_letter;
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::parts::{empty_state, faded, file_glyph, ringed};
use vibest_ui::style::{
    EDGE, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_PADDING, LIST_ROW_ROUNDED, SIZE_ICON, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::{Files, open_file};

/// How many changed files are listed.
const CHANGED: usize = 60;

pub fn view(files: &Files, k: &Kit, p: &Palette) -> El {
    let Some(folder) = files.page.folder() else {
        return col();
    };
    let (root, marks) = (folder.root(), folder.marks());
    let inside = format!("{}/", root.cwd.as_deref().unwrap_or_default().trim_end_matches('/'));
    let changed = marks.marks.iter();
    let mut changed: Vec<_> = changed
        .filter_map(|(path, status)| Some((path.strip_prefix(&inside)?, *status)))
        .collect();
    if changed.is_empty() {
        return empty_state("No file open", "Pick or filter a file on the right", p);
    }
    changed.sort_by(|(a, _), (b, _)| locale_compare(a, b));
    let total = match marks.more {
        0 => changed.len().to_string(),
        _ => format!("{}+", changed.len()),
    };
    let rows = changed.iter().take(CHANGED).map(|(path, status)| {
        let (parent, _) = path.rsplit_once('/').unwrap_or_default();
        let file = root.file(path);
        draggable(ringed(row(), p), file.clone())
            .key(format!("changed-{path}"))
            .label(*path)
            .focusable(true)
            .w_full()
            .h(LIST_ROW_HEIGHT)
            .px(LIST_ROW_PADDING)
            .gap(INLINE_GAP)
            .center_y()
            .radius(LIST_ROW_ROUNDED)
            .hover_fill(p.accent)
            .child(file_glyph(path, p))
            .child(
                text(file_name(path))
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .truncate()
                    .shrink()
                    .min_w(0.0),
            )
            .child(
                text(parent)
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .truncate()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0),
            )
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
        .control_size(ControlSize::Small)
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

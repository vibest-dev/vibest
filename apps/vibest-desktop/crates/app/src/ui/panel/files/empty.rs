//! The Files page without an open file: what is changed in the folder.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Entity, FontWeight, InteractiveElement as _, IntoElement, ParentElement as _,
    StatefulInteractiveElement as _, Styled as _, div,
};
use vibest_state::model::locale_compare;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelTab, file_name};

use super::drag::draggable;
use super::folder::Folder;
use super::status::status_letter;
use crate::store::Store;
use crate::style::{BODY, CHROME_ICON, META, RADIUS, color, palette, scaled};
use crate::ui::parts::{empty_state, file_glyph, icon, id};

/// How many changed files are listed.
const CHANGED: usize = 60;

pub fn view(store: &Entity<Store>, folder: &Entity<Folder>, cx: &App) -> AnyElement {
    let p = palette(cx);
    let files = folder.read(cx);
    let root = files.root();
    let inside = format!("{}/", root.cwd.as_deref().unwrap_or_default().trim_end_matches('/'));
    let marks = files.marks();
    let mut changed: Vec<_> = marks
        .marks
        .iter()
        .filter_map(|(path, status)| Some((path.strip_prefix(&inside)?, *status)))
        .collect();
    if changed.is_empty() {
        return empty_state("No file open", "Pick or filter a file on the right", cx);
    }
    changed.sort_by(|(a, _), (b, _)| locale_compare(a, b));
    let total = match marks.more {
        0 => changed.len().to_string(),
        _ => format!("{}+", changed.len()),
    };
    let shown = changed.len().min(CHANGED);
    let open_changes = {
        let store = store.clone();
        move |cx: &mut App| store.update(cx, |store, cx| store.show_tab(PanelTab::Changes, cx))
    };
    let (accent, foreground, hover) = (color(p.accent), color(p.foreground), color(p.hover));
    let rows = changed.iter().take(CHANGED).map(|(path, status)| {
        let (parent, _) = path.rsplit_once('/').unwrap_or_default();
        let (store, file) = (store.clone(), root.file(path));
        draggable(h_flex().id(id(format!("changed-{path}"))), &file)
            .h(scaled(29.))
            .flex_none()
            .px(scaled(8.))
            .gap(scaled(6.))
            .rounded(scaled(RADIUS))
            .cursor_pointer()
            .hover(move |row| row.bg(hover))
            .on_click(move |_, _, cx| {
                let file = PanelItem::File(file.clone());
                store.update(cx, |store, cx| store.open_item(file, false, cx));
            })
            .child(file_glyph(path, p))
            .child(div().flex_none().child(file_name(path).to_string()))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(parent.to_string()),
            )
            .child(status_letter(*status, cx))
            .test_support()
    });
    v_flex()
        .id("files-empty-changed")
        .size_full()
        .overflow_y_scroll()
        .p(scaled(20.))
        .gap(scaled(10.))
        .text_size(scaled(BODY))
        .child(
            h_flex()
                .justify_between()
                .gap(scaled(8.))
                .child(
                    h_flex()
                        .gap(scaled(6.))
                        .child(icon("git-compare", CHROME_ICON).text_color(color(p.muted)))
                        .child(
                            div()
                                .font_weight(FontWeight::SEMIBOLD)
                                .child(format!("Uncommitted changes ({total})")),
                        ),
                )
                .child(
                    div()
                        .id("files-empty-open-changes")
                        .cursor_pointer()
                        .text_size(scaled(META))
                        .text_color(accent)
                        .hover(move |link| link.text_color(foreground))
                        .on_click(move |_, _, cx| open_changes(cx))
                        .child("Open diff →"),
                ),
        )
        .child(v_flex().gap(scaled(2.)).children(rows))
        .when(shown < changed.len() || marks.more > 0, |page| {
            page.child(
                div()
                    .px(scaled(8.))
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(format!("Showing {shown} of {total}; Open diff shows them all")),
            )
        })
        .into_any_element()
}

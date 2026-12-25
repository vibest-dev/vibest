//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/commit.rs at c1ba40413; changed: Rune's
//! elements, and the commit is made in crates/client.
//!
//! The commit box: what is staged goes into the commit, or everything when nothing is.

use rune::{El, Key, KeyEvent, ScrollSpec, Tx, col, row, text};
use rune_kit::{Kit, TextArea};
use vibest_kernel::App;
use vibest_state::model::ThemeColor;
use vibest_ui::parts::{pill, themed};
use vibest_ui::style::{CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS};
use vibest_ui::theme::Palette;

use crate::diff::LINES;
use crate::list::LIST;
use crate::{CHANGES, Changes, has_list, with_page};

const MAX_ROWS: usize = 8;
const MAX_PROBLEM: f32 = 160.0;

fn commit(app: &mut App) {
    let message = app[&CHANGES].message.text.clone();
    with_page(app, |page, store| page.commit(store, &message));
}

/// The message and the button; None without anything to commit.
pub fn bar(changes: &Changes, k: &Kit, p: &Palette) -> Option<El> {
    let (count, staged) = changes.page.to_commit()?;
    let runs = changes.page.is_committing();
    let label = match (runs, staged) {
        (true, _) => "Committing…".to_string(),
        (false, true) => format!("Commit {count} staged"),
        (false, false) => format!("Commit all {count}"),
    };
    let problem = changes.page.refused().map(|why| {
        let words = format!("Commit failed: {}", why.trim());
        let words = text(words).font(META).color(themed(ThemeColor::Ansi1, p));
        col()
            .w_full()
            .max_h(MAX_PROBLEM)
            .scroll(ScrollSpec { stick_bottom: false })
            .child(words.wrap().w_full().key("commit-problem"))
    });
    let message = TextArea::new(&changes.message)
        .label("Commit message")
        .placeholder("Commit message")
        .auto_grow(1, MAX_ROWS)
        .plain()
        .width(None)
        .on_edit(|app: &mut App| &mut app[&CHANGES].message)
        .on_submit(|app: &mut App, _: &mut Tx| commit(app))
        .on_key_preview(|app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            let leaves = event.key == Key::Escape;
            if leaves {
                tx.focus(if has_list(app) { LIST } else { LINES }, tx.by_keys());
            }
            leaves
        })
        .build(k);
    let field = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .radius(RADIUS)
        .border(1.0, p.border)
        .px(CONTROL_INSET_X)
        .py(INLINE_GAP_TIGHT)
        .child(message.key("commit-message"));
    let button = pill(label, true)
        .disabled(runs || changes.message.text.trim().is_empty())
        .on_press(commit)
        .build(k);
    let bar = col()
        .key("commit-bar")
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .px(EDGE)
        .py(INLINE_GAP_TIGHT)
        .border_sides([1.0, 0.0, 0.0, 0.0], p.border)
        .children(problem)
        .child(
            row()
                .w_full()
                .gap(INLINE_GAP)
                .center_y()
                .child(field)
                .child(button.key("commit")),
        );
    Some(bar)
}

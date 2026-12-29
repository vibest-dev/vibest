//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/commit.rs at c1ba40413; changed: Rune's
//! elements, and the commit is made in crates/client.
//!
//! The commit box: what is staged goes into the commit, or everything when nothing is. Under it is what is next: the agent
//! of the changes commits, pushes and opens a pull request.

use rune::{El, Key, KeyEvent, ScrollSpec, Tx, col, row, text};
use rune_kit::{Kit, TextArea, TextAreaMetrics};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::finish::ChangesNext;
use vibest_ui::parts::{ASKED, pill};
use vibest_ui::prose::selectable;
use vibest_ui::style::{
    BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, INPUT_HEIGHT, INPUT_PADDING, INPUT_TYPOGRAPHY, TEXT_SM,
};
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

/// Has the agent of the changes do what is next, or a new one without it; or shows their pull request.
fn go_on(app: &mut App) {
    let (page, store) = (&app[&CHANGES].page, &app[&STORE]);
    match page.next(store) {
        Some(ChangesNext::Ask(errand)) => {
            let agent = page.worker(store).map(|session| session.key());
            app[&STORE].send_errand(agent.as_ref(), errand);
        }
        Some(ChangesNext::Show(pull)) => {
            app[&STORE].open_pull(&pull.url);
        }
        None => {}
    }
}

/// The message with its button, and the one for what is next. None when there is neither.
pub fn bar(app: &App, k: &Kit, p: &Palette) -> Option<El> {
    let store = &app[&STORE];
    let next = app[&CHANGES].page.next(store).map(|next| {
        let (label, is_under_way) = match &next {
            ChangesNext::Ask(errand) if store.is_under_way(errand) => (ASKED.into(), true),
            ChangesNext::Ask(errand) => (errand.label.into(), false),
            ChangesNext::Show(pull) => (format!("Pull request #{}", pull.number), false),
        };
        let button = pill(label, true).disabled(is_under_way).on_press(go_on).build(k);
        let line = row().key("changes-next-line").w_full().justify_end();
        line.child(button.key("changes-next"))
    });
    let commit = message(&app[&CHANGES], k, p);
    if commit.is_none() && next.is_none() {
        return None;
    }
    let bar = col()
        .key("commit-bar")
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .px(EDGE)
        .py(INLINE_GAP_TIGHT)
        .border_sides([BORDER_LINE, 0.0, 0.0, 0.0], p.border)
        .children(commit)
        .children(next);
    Some(bar)
}

/// The message and its button; None without anything to commit.
fn message(changes: &Changes, k: &Kit, p: &Palette) -> Option<El> {
    let (count, staged) = changes.page.to_commit()?;
    let runs = changes.page.is_committing();
    let label = match (runs, staged) {
        (true, _) => "Committing…".to_string(),
        (false, true) => format!("Commit {count} staged"),
        (false, false) => format!("Commit all {count}"),
    };
    let problem = changes.page.refused().map(|why| {
        let words = format!("Commit failed: {}", why.trim());
        let words = text(words).font(TEXT_SM).color(p.destructive_foreground);
        col()
            .w_full()
            .max_h(MAX_PROBLEM)
            .scroll(ScrollSpec { stick_bottom: false })
            .child(selectable(words.wrap().w_full()).key("commit-problem"))
    });
    // As high as every other field while the message has one line.
    let mut one_line = k.clone();
    one_line.metrics.text_area = Some(TextAreaMetrics {
        style: INPUT_TYPOGRAPHY,
        padding: (INPUT_HEIGHT - INPUT_TYPOGRAPHY.line_height) / 2.0,
    });
    let message = TextArea::new(&changes.message)
        .label("Commit message")
        .placeholder("Commit message")
        .auto_grow(1, MAX_ROWS)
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
        .build(&one_line)
        .key("commit-message")
        .px(INPUT_PADDING)
        .grow(1.0)
        .shrink()
        .min_w(0.0);
    let button = pill(label, false)
        .disabled(runs || changes.message.text.trim().is_empty())
        .on_press(commit)
        .build(k);
    let line = row()
        .key("commit-line")
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .child(message)
        .child(button.key("commit"));
    let shown = col().key("commit-box").w_full().gap(INLINE_GAP_TIGHT);
    Some(shown.children(problem).child(line))
}

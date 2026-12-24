//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes at c1ba40413; changed: Rune's elements,
//! the diff and the menu of its kit, and what follows git is in crates/client.
//!
//! The Changes page: what is changed in a worktree or on a branch, the diff of one file, and the commit.

#![forbid(unsafe_code)]

mod branches;
mod commit;
mod diff;
mod list;

use std::collections::HashSet;

use rune::{Cx, El, TextEdit, Transition, Tx, col, row, text};
use rune_kit::{Kit, KitCx as _, MenuState};
use vibest_client::changes::NO_REPOSITORY;
use vibest_client::changes_page::ChangesPage;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::changes::GroupKind;
use vibest_state::model::ThemeColor;
use vibest_state::panel_data::folder_unavailable;
use vibest_ui::icons;
use vibest_ui::messages::done;
use vibest_ui::parts::{icon_button, themed};
use vibest_ui::style::{BODY, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, META};
use vibest_ui::theme::Palette;

const HEADER: f32 = 36.0;
const NOTE_INSET_Y: f32 = 10.0;

#[derive(Default)]
pub(crate) struct Changes {
    page: ChangesPage,
    /// The diff of the open file.
    diff: diff::Shown,
    folded: HashSet<GroupKind>,
    branches: MenuState,
    message: TextEdit,
}

pub(crate) static CHANGES: Slot<Changes> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&CHANGES).on_poll(poll).layer(Layer::Menu, branches::menu);
}

/// Lets the page follow the store. The diff on screen follows the page.
fn with_page<T>(app: &mut App, change: impl FnOnce(&mut ChangesPage, &Store) -> T) -> T {
    let mut page = std::mem::take(&mut app[&CHANGES].page);
    let said = change(&mut page, &app[&STORE]);
    let changes = &mut app[&CHANGES];
    changes.diff.follow(page.patch());
    changes.page = page;
    said
}

fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let has_news = app[&CHANGES].page.has_news(&app[&STORE]);
    if has_news && let Some(message) = with_page(app, ChangesPage::poll) {
        let field = &mut app[&CHANGES].message;
        if field.text == message {
            field.replace_text("");
        }
        done(app, "Committed", tx);
    }
    has_news
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let changes = &app[&CHANGES];
    let page = col()
        .key("changes")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(header(changes, &k, &p))
        .children(stale(&changes.page, &p))
        // Another page of the panel is there at once.
        .mount_whole()
        .transition(Transition::none());
    let rows = list::rows(changes);
    if rows.is_empty() {
        let note = text(note(app)).font(BODY).color(p.dim).wrap().w_full();
        let note = col()
            .px(EDGE + INLINE_GAP)
            .py(NOTE_INSET_Y)
            .child(note.key("changes-note"));
        return page.child(note);
    }
    page.child(list::view(rows, &k))
        .child(diff::view(app, &k, &p))
        .children(commit::bar(changes, &k, &p))
}

fn header(changes: &Changes, k: &Kit, p: &Palette) -> El {
    let refresh = icon_button(&icons::REFRESH_CW, "Refresh changes", false)
        .on_press(|app: &mut App| with_page(app, ChangesPage::refresh));
    let controls = changes.page.target().map(|_| {
        row()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .center_y()
            .justify_between()
            .gap(INLINE_GAP)
            .child(branches::button(changes, k, p))
            .child(refresh.build(k).key("changes-refresh"))
    });
    row()
        .w_full()
        .h(HEADER)
        .px(EDGE)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], p.border)
        .children(controls)
}

/// Why there are no files.
fn note(app: &App) -> String {
    let page = &app[&CHANGES].page;
    match (page.target(), page.problem(), page.read()) {
        (None, ..) => no_folder(&app[&STORE]).unwrap_or_else(|| "Open a project to see its changes".into()),
        (_, Some(NO_REPOSITORY), None) => NO_REPOSITORY.into(),
        (_, Some(problem), None) => unreadable("this branch's changes", problem),
        (_, _, None) => "Loading changes…".into(),
        (_, _, Some(read)) if read.base.is_none() => list::NO_BASE.into(),
        _ => "No changes on this branch".into(),
    }
}

/// Why the project on screen has no folder to read; None when it has one.
fn no_folder(store: &Store) -> Option<String> {
    let place = &store.project()?.member.place;
    let none = store.project_place().is_none();
    none.then(|| folder_unavailable(&store.snapshot().state, place))
}

/// Says that the files below are those of the last time git answered.
fn stale(page: &ChangesPage, p: &Palette) -> Option<El> {
    let problem = page.problem().filter(|_| page.read().is_some())?;
    let words = format!("These changes may be out of date. {}", problem.trim());
    let words = text(words).font(META).color(themed(ThemeColor::Ansi3, p));
    let line = col().px(EDGE + CONTROL_INSET_X).py(INLINE_GAP_TIGHT);
    Some(line.child(words.wrap().w_full().key("changes-stale")))
}

fn unreadable(what: &str, problem: &str) -> String {
    format!("Can't read {what}. {}", problem.trim())
}

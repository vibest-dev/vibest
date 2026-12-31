//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes at c1ba40413 and 09dd61352; changed: Rune's
//! elements, the diff and the menu of its kit, and what follows git is in crates/client.
//!
//! The Changes page: what is changed in a worktree or on a branch, the diff of one file with the comments on its lines, and
//! the commit.

#![forbid(unsafe_code)]

mod branches;
mod comments;
mod commit;
mod diff;
mod list;

use std::collections::HashSet;

use rune::{Color, Cx, El, Image, TextEdit, Tx, col, row, text};
use rune_kit::{Kit, KitCx as _, MenuState};
use vibest_client::changes::NO_REPOSITORY;
use vibest_client::changes_page::{ChangesPage, News};
use vibest_client::files_page::no_folder;
use vibest_client::preview::Content;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::changes::GroupKind;
use vibest_ui::beside::{ListWidth, Side, beside, list_button, narrow};
use vibest_ui::comments::CommentBox;
use vibest_ui::icons;
use vibest_ui::messages::{self, failed};
use vibest_ui::motion::at_once;
use vibest_ui::parts::{self, icon_button, pill};
use vibest_ui::prose::selectable;
use vibest_ui::style::{BORDER_LINE, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_TOOLBAR, TEXT_SM};
use vibest_ui::theme::Palette;
use vibest_ui::tile::Arriving;

/// The buttons at the lower edge of the page.
const FOOT: &str = "changes-foot";

#[derive(Default)]
pub(crate) struct Changes {
    page: ChangesPage,
    /// The diff of the open file.
    diff: diff::Shown,
    /// The file on screen when it is a picture, and the version of the page's that it was made from.
    picture: (u64, Option<Image>),
    arriving: Option<Arriving>,
    folded: HashSet<GroupKind>,
    list_width: ListWidth,
    branches: MenuState,
    message: TextEdit,
    comments: CommentBox,
    data_version: u64,
}

pub(crate) static CHANGES: Slot<Changes> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&CHANGES)
        .on_start(|app, _| messages::keep_off(app, |_| vec![FOOT.into()]))
        .on_poll(poll)
        .layer(Layer::Menu, branches::menu)
        .layer(Layer::Menu, comments::agents);
}

/// Lets the page follow the store and what is written. The diff and the editor on screen follow the page.
fn with_page<T>(app: &mut App, change: impl FnOnce(&mut ChangesPage, &mut Store) -> T) -> T {
    let mut page = std::mem::take(&mut app[&CHANGES].page);
    CommentBox::flush_in(
        app,
        &STORE,
        |app| &app[&CHANGES].comments,
        |app| &mut app[&CHANGES].comments,
    );
    let said = change(&mut page, &mut app[&STORE]);
    if let Some(open) = page.picture().filter(|open| open.version() != app[&CHANGES].picture.0) {
        let version = open.version();
        let arrived = match open.content() {
            Content::Image(_) => app[&CHANGES].arriving.take(),
            _ => None,
        };
        app[&CHANGES].picture = (version, arrived.and_then(|arrived| arrived.image));
    }
    app[&CHANGES].diff.follow(page.patch());
    let annotations = comments::annotations(&page, &app[&STORE], &app[&CHANGES].diff);
    app[&CHANGES].data_version += 1;
    let data_version = app[&CHANGES].data_version;
    let key = page.review_key().to_string();
    CommentBox::load_in(
        app,
        &STORE,
        &key,
        |app| &app[&CHANGES].comments,
        |app| &mut app[&CHANGES].comments,
    );
    app[&CHANGES].diff.annotate(annotations);
    app[&CHANGES].page = page;
    CommentBox::sync_agent_in(
        app,
        &STORE,
        &key,
        data_version,
        |app| &app[&CHANGES].comments,
        |app| &mut app[&CHANGES].comments,
        |app| app[&CHANGES].page.agent(&app[&STORE]),
    );
    said
}

/// Lets a picture that was read on screen once it is decoded.
fn decode(app: &mut App) -> bool {
    let changes = &app[&CHANGES];
    let Some(bytes) = changes.page.undecoded().cloned() else {
        return false;
    };
    let started = changes.arriving.clone().filter(|arriving| arriving.is_of(&bytes));
    let arriving = started.unwrap_or_else(|| {
        let arriving = Arriving::new(app, bytes);
        app[&CHANGES].arriving = Some(arriving.clone());
        arriving
    });
    if arriving.is_ready() {
        with_page(app, |page, _| page.decoded());
    }
    arriving.is_ready()
}

/// Flushes any locally typed comment edits on Changes into `Store` (on focus loss or quit).
pub fn keep_unsent(app: &mut App) {
    CommentBox::flush_in(
        app,
        &STORE,
        |app| &app[&CHANGES].comments,
        |app| &mut app[&CHANGES].comments,
    );
}

/// Whether Changes has no un-flushed typed comment edits waiting for `Store`.
pub fn ready(app: &App) -> bool {
    app[&CHANGES].comments.is_settled(&app[&STORE])
}

fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let key = app[&CHANGES].page.review_key().to_string();
    let outcome = CommentBox::poll_throttled_in(
        app,
        &STORE,
        &key,
        now,
        tx,
        |app, delay| app[&STORE].work().after_ready(delay),
        |app| &app[&CHANGES].comments,
        |app| &mut app[&CHANGES].comments,
    );
    let page_news = app[&CHANGES].page.has_news(&app[&STORE]);
    let news = if outcome.structure_changed || page_news {
        with_page(app, |page, store| page.poll(store))
    } else {
        vec![]
    };
    let key = app[&CHANGES].page.review_key().to_string();
    let data_version = app[&CHANGES].data_version;
    CommentBox::sync_agent_in(
        app,
        &STORE,
        &key,
        data_version,
        |app| &app[&CHANGES].comments,
        |app| &mut app[&CHANGES].comments,
        |app| app[&CHANGES].page.agent(&app[&STORE]),
    );
    for news in news {
        match news {
            News::Committed(message) => {
                let field = &mut app[&CHANGES].message;
                if field.text == message {
                    field.replace_text("");
                }
                messages::done(app, "Committed", tx);
            }
            News::Whole(Ok(text)) => {
                app[&CHANGES].diff.diff.attach_file_text(0, text);
            }
            News::Whole(Err(why)) => {
                app[&CHANGES].diff.diff.fail_file_text(0);
                failed(app, "Couldn't read the file", why, tx);
            }
        }
    }
    let is_decoded = decode(app);
    comments::reveal(app, tx) || outcome.any() || page_news || is_decoded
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
        .child(header(app, &k, &p))
        .children(stale(app, &p));
    // Another page of the panel is there at once.
    let page = at_once(page);
    let foot = col().key(FOOT).w_full().children(comments::bar(app, &k, &p));
    let rows = list::rows(changes);
    if rows.is_empty() {
        let (words, has_failed) = note(app);
        let tone = match has_failed {
            true => unread_tone(app, &p),
            false => p.muted_foreground,
        };
        let note = selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full());
        let start = branches::without_worktree(changes).map(|branch| {
            let branch = branch.to_string();
            let start = pill("Start an agent", false);
            let start = start.on_press(move |app: &mut App| branches::start_agent(app, &branch));
            start.build(&k).key("changes-none-start")
        });
        let note = col()
            .key("changes-none")
            .grow(1.0)
            .items_start()
            .px(EDGE + INLINE_GAP)
            .py(EDGE)
            .gap(INLINE_GAP)
            .child(note.key("changes-note"))
            .children(start);
        return page.child(note).child(foot);
    }
    let narrow = narrow(cx, "changes", true);
    let shown = if narrow && has_list(app) {
        list::view(changes, rows, true, &k)
    } else {
        let diff = diff::view(app, &k, &p).key("changes-diff");
        let list = has_list(app).then(|| list::view(changes, rows, false, &k));
        beside(
            cx,
            Side::Right,
            diff,
            list,
            "changes-list-edge",
            changes.list_width,
            |app| &mut app[&CHANGES].list_width,
        )
    };
    page.child(shown).child(foot.children(commit::bar(app, &k, &p)))
}

/// Whether the files are beside the diff. They cannot be hidden while none of them is open.
fn has_list(app: &App) -> bool {
    app[&CHANGES].page.shown().is_none() || !app[&STORE].panel().changes_list_hidden
}

fn header(app: &App, k: &Kit, p: &Palette) -> El {
    let changes = &app[&CHANGES];
    let refresh = icon_button(&icons::REFRESH_CW, "Refresh changes", false)
        .on_press(|app: &mut App| with_page(app, |page, store| page.refresh(store)));
    let toggle = changes.page.shown().map(|_| {
        list_button(has_list(app), "files")
            .on_press(|app: &mut App| {
                app[&STORE].change_panel(|panel| panel.changes_list_hidden = !panel.changes_list_hidden);
            })
            .build(k)
            .key("changes-toggle-list")
    });
    let controls = changes.page.target().map(|_| {
        row()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .child(branches::button(changes, k, p))
            .child(row().grow(1.0))
            .child(refresh.build(k).key("changes-refresh"))
            .children(toggle)
    });
    row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .px(EDGE)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .children(controls)
}

/// Why there are no files, and whether that is because they could not be read.
fn note(app: &App) -> (String, bool) {
    let page = &app[&CHANGES].page;
    let words = match (page.target(), page.problem(), page.read()) {
        (None, ..) => no_folder(&app[&STORE]).unwrap_or_else(|| "Open a project to see its changes".into()),
        (_, Some(NO_REPOSITORY), None) => NO_REPOSITORY.into(),
        (_, Some(problem), None) => return (unreadable("this branch's changes", problem), true),
        (_, _, None) => "Loading changes…".into(),
        (_, _, Some(read)) if read.base.is_none() => list::NO_BASE.into(),
        _ => "No changes on this branch".into(),
    };
    (words, false)
}

/// The colour of why git gave no answer, on the machine that was asked.
fn unread_tone(app: &App, p: &Palette) -> Color {
    let target = app[&CHANGES].page.target();
    let on = target.and_then(|target| target.place.on.as_deref());
    parts::unread_tone(app[&STORE].is_away(on), p)
}

/// Says that the files below are those of the last time git answered.
fn stale(app: &App, p: &Palette) -> Option<El> {
    let page = &app[&CHANGES].page;
    let problem = page.problem().filter(|_| page.read().is_some())?;
    let words = format!("These changes may be out of date. {}", problem.trim());
    let words = text(words).font(TEXT_SM).color(unread_tone(app, p));
    let line = col().px(EDGE + CONTROL_INSET_X).py(INLINE_GAP_TIGHT);
    Some(line.key("changes-stale").child(selectable(words.wrap().w_full())))
}

fn unreadable(what: &str, problem: &str) -> String {
    format!("Can't read {what}. {}", problem.trim())
}

//! Pull-request-specific wiring onto the shared comments UI in `vibest_ui::comments`.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{Cx, El, TextStyle, Tx};
use rune_kit::Kit;
use rune_kit::diff::{Annotation, DiffView, LineRange, LineRef};
use vibest_client::live::now;
use vibest_client::panel_pages::PageId;
use vibest_client::pulls_page::{PullsPage, Section};
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::comments::{Comment, Lines};
use vibest_state::model::Session;
use vibest_ui::changed::code_font;
use vibest_ui::comments::{
    self, CommentActions, CommentBar, CommentBox, CommentHooks, EDITOR, WORDS, agents_overlay, diff_annotation,
    diff_annotations, is_line_in_sight, line_of, line_ref,
};
use vibest_ui::theme::Palette;

use crate::{PULLS, Pulls, with_page};

const AGENTS: &str = "pull-comments-agents";

fn font(app: &App) -> TextStyle {
    let settings = app[&FILES].settings();
    code_font(&settings.terminal_font, settings.terminal_font_size as f32)
}

fn actions(id: PageId) -> CommentActions {
    CommentHooks {
        store: &STORE,
        box_mut: Rc::new(move |app: &mut App| &mut app[&PULLS][id].comments),
        key: Rc::new(move |app: &App| app[&PULLS][id].page.review_key()),
        edit: Rc::new(move |app: &mut App, number, tx| edit(app, id, number, tx)),
        open: Rc::new(move |app: &mut App, number, tx| open(app, id, number, tx)),
        send: Rc::new(move |app: &mut App| {
            let page = std::mem::take(&mut app[&PULLS][id].page);
            page.send_comments(&mut app[&STORE]);
            app[&PULLS][id].page = page;
            sync(app, id);
        }),
        after_change: Rc::new(move |app: &mut App| sync(app, id)),
        cancel_escape: None,
    }
    .actions()
}

fn sync_places(app: &mut App, id: PageId) {
    let key = app[&PULLS][id].page.review_key().unwrap_or_default();
    let review = app[&STORE].review(&key).cloned();
    let pulls = &mut app[&PULLS][id];
    let mut places = HashMap::new();
    if let Some(review) = &review {
        for comment in review.all() {
            if let Some((_, section)) = pulls.file_patches.iter().find(|(path, _)| path == comment.path())
                && let Some(place) = comment.place_in_diff(section)
            {
                places.insert(comment.id, place);
            }
        }
    }
    pulls.places = places;
    let annotations = diff_annotations(review.as_ref(), |comment| position(pulls, comment));
    if annotations != pulls.diff.annotations() {
        pulls.diff.set_annotations(annotations);
    }
}

fn sync_agent(app: &mut App, id: PageId) {
    let key = app[&PULLS][id].page.review_key().unwrap_or_default();
    let data_version = app[&PULLS][id].data_version;
    CommentBox::sync_agent_in(
        app,
        &STORE,
        &key,
        data_version,
        move |app| &app[&PULLS][id].comments,
        move |app| &mut app[&PULLS][id].comments,
        move |app| app[&PULLS][id].page.agent(&app[&STORE]),
    );
}

/// Flushes outgoing field owner if switching, loads the current PR review, and rebuilds diff annotations.
pub fn sync(app: &mut App, id: PageId) {
    let key = app[&PULLS][id].page.review_key().unwrap_or_default();
    CommentBox::poll_in(
        app,
        &STORE,
        &key,
        move |app| &app[&PULLS][id].comments,
        move |app| &mut app[&PULLS][id].comments,
    );
    sync_places(app, id);
    sync_agent(app, id);
}

/// Polls shared field ownership and syncs diff places only on structure changes (never on every typed letter).
pub fn poll(app: &mut App, id: PageId, now: f64, tx: &mut Tx) -> bool {
    let key = app[&PULLS][id].page.review_key().unwrap_or_default();
    let outcome = CommentBox::poll_throttled_in(
        app,
        &STORE,
        &key,
        now,
        tx,
        |app, delay| app[&STORE].work().after_ready(delay),
        move |app| &app[&PULLS][id].comments,
        move |app| &mut app[&PULLS][id].comments,
    );
    if outcome.structure_changed {
        sync_places(app, id);
    }
    sync_agent(app, id);
    reveal(app, id, tx) || outcome.any()
}

fn write_on(app: &mut App, id: PageId, range: LineRange, tx: &mut Tx) {
    CommentBox::flush_in(
        app,
        &STORE,
        move |app| &app[&PULLS][id].comments,
        move |app| &mut app[&PULLS][id].comments,
    );
    let Some(key) = app[&PULLS][id].page.review_key() else {
        return;
    };
    let Some((path, section)) = app[&PULLS][id].file_patches.get(range.file).cloned() else {
        return;
    };
    let lines = Lines {
        start: line_of(range.start),
        end: line_of(range.end),
    };
    let Some(comment) = Comment::on_diff(path, lines, &section) else {
        return;
    };
    let session = app[&PULLS][id].page.agent(&app[&STORE]).map(Session::key);
    app[&STORE].write_comment(&key, comment);
    app[&STORE].note_comment_session(&key, session);
    sync(app, id);
    let (pulls, store) = (&app[&PULLS][id], &app[&STORE]);
    let end = store
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .and_then(|comment| position(pulls, comment));
    match end.filter(|(file, end)| !is_line_in_sight(&pulls.diff, *file, *end)) {
        Some((file, end)) => app[&PULLS][id].diff.scroll_to_line(file, end, tx),
        None => tx.scroll_into_view(EDITOR),
    }
    tx.focus_when_shown(WORDS, false);
}

fn ensure_changes(app: &mut App, id: PageId) {
    let in_changes = app[&PULLS][id]
        .page
        .page()
        .is_some_and(|page| page.section == Section::Changes);
    if !in_changes {
        with_page(app, id, |page: &mut PullsPage, store| {
            page.show_section(store, Section::Changes)
        });
    }
}

fn edit(app: &mut App, id: PageId, number: u64, tx: &mut Tx) {
    CommentBox::flush_in(
        app,
        &STORE,
        move |app| &app[&PULLS][id].comments,
        move |app| &mut app[&PULLS][id].comments,
    );
    ensure_changes(app, id);
    if let Some(key) = app[&PULLS][id].page.review_key() {
        app[&STORE].edit_comment(&key, number);
    }
    sync(app, id);
    app[&PULLS][id].comments.reveal = Some(number);
    reveal(app, id, tx);
    tx.focus_when_shown(WORDS, false);
}

fn open(app: &mut App, id: PageId, number: u64, tx: &mut Tx) {
    ensure_changes(app, id);
    app[&PULLS][id].comments.reveal = Some(number);
    reveal(app, id, tx);
}

pub fn reveal(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    let in_changes = app[&PULLS][id]
        .page
        .page()
        .is_some_and(|page| page.section == Section::Changes);
    if !in_changes {
        return false;
    }
    let (file, at, focus_editor) = {
        let (pulls, store) = (&app[&PULLS][id], &app[&STORE]);
        let Some(key) = pulls.page.review_key() else {
            return false;
        };
        let Some(review) = store.review(&key) else {
            return false;
        };
        let Some(comment) = pulls.comments.reveal.and_then(|number| review.get(number)) else {
            return false;
        };
        let Some((file, at)) = position(pulls, comment) else {
            return false;
        };
        let focus_editor = review.writing.as_ref().map(|writing| writing.id) == Some(comment.id);
        (file, at, focus_editor)
    };
    let pulls = &mut app[&PULLS][id];
    if pulls.diff.collapsed(file) {
        pulls.diff.set_collapsed(file, false);
    }
    if focus_editor {
        tx.focus_when_shown(WORDS, false);
    }
    pulls.comments.reveal = None;
    pulls.diff.scroll_to_line(file, at, tx);
    true
}

fn position(pulls: &Pulls, comment: &Comment) -> Option<(usize, LineRef)> {
    let place = pulls.places.get(&comment.id)?;
    let (_, lines) = place.lines()?;
    let end = lines.end;
    let file = pulls.file_patches.iter().position(|(path, _)| path == comment.path())?;
    if !pulls.file_lines.get(file).is_some_and(|set| set.contains(&end)) {
        return None;
    }
    Some((file, line_ref(end)?))
}

pub fn on_lines(diff: DiffView<App>, id: PageId, pulls: &Pulls, k: &Rc<Kit>) -> DiffView<App> {
    let (k, file_lines, actions) = (k.clone(), pulls.file_lines.clone(), actions(id));
    diff.on_comment(move |app: &mut App, range: LineRange, tx: &mut Tx| write_on(app, id, range, tx))
        .comment_filter(move |file, at| file_lines.get(file).is_some_and(|lines| lines.contains(&line_of(at))))
        .annotation(move |app: &App, annotation: &Annotation| {
            let (pulls, store) = (&app[&PULLS][id], &app[&STORE]);
            let review = pulls.page.review_key().and_then(|key| store.review(&key));
            diff_annotation(
                review,
                &pulls.places,
                &pulls.comments,
                font(app),
                &actions,
                &annotation.id,
                &k,
            )
        })
}

pub fn bar(app: &App, id: PageId, k: &Kit, p: &Palette) -> Option<El> {
    let (pulls, store) = (&app[&PULLS][id], &app[&STORE]);
    let key = pulls.page.review_key()?;
    let review = store.review(&key)?;
    let in_changes = pulls
        .page
        .page()
        .is_some_and(|page| page.section == Section::Changes && !pulls.diff.files().is_empty());
    let away_writing = review
        .writing
        .as_ref()
        .is_some_and(|comment| !in_changes || position(pulls, comment).is_none());
    let menu_key = id.key(AGENTS);
    let actions = actions(id);
    comments::bar(
        &CommentBar {
            review: Some(review),
            places: &pulls.places,
            state: &pulls.comments,
            code_font: font(app),
            agent: pulls.comments.bar_agent(),
            is_sending: store.is_sending_comments(&key),
            menu_key: &menu_key,
            away_writing,
            actions: &actions,
        },
        k,
        p,
    )
}

pub(crate) fn agents(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    for id in app[&PULLS].visible() {
        let pulls = &app[&PULLS][id];
        if !pulls.comments.agents.is_open() {
            continue;
        }
        let chosen = pulls.page.agent(&app[&STORE]).map(Session::key);
        let menu_key = id.key(AGENTS);
        agents_overlay(
            app,
            &STORE,
            &menu_key,
            &pulls.comments.agents,
            chosen,
            now(),
            move |app: &mut App| &mut app[&PULLS][id].comments.agents,
            move |app: &App| app[&PULLS][id].page.review_key(),
            move |app: &mut App| sync_agent(app, id),
            cx,
            over,
        );
    }
}

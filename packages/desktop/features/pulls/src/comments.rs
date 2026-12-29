//! Pull-request-specific wiring onto the shared comments UI in `vibest_ui::comments`.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{Cx, El, TextStyle, Tx};
use rune_kit::diff::{Annotation, DiffView, LineRange, LineRef};
use rune_kit::{Kit, MenuState};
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
    self, CommentActions, CommentBar, EDITOR, WORDS, agent_name, agent_options, agents_menu, diff_annotation,
    diff_annotations, is_line_in_sight, line_of, line_ref,
};
use vibest_ui::theme::Palette;

use crate::{PULLS, Pulls, with_page};

const AGENTS: &str = "pull-comments-agents";

fn font(app: &App) -> TextStyle {
    let settings = app[&FILES].settings();
    code_font(&settings.terminal_font, settings.terminal_font_size as f32)
}

fn keep_words(app: &mut App, id: PageId) {
    let Some(key) = app[&PULLS][id].page.review_key() else {
        return;
    };
    let words = app[&PULLS][id].comments.words().to_string();
    app[&STORE].keep_comment_words(&key, &words);
}

fn actions(id: PageId) -> CommentActions {
    CommentActions {
        edit_words: Rc::new(move |app: &mut App| &mut app[&PULLS][id].comments.words),
        keep: Rc::new(move |app: &mut App| {
            keep_words(app, id);
            if let Some(key) = app[&PULLS][id].page.review_key() {
                app[&STORE].keep_writing_comment(&key);
            }
            sync(app, id);
        }),
        cancel: Rc::new(move |app: &mut App| {
            if let Some(key) = app[&PULLS][id].page.review_key() {
                app[&STORE].stop_writing_comment(&key);
            }
            sync(app, id);
        }),
        edit: Rc::new(move |app: &mut App, number, tx| edit(app, id, number, tx)),
        remove: Rc::new(move |app: &mut App, number| {
            if let Some(key) = app[&PULLS][id].page.review_key() {
                app[&STORE].remove_comment(&key, number);
            }
            sync(app, id);
        }),
        open: Rc::new(move |app: &mut App, number, tx| open(app, id, number, tx)),
        toggle_list: Rc::new(move |app: &mut App| {
            let comments = &mut app[&PULLS][id].comments;
            comments.unfolded = !comments.unfolded;
        }),
        toggle_agents: Rc::new(move |app: &mut App| {
            let agents = &mut app[&PULLS][id].comments.agents;
            *agents = MenuState::with_open(!agents.is_open());
        }),
        send: Rc::new(move |app: &mut App| {
            keep_words(app, id);
            let page = std::mem::take(&mut app[&PULLS][id].page);
            page.send_comments(&mut app[&STORE]);
            app[&PULLS][id].page = page;
            sync(app, id);
        }),
    }
}

/// Syncs placed comment positions, diff annotations, and editor text with the store.
pub fn sync(app: &mut App, id: PageId) {
    let key = app[&PULLS][id].page.review_key().unwrap_or_default();
    let (turn, sent_turn, sending, review) = {
        let store = &app[&STORE];
        (
            store.review_turn(),
            store.review_sent_turn(),
            store.is_sending_comments(&key),
            store.review(&key).cloned(),
        )
    };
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
    pulls.review_turn = turn;
    pulls.sent_turn = sent_turn;
    if pulls.comments.sync(
        &key,
        turn,
        sent_turn,
        sending,
        review.as_ref().and_then(|review| review.writing.as_ref()),
    ) {
        pulls.reveal = None;
    }
}

/// Syncs in-progress editor text to the store during poll when the user has typed.
pub fn poll(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    let key = app[&PULLS][id].page.review_key().unwrap_or_default();
    let (writes, changed) = {
        let (pulls, store) = (&app[&PULLS][id], &app[&STORE]);
        let writes = store
            .review(&key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.text != pulls.comments.words());
        let changed = pulls.review_turn != store.review_turn()
            || pulls.sent_turn != store.review_sent_turn()
            || pulls.comments_key != key;
        (writes, changed)
    };
    if writes {
        keep_words(app, id);
    }
    if writes || changed {
        app[&PULLS][id].comments_key = key;
        sync(app, id);
    }
    reveal(app, id, tx) || writes || changed
}

fn write_on(app: &mut App, id: PageId, range: LineRange, tx: &mut Tx) {
    keep_words(app, id);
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
    app[&STORE].write_comment(&key, comment);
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
    keep_words(app, id);
    ensure_changes(app, id);
    if let Some(key) = app[&PULLS][id].page.review_key() {
        app[&STORE].edit_comment(&key, number);
    }
    sync(app, id);
    app[&PULLS][id].reveal = Some(number);
    reveal(app, id, tx);
    tx.focus_when_shown(WORDS, false);
}

fn open(app: &mut App, id: PageId, number: u64, tx: &mut Tx) {
    ensure_changes(app, id);
    app[&PULLS][id].reveal = Some(number);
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
        let Some(comment) = pulls.reveal.and_then(|number| review.get(number)) else {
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
    pulls.reveal = None;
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
    let review = store.review(&key);
    let in_changes = pulls
        .page
        .page()
        .is_some_and(|page| page.section == Section::Changes && !pulls.diff.files().is_empty());
    let away_writing = review
        .and_then(|review| review.writing.as_ref())
        .is_some_and(|comment| !in_changes || position(pulls, comment).is_none());
    let sessions = store.group().map_or(&[][..], |group| group.sessions.as_slice());
    let agent = pulls
        .page
        .agent(store)
        .map(|session| agent_name(sessions, &store.snapshot().state, session));
    let menu_key = id.key(AGENTS);
    let actions = actions(id);
    comments::bar(
        &CommentBar {
            review,
            places: &pulls.places,
            state: &pulls.comments,
            code_font: font(app),
            agent,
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
    let store = &app[&STORE];
    let Some(group) = store.group() else { return };
    for id in app[&PULLS].visible() {
        let pulls = &app[&PULLS][id];
        if !pulls.comments.agents.is_open() {
            continue;
        }
        let chosen = pulls.page.agent(store).map(Session::key);
        let open = store.session().map(Session::key);
        let options = agent_options(
            &group.sessions,
            &store.snapshot().state,
            chosen.as_ref(),
            open.as_ref(),
            now(),
        );
        let menu_key = id.key(AGENTS);
        agents_menu(
            &menu_key,
            &pulls.comments.agents,
            move |app: &mut App| &mut app[&PULLS][id].comments.agents,
            options,
            move |app: &mut App, key| {
                if let Some(review_key) = app[&PULLS][id].page.review_key() {
                    app[&STORE].choose_comment_agent(&review_key, key);
                }
            },
            cx,
            over,
        );
    }
}

//! Markdown-document-specific wiring onto the shared comments UI in `vibest_ui::comments`.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{Cx, El, SelectionChange, TextStyle, Tx};
use rune_kit::{Kit, MenuState};
use vibest_client::live::now;
use vibest_client::panel_pages::PageId;
use vibest_client::preview::Content;
use vibest_client::settings::files::FILES;
use vibest_client::store::{STORE, doc_review_key};
use vibest_kernel::App;
use vibest_state::comments::{Comment, Place};
use vibest_state::model::Session;
use vibest_state::panel_tabs::file_name;
use vibest_ui::changed::code_font;
use vibest_ui::comments::markdown::{NoteAnchor, doc_notes, note_anchor, scroll_key, selected_passage};
use vibest_ui::comments::{self, CommentActions, CommentBar, EDITOR, WORDS, agent_name, agent_options, agents_menu};
use vibest_ui::theme::Palette;

use crate::{PAGE, preview};

const AGENTS: &str = "doc-comments-agents";

fn font(app: &App) -> TextStyle {
    let settings = app[&FILES].settings();
    code_font(&settings.terminal_font, settings.terminal_font_size as f32)
}

fn keep_words(app: &mut App, id: PageId) {
    let Some(key) = app[&PAGE][id].page.review_key() else {
        return;
    };
    let words = app[&PAGE][id].comments.words().to_string();
    app[&STORE].keep_comment_words(&key, &words);
}

fn actions(id: PageId) -> CommentActions {
    CommentActions {
        edit_words: Rc::new(move |app: &mut App| &mut app[&PAGE][id].comments.words),
        keep: Rc::new(move |app: &mut App| {
            keep_words(app, id);
            if let Some(key) = app[&PAGE][id].page.review_key() {
                app[&STORE].keep_writing_comment(&key);
            }
            sync(app, id);
        }),
        cancel: Rc::new(move |app: &mut App| {
            if let Some(key) = app[&PAGE][id].page.review_key() {
                app[&STORE].stop_writing_comment(&key);
            }
            sync(app, id);
        }),
        edit: Rc::new(move |app: &mut App, number, tx| edit(app, id, number, tx)),
        remove: Rc::new(move |app: &mut App, number| {
            if let Some(key) = app[&PAGE][id].page.review_key() {
                app[&STORE].remove_comment(&key, number);
            }
            sync(app, id);
        }),
        open: Rc::new(move |app: &mut App, number, tx| open(app, id, number, tx)),
        toggle_list: Rc::new(move |app: &mut App| {
            let comments = &mut app[&PAGE][id].comments;
            comments.unfolded = !comments.unfolded;
        }),
        toggle_agents: Rc::new(move |app: &mut App| {
            let agents = &mut app[&PAGE][id].comments.agents;
            *agents = MenuState::with_open(!agents.is_open());
        }),
        send: Rc::new(move |app: &mut App| {
            keep_words(app, id);
            let page = std::mem::take(&mut app[&PAGE][id].page);
            page.send_comments(&mut app[&STORE]);
            app[&PAGE][id].page = page;
            sync(app, id);
        }),
    }
}

/// Syncs placed passage ranges and editor text with the store.
pub fn sync(app: &mut App, id: PageId) {
    let key = app[&PAGE][id].page.review_key().unwrap_or_default();
    let (turn, sent_turn, sending, review) = {
        let store = &app[&STORE];
        (
            store.review_turn(),
            store.review_sent_turn(),
            store.is_sending_comments(&key),
            store.review(&key).cloned(),
        )
    };
    let files = &mut app[&PAGE][id];
    let mut places = HashMap::new();
    if let (
        Some(review),
        Content::Text {
            document: Some(doc), ..
        },
    ) = (&review, files.page.preview().content())
    {
        for comment in review.all() {
            if let Some(place) = comment.place_in_document(doc) {
                places.insert(comment.id, place);
            }
        }
    }
    files.places = places;
    files.review_turn = turn;
    files.sent_turn = sent_turn;
    if files.comments.sync(
        &key,
        turn,
        sent_turn,
        sending,
        review.as_ref().and_then(|review| review.writing.as_ref()),
    ) {
        files.reveal = None;
    }
}

pub fn poll(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    let key = app[&PAGE][id].page.review_key().unwrap_or_default();
    let (writes, changed) = {
        let (files, store) = (&app[&PAGE][id], &app[&STORE]);
        let writes = store
            .review(&key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.text != files.comments.words());
        let changed = files.review_turn != store.review_turn()
            || files.sent_turn != store.review_sent_turn()
            || files.comments_key != key;
        (writes, changed)
    };
    if writes {
        keep_words(app, id);
    }
    if writes || changed {
        app[&PAGE][id].comments_key = key;
        sync(app, id);
    }
    reveal(app, id, tx) || writes || changed
}

/// Opens the inline comment editor when a pointer selection finishes on words of a Markdown document.
pub fn on_selection(app: &mut App, id: PageId, md_key: &str, change: &SelectionChange, tx: &mut Tx) {
    if change.dragging() {
        return;
    }
    let Some(selection) = change.selection() else {
        return;
    };
    let (file, doc, rendered) = {
        let files = &app[&PAGE][id];
        let Some(file) = files.page.file().cloned() else {
            return;
        };
        let Content::Text {
            document: Some(doc), ..
        } = files.page.preview().content()
        else {
            return;
        };
        (file, doc.clone(), files.preview.rendered.clone())
    };
    let Some(selected) = selected_passage(&rendered, &doc, md_key, selection) else {
        return;
    };
    let Some(comment) = Comment::on_passage(file_name(&file.path).into(), selected.quote, selected.range, &doc) else {
        return;
    };
    keep_words(app, id);
    let key = doc_review_key(&file);
    app[&STORE].write_comment(&key, comment);
    sync(app, id);
    tx.clear_text_selection();
    tx.scroll_into_view(EDITOR);
    tx.focus_when_shown(WORDS, false);
}

fn ensure_preview(app: &mut App, id: PageId) {
    let Some(item) = app[&PAGE].shown(id).cloned() else {
        return;
    };
    app[&STORE].change_panel(|panel| {
        if let Some(key) = panel.layout.place_of(&item).map(str::to_string)
            && let Some(place) = panel.layout.places.get_mut(&key)
        {
            place.options.md_source = false;
        }
    });
}

fn edit(app: &mut App, id: PageId, number: u64, tx: &mut Tx) {
    keep_words(app, id);
    ensure_preview(app, id);
    if let Some(key) = app[&PAGE][id].page.review_key() {
        app[&STORE].edit_comment(&key, number);
    }
    sync(app, id);
    app[&PAGE][id].reveal = Some(number);
    reveal(app, id, tx);
    tx.focus_when_shown(WORDS, false);
}

fn open(app: &mut App, id: PageId, number: u64, tx: &mut Tx) {
    ensure_preview(app, id);
    app[&PAGE][id].reveal = Some(number);
    reveal(app, id, tx);
}

fn reveal(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    if preview::is_code(app, id) {
        return false;
    }
    let target = {
        let (files, store) = (&app[&PAGE][id], &app[&STORE]);
        let Some(number) = files.reveal else {
            return false;
        };
        let Some(key) = files.page.review_key() else {
            return false;
        };
        let Some(review) = store.review(&key) else {
            return false;
        };
        let Some(comment) = review.get(number) else {
            return false;
        };
        if !files.places.contains_key(&comment.id) {
            return false;
        }
        let writing_id = review.writing.as_ref().map(|writing| writing.id);
        Some((scroll_key(comment, writing_id), writing_id == Some(comment.id)))
    };
    let Some((target_key, focus_editor)) = target else {
        return false;
    };
    app[&PAGE][id].reveal = None;
    tx.scroll_into_view(target_key);
    if focus_editor {
        tx.focus_when_shown(WORDS, false);
    }
    true
}

pub fn notes(app: &App, id: PageId, doc: &str, k: &Kit) -> (Vec<(NoteAnchor, El)>, bool) {
    let (files, store) = (&app[&PAGE][id], &app[&STORE]);
    let review = files.page.review_key().and_then(|key| store.review(&key));
    let actions = actions(id);
    doc_notes(
        review,
        &files.places,
        &files.preview.rendered,
        doc,
        &files.comments,
        font(app),
        &actions,
        k,
    )
}

pub fn bar(app: &App, id: PageId, k: &Kit, p: &Palette) -> Option<El> {
    let (files, store) = (&app[&PAGE][id], &app[&STORE]);
    let key = files.page.review_key()?;
    let review = store.review(&key);
    let doc = match files.page.preview().content() {
        Content::Text {
            document: Some(doc), ..
        } => Some(doc.as_str()),
        _ => None,
    };
    if doc.is_none() && review.is_none() {
        return None;
    }
    let in_preview = doc.is_some() && !preview::is_code(app, id);
    let away_writing = review
        .and_then(|review| review.writing.as_ref())
        .is_some_and(|comment| {
            if !in_preview {
                return true;
            }
            let Some(doc) = doc else { return true };
            let Some(range) = files.places.get(&comment.id).and_then(Place::passage) else {
                return true;
            };
            note_anchor(&files.preview.rendered, doc, range).is_none()
        });
    let sessions = store.group().map_or(&[][..], |group| group.sessions.as_slice());
    let agent = files
        .page
        .agent(store)
        .map(|session| agent_name(sessions, &store.snapshot().state, session));
    let menu_key = id.key(AGENTS);
    let actions = actions(id);
    comments::bar(
        &CommentBar {
            review,
            places: &files.places,
            state: &files.comments,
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
    for id in app[&PAGE].visible() {
        let files = &app[&PAGE][id];
        if !files.comments.agents.is_open() {
            continue;
        }
        let chosen = files.page.agent(store).map(Session::key);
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
            &files.comments.agents,
            move |app: &mut App| &mut app[&PAGE][id].comments.agents,
            options,
            move |app: &mut App, key| {
                if let Some(review_key) = app[&PAGE][id].page.review_key() {
                    app[&STORE].choose_comment_agent(&review_key, key);
                }
            },
            cx,
            over,
        );
    }
}

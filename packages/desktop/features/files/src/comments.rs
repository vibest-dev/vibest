//! Markdown-document-specific wiring onto the shared comments UI in `vibest_ui::comments`.

use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;

use rune::{Cx, El, SelectionChange, TextStyle, Tx};
use rune_kit::Kit;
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
use vibest_ui::comments::{self, CommentActions, CommentBar, CommentBox, CommentHooks, EDITOR, WORDS, agents_overlay};
use vibest_ui::theme::Palette;

use crate::{PAGE, preview};

const AGENTS: &str = "doc-comments-agents";

/// The document text selection that opened the current new inline comment box, kept so Cmd+C copies it while the
/// field is empty and Escape closes the box while leaving the words marked.
#[derive(Clone, Debug)]
pub(crate) struct SavedSelection {
    pub key: String,
    pub copy_text: String,
    pub single_piece: Option<(String, Range<usize>)>,
}

fn font(app: &App) -> TextStyle {
    let settings = app[&FILES].settings();
    code_font(&settings.terminal_font, settings.terminal_font_size as f32)
}

fn actions(id: PageId) -> CommentActions {
    let mut actions = CommentHooks {
        store: &STORE,
        box_mut: Rc::new(move |app: &mut App| &mut app[&PAGE][id].comments),
        key: Rc::new(move |app: &App| app[&PAGE][id].page.review_key()),
        edit: Rc::new(move |app: &mut App, number, tx| edit(app, id, number, tx)),
        open: Rc::new(move |app: &mut App, number, tx| open(app, id, number, tx)),
        send: Rc::new(move |app: &mut App| {
            let page = std::mem::take(&mut app[&PAGE][id].page);
            page.send_comments(&mut app[&STORE]);
            app[&PAGE][id].page = page;
            sync(app, id);
        }),
        after_change: Rc::new(move |app: &mut App| {
            app[&PAGE][id].selection = None;
            sync(app, id);
        }),
        cancel_escape: Some(Rc::new(move |app: &mut App, tx: &mut Tx| cancel_escape(app, id, tx))),
    }
    .actions();
    let keep = actions.keep;
    actions.keep = Rc::new(move |app: &mut App| {
        app[&PAGE][id].selection = None;
        (keep)(app);
    });
    actions
}

fn cancel_escape(app: &mut App, id: PageId, tx: &mut Tx) {
    let Some(key) = app[&PAGE][id].page.review_key() else {
        return;
    };
    let is_new = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .is_some_and(|comment| comment.id == 0);
    let restore = if is_new {
        app[&PAGE][id]
            .selection
            .take()
            .filter(|saved| saved.key == key)
            .and_then(|saved| saved.single_piece)
    } else {
        app[&PAGE][id].selection = None;
        None
    };
    app[&STORE].stop_writing_comment(&key);
    sync(app, id);
    if let Some((piece_key, range)) = restore {
        app[&PAGE][id].suppressed_selection = Some((piece_key.clone(), range.clone()));
        tx.select_text(piece_key, range);
    }
}

fn sync_places(app: &mut App, id: PageId) {
    let key = app[&PAGE][id].page.review_key().unwrap_or_default();
    let review = app[&STORE].review(&key).cloned();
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
}

fn sync_agent(app: &mut App, id: PageId) {
    let key = app[&PAGE][id].page.review_key().unwrap_or_default();
    let data_version = app[&PAGE][id].data_version;
    CommentBox::sync_agent_in(
        app,
        &STORE,
        &key,
        data_version,
        move |app| &app[&PAGE][id].comments,
        move |app| &mut app[&PAGE][id].comments,
        move |app| app[&PAGE][id].page.agent(&app[&STORE]),
    );
}

/// Flushes outgoing field owner if switching, loads the current document review, and recomputes passage places.
pub fn sync(app: &mut App, id: PageId) {
    let key = app[&PAGE][id].page.review_key().unwrap_or_default();
    CommentBox::poll_in(
        app,
        &STORE,
        &key,
        move |app| &app[&PAGE][id].comments,
        move |app| &mut app[&PAGE][id].comments,
    );
    sync_places(app, id);
    sync_agent(app, id);
}

/// Polls shared field ownership and recomputes passage places only on structure changes (never on every typed letter).
pub fn poll(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    let key = app[&PAGE][id].page.review_key().unwrap_or_default();
    let outcome = CommentBox::poll_in(
        app,
        &STORE,
        &key,
        move |app| &app[&PAGE][id].comments,
        move |app| &mut app[&PAGE][id].comments,
    );
    if outcome.structure_changed {
        sync_places(app, id);
    }
    sync_agent(app, id);
    reveal(app, id, tx) || outcome.any()
}

/// Opens the inline comment editor when a pointer selection finishes on words of a Markdown document, keeping the
/// chosen words marked for Cmd+C copying and Escape dismissal.
pub fn on_selection(app: &mut App, id: PageId, md_key: &str, change: &SelectionChange, tx: &mut Tx) {
    if change.dragging() {
        return;
    }
    let Some(selection) = change.selection() else {
        app[&PAGE][id].suppressed_selection = None;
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
        (file, doc.clone(), files.preview.rendered())
    };
    let Some(selected) = selected_passage(&rendered, &doc, md_key, selection) else {
        return;
    };
    if let Some(suppressed) = app[&PAGE][id].suppressed_selection.take()
        && selected.single_piece.as_ref() == Some(&suppressed)
    {
        return;
    }
    let Some(comment) = Comment::on_passage(file_name(&file.path).into(), selected.quote, selected.range, &doc) else {
        return;
    };
    CommentBox::flush_in(
        app,
        &STORE,
        move |app| &app[&PAGE][id].comments,
        move |app| &mut app[&PAGE][id].comments,
    );
    let key = doc_review_key(&file);
    app[&STORE].write_comment(&key, comment);
    app[&PAGE][id].selection = Some(SavedSelection {
        key,
        copy_text: selected.copy_text,
        single_piece: selected.single_piece,
    });
    sync(app, id);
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
    CommentBox::flush_in(
        app,
        &STORE,
        move |app| &app[&PAGE][id].comments,
        move |app| &mut app[&PAGE][id].comments,
    );
    app[&PAGE][id].selection = None;
    ensure_preview(app, id);
    if let Some(key) = app[&PAGE][id].page.review_key() {
        app[&STORE].edit_comment(&key, number);
    }
    sync(app, id);
    app[&PAGE][id].comments.reveal = Some(number);
    reveal(app, id, tx);
    tx.focus_when_shown(WORDS, false);
}

fn open(app: &mut App, id: PageId, number: u64, tx: &mut Tx) {
    ensure_preview(app, id);
    app[&PAGE][id].comments.reveal = Some(number);
    reveal(app, id, tx);
}

fn reveal(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    if preview::is_code(app, id) {
        return false;
    }
    let target = {
        let (files, store) = (&app[&PAGE][id], &app[&STORE]);
        let Some(number) = files.comments.reveal else {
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
    app[&PAGE][id].comments.reveal = None;
    tx.scroll_into_view(target_key);
    if focus_editor {
        tx.focus_when_shown(WORDS, false);
    }
    true
}

pub fn notes(app: &App, id: PageId, doc: &str, k: &Kit) -> (Vec<(NoteAnchor, El)>, bool) {
    let (files, store) = (&app[&PAGE][id], &app[&STORE]);
    let key = files.page.review_key().unwrap_or_default();
    let review = store.review(&key);
    let copy_on_empty = files
        .selection
        .as_ref()
        .filter(|saved| saved.key == key)
        .map(|saved| saved.copy_text.clone())
        .or_else(|| {
            review
                .and_then(|review| review.writing.as_ref())
                .filter(|comment| comment.id == 0)
                .and_then(Comment::passage)
                .map(|passage| passage.quote.clone())
        });
    let actions = actions(id);
    let rendered = files.preview.rendered();
    doc_notes(
        review,
        &files.places,
        &rendered,
        doc,
        &files.comments,
        font(app),
        copy_on_empty,
        &actions,
        k,
    )
}

pub fn bar(app: &App, id: PageId, k: &Kit, p: &Palette) -> Option<El> {
    let (files, store) = (&app[&PAGE][id], &app[&STORE]);
    let key = files.page.review_key()?;
    let review = store.review(&key)?;
    let doc = match files.page.preview().content() {
        Content::Text {
            document: Some(doc), ..
        } => Some(doc.as_str()),
        _ => None,
    };
    let in_preview = doc.is_some() && !preview::is_code(app, id);
    let away_writing = review.writing.as_ref().is_some_and(|comment| {
        if !in_preview {
            return true;
        }
        let Some(doc) = doc else { return true };
        let Some(range) = files.places.get(&comment.id).and_then(Place::passage) else {
            return true;
        };
        note_anchor(&files.preview.rendered(), doc, range).is_none()
    });
    let menu_key = id.key(AGENTS);
    let actions = actions(id);
    comments::bar(
        &CommentBar {
            review: Some(review),
            places: &files.places,
            state: &files.comments,
            code_font: font(app),
            agent: files.comments.bar_agent(),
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
    for id in app[&PAGE].visible() {
        let files = &app[&PAGE][id];
        if !files.comments.agents.is_open() {
            continue;
        }
        let chosen = files.page.agent(&app[&STORE]).map(Session::key);
        let menu_key = id.key(AGENTS);
        agents_overlay(
            app,
            &STORE,
            &menu_key,
            &files.comments.agents,
            chosen,
            now(),
            move |app: &mut App| &mut app[&PAGE][id].comments.agents,
            move |app: &App| app[&PAGE][id].page.review_key(),
            move |app: &mut App| sync_agent(app, id),
            cx,
            over,
        );
    }
}

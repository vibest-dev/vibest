//! Text-file and Markdown-document wiring onto the shared comments UI in `vibest_ui::comments`.

use std::collections::HashMap;
use std::ops::{Range, RangeInclusive};
use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, LineFill, SelectionChange, TextStyle, Tx};
use rune_kit::Kit;
use rune_kit::code_editor::{CodeEditor, GutterEvent, GutterPhase};
use rune_kit::line_selection::{LineEvent, LineSelection};
use vibest_client::live::now;
use vibest_client::panel_pages::PageId;
use vibest_client::preview::Content;
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::comments::{Anchor, Comment, Place};
use vibest_state::model::Session;
use vibest_state::panel_tabs::file_name;
use vibest_ui::changed::code_font;
use vibest_ui::comments::code::{
    RoomKey, code_fills, code_rooms, comment_range_for, is_writing_placed, lines_of_edit_selection, plus_button,
    plus_lines, selected_line_range, visible_room_spans,
};
use vibest_ui::comments::markdown::{NoteAnchor, doc_notes, note_anchor, scroll_key, selected_passage};
use vibest_ui::comments::{
    self, CommentActions, CommentBar, CommentBox, CommentHooks, EDITOR, WORDS, agents_overlay_in,
};
use vibest_ui::style::SPACING_4;
use vibest_ui::theme::Palette;

use crate::preview::Target;
use crate::{PAGE, standalone};

pub(crate) const AGENTS: &str = "doc-comments-agents";

/// The document text selection that opened the current new inline comment box, kept so Cmd+C copies it while the
/// field is empty and Escape closes the box while leaving the words marked.
#[derive(Clone, Debug)]
pub(crate) struct SavedSelection {
    pub key: String,
    pub copy_text: String,
    pub single_piece: Option<(String, Range<usize>)>,
}

pub(crate) fn font(app: &App) -> TextStyle {
    let settings = app[&FILES].settings();
    code_font(&settings.terminal_font, settings.terminal_font_size as f32)
}

pub(crate) fn actions_target(target: Target) -> CommentActions {
    let mut actions = CommentHooks {
        store: &STORE,
        box_mut: Rc::new(move |app: &mut App| target.comments_mut(app)),
        key: Rc::new(move |app: &App| target.review_key(app)),
        edit: Rc::new(move |app: &mut App, number, tx| edit_target(app, target, number, tx)),
        open: Rc::new(move |app: &mut App, number, tx| open_target(app, target, number, tx)),
        send: Rc::new(move |app: &mut App| {
            if target == Target::Slot {
                return;
            }
            crate::web::send_comments(app, target);
            sync_target(app, target);
        }),
        after_change: Rc::new(move |app: &mut App| {
            target.doc_mut(app).selection = None;
            crate::web::reconcile(app, target);
            sync_target(app, target);
        }),
        cancel_escape: Some(Rc::new(move |app: &mut App, tx: &mut Tx| {
            cancel_escape_target(app, target, tx)
        })),
    }
    .actions();
    let keep = actions.keep;
    actions.keep = Rc::new(move |app: &mut App| {
        target.doc_mut(app).selection = None;
        (keep)(app);
    });
    actions
}

pub(crate) fn cancel_escape_target(app: &mut App, target: Target, tx: &mut Tx) {
    let Some(key) = target.review_key(app) else {
        return;
    };
    let is_new_passage = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .is_some_and(|comment| comment.id == 0 && comment.passage().is_some());
    let restore = if is_new_passage {
        target
            .doc_mut(app)
            .selection
            .take()
            .filter(|saved| saved.key == key)
            .and_then(|saved| saved.single_piece)
    } else {
        target.doc_mut(app).selection = None;
        None
    };
    app[&STORE].stop_writing_comment(&key);
    crate::web::reconcile(app, target);
    sync_target(app, target);
    if let Some((piece_key, range)) = restore {
        target.doc_mut(app).suppressed_selection = Some((piece_key.clone(), range.clone()));
        tx.select_text(piece_key, range);
    }
}

pub(crate) fn flush_target(app: &mut App, target: Target) {
    CommentBox::flush_in(
        app,
        &STORE,
        move |app| target.comments(app),
        move |app| target.comments_mut(app),
    );
}

pub(crate) fn sync_places_target(app: &mut App, target: Target) {
    let key = target.review_key(app).unwrap_or_default();
    let review = app[&STORE].review(&key).cloned();
    let mut places = HashMap::new();
    if let Some(review) = &review {
        let text_content = match target.preview(app).content() {
            Content::Text { text, document } => Some((text.as_str(), document.as_deref())),
            _ => None,
        };
        for comment in review.all() {
            let place = match &comment.anchor {
                Anchor::Page(page) => crate::web::place_of(app, page.mark_id),
                _ => text_content.and_then(|(text, doc)| comment.place_in_text(text, doc)),
            };
            if let Some(place) = place {
                places.insert(comment.id, place);
            }
        }
    }
    *target.places_mut(app) = places;
}

fn sync_agent_target(app: &mut App, target: Target) {
    if target == Target::Slot {
        return;
    }
    let key = target.review_key(app).unwrap_or_default();
    let data_version = target.data_version(app);
    CommentBox::sync_agent_in(
        app,
        &STORE,
        &key,
        data_version,
        move |app| target.comments(app),
        move |app| target.comments_mut(app),
        move |app| target.agent(app),
    );
}

/// Flushes outgoing field owner if switching, loads the current document review, and recomputes places.
pub fn sync(app: &mut App, id: PageId) {
    sync_target(app, Target::Page(id));
}

pub(crate) fn sync_target(app: &mut App, target: Target) {
    let key = target.review_key(app).unwrap_or_default();
    CommentBox::poll_in(
        app,
        &STORE,
        &key,
        move |app| target.comments(app),
        move |app| target.comments_mut(app),
    );
    sync_places_target(app, target);
    sync_agent_target(app, target);
    if let Target::Page(id) = target {
        crate::tree::sync_reviews(app, id);
    }
}

/// Polls shared field ownership and recomputes places only on structure changes (never on every typed letter).
pub fn poll(app: &mut App, id: PageId, now: f64, tx: &mut Tx) -> bool {
    poll_target(app, Target::Page(id), now, tx)
}

pub(crate) fn poll_target(app: &mut App, target: Target, now: f64, tx: &mut Tx) -> bool {
    let key = target.review_key(app).unwrap_or_default();
    let outcome = match target {
        Target::Page(_) => CommentBox::poll_throttled_in(
            app,
            &STORE,
            &key,
            now,
            tx,
            |app, delay| app[&STORE].work().after_ready(delay),
            move |app| target.comments(app),
            move |app| target.comments_mut(app),
        ),
        Target::Slot => CommentBox::poll_in(
            app,
            &STORE,
            &key,
            move |app| target.comments(app),
            move |app| target.comments_mut(app),
        ),
    };
    if outcome.structure_changed {
        sync_places_target(app, target);
    }
    sync_agent_target(app, target);
    let revealed = reveal(app, target, tx);
    revealed || outcome.any()
}

/// Opens the inline comment editor when a pointer selection finishes on words of a Markdown document, keeping the
/// chosen words marked for Cmd+C copying and Escape dismissal.
pub(crate) fn on_selection(app: &mut App, target: Target, md_key: &str, change: &SelectionChange, tx: &mut Tx) {
    if change.dragging() {
        return;
    }
    let Some(selection) = change.selection() else {
        target.doc_mut(app).suppressed_selection = None;
        return;
    };
    let (file, doc, selected) = {
        let Some(file) = target.file(app).cloned() else {
            return;
        };
        let Content::Text {
            document: Some(doc), ..
        } = target.preview(app).content()
        else {
            return;
        };
        let Some(selected) = selected_passage(&target.shown(app).rendered(), doc, md_key, selection) else {
            return;
        };
        (file, doc.clone(), selected)
    };
    if let Some(suppressed) = target.doc_mut(app).suppressed_selection.take()
        && selected.single_piece.as_ref() == Some(&suppressed)
    {
        return;
    }
    let Some(comment) = Comment::on_passage(file_name(&file.path).into(), selected.quote, selected.range, &doc) else {
        return;
    };
    flush_target(app, target);
    let key = target.review_key_for(app, &file);
    let session = (target != Target::Slot)
        .then(|| target.agent(app).map(Session::key))
        .flatten();
    app[&STORE].write_comment(&key, comment);
    app[&STORE].note_comment_session(&key, session);
    target.doc_mut(app).selection = Some(SavedSelection {
        key,
        copy_text: selected.copy_text,
        single_piece: selected.single_piece,
    });
    sync_target(app, target);
    tx.scroll_into_view(EDITOR);
    tx.focus_when_shown(WORDS, false);
}

fn write_on_lines(app: &mut App, target: Target, lines: RangeInclusive<usize>, tx: &mut Tx) {
    let (file, text) = {
        let Some(file) = target.file(app).cloned() else {
            return;
        };
        let Content::Text { text, .. } = target.preview(app).content() else {
            return;
        };
        (file, text.clone())
    };
    let Some(comment) = Comment::on_text_lines(file_name(&file.path).into(), lines.clone(), &text) else {
        return;
    };
    flush_target(app, target);
    target.doc_mut(app).selection = None;
    target.doc_mut(app).line_selection = LineSelection::default();
    let caret = target.shown(app).code.focus;
    target.shown_mut(app).code.set_caret(caret);
    target.shown_mut(app).unfold_lines(&lines);
    let key = target.review_key_for(app, &file);
    let session = (target != Target::Slot)
        .then(|| target.agent(app).map(Session::key))
        .flatten();
    app[&STORE].write_comment(&key, comment);
    app[&STORE].note_comment_session(&key, session);
    sync_target(app, target);
    tx.scroll_into_view(EDITOR);
    tx.focus_when_shown(WORDS, false);
}

fn on_code_gutter(app: &mut App, target: Target, ev: GutterEvent) -> bool {
    let line_count = target.shown(app).line_count();
    if line_count == 0 {
        return true;
    }
    if ev.phase == GutterPhase::Down && ev.line >= line_count {
        return true;
    }
    let clamped = GutterEvent {
        line: ev.line.min(line_count - 1),
        anchor_line: ev.anchor_line.min(line_count - 1),
        ..ev
    };
    if ev.phase == GutterPhase::Up {
        let unselect = clamped.line == clamped.anchor_line
            && matches!(target.doc(app).line_selection, LineSelection::Unselecting { .. });
        if unselect {
            target.doc_mut(app).line_selection = LineSelection::default();
            let caret = target.shown(app).code.focus;
            target.shown_mut(app).code.set_caret(caret);
        } else {
            let synced = lines_of_edit_selection(&target.shown(app).code, &target.shown(app).lines);
            let _ = target
                .doc_mut(app)
                .line_selection
                .step(LineEvent::Set(synced), |_| None);
        }
    } else {
        let _ = target
            .doc_mut(app)
            .line_selection
            .step(clamped.to_line_event(), |&n| Some(n));
    }
    false
}

fn on_code_hover(app: &mut App, target: Target, hovered: Option<usize>, tx: &mut Tx) {
    let line_count = target.shown(app).line_count();
    let next = hovered.filter(|&line| line < line_count);
    if target.doc(app).hovered_line != next {
        target.doc_mut(app).hovered_line = next;
    } else {
        tx.live_only();
    }
}

fn on_code_key(app: &mut App, target: Target, event: &KeyEvent, tx: &mut Tx) -> bool {
    if !target.shown(app).code.focused {
        return false;
    }
    let line_count = target.shown(app).line_count();
    let Some(range) = selected_line_range(&target.doc(app).line_selection, line_count) else {
        return false;
    };
    match event.key {
        Key::Enter => {
            write_on_lines(app, target, range, tx);
            true
        }
        Key::Escape => {
            target.doc_mut(app).line_selection = LineSelection::default();
            let caret = target.shown(app).code.focus;
            target.shown_mut(app).code.set_caret(caret);
            true
        }
        _ => false,
    }
}

/// Sorted `(0-based source line, total height)` spans of visible inline comment rooms for `target`.
pub(crate) fn visible_rooms(app: &App, target: Target) -> Vec<(usize, f32)> {
    let Some(key) = target.review_key(app) else {
        return vec![];
    };
    visible_room_spans(
        app[&STORE].review(&key),
        target.places(app),
        target.shown(app).folds(),
        &target.doc(app).room_heights,
    )
}

/// Attaches line selection, `+` buttons, comment highlights, and inline comment rooms to a `CodeEditor`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn attach_code(
    app: &App,
    target: Target,
    mut code: CodeEditor,
    marked: Option<LineFill>,
    room_w: f32,
    gutter: f32,
    k: &Kit,
    p: &Palette,
) -> CodeEditor {
    let shown = target.shown(app);
    let doc = target.doc(app);
    let key = target.review_key(app).unwrap_or_default();
    let review = app[&STORE].review(&key);
    let line_count = shown.line_count();
    let (comment_fills, gutter_fills) = code_fills(&shown.lines, review, target.places(app), &doc.line_selection, p);
    let line_fills: Vec<LineFill> = marked.into_iter().chain(comment_fills).collect();
    code = code
        .line_fills(line_fills)
        .gutter_line_fills(gutter_fills)
        .on_gutter_press(move |app: &mut App, ev: GutterEvent, _| on_code_gutter(app, target, ev))
        .on_input_selection(move |app: &mut App, _| {
            let line_sel = &mut target.doc_mut(app).line_selection;
            if !line_sel.tracking() && line_sel.selected().is_some() {
                *line_sel = LineSelection::default();
            }
        })
        .on_line_hover(move |app: &mut App, line: Option<usize>, tx: &mut Tx| on_code_hover(app, target, line, tx))
        .on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| on_code_key(app, target, event, tx));
    for line in plus_lines(doc.hovered_line, &doc.line_selection, line_count) {
        let button = plus_button(line, k, p, move |app: &mut App, tx: &mut Tx| {
            let count = target.shown(app).line_count();
            if tx.mods().shift
                && let Some(anchor) = lines_of_edit_selection(&target.shown(app).code, &target.shown(app).lines)
                    .map(|sel| sel.start as usize)
            {
                if line < count {
                    let goal = line + 1;
                    let bytes = target
                        .shown(app)
                        .lines
                        .byte_range(&(anchor.min(goal)..=anchor.max(goal)));
                    {
                        let shown = target.shown_mut(app);
                        shown.code.focused = true;
                        if goal >= anchor {
                            shown.code.set_selection(bytes.start, bytes.end);
                        } else {
                            shown.code.set_selection(bytes.end, bytes.start);
                        }
                    }
                    let synced = lines_of_edit_selection(&target.shown(app).code, &target.shown(app).lines);
                    let _ = target
                        .doc_mut(app)
                        .line_selection
                        .step(LineEvent::Set(synced), |_| None);
                }
                return;
            }
            if let Some(range) = comment_range_for(&target.doc(app).line_selection, line, count) {
                write_on_lines(app, target, range, tx);
            }
        });
        code = code.line_button(line, button);
    }
    let unwrapped_width = (!shown.wraps()).then(|| (room_w - gutter - SPACING_4).max(160.0));
    let actions = actions_target(target);
    let (rooms, _) = code_rooms(
        review,
        target.places(app),
        shown.folds(),
        target.comments(app),
        &doc.room_heights,
        unwrapped_width,
        font(app),
        &actions,
        move |app: &mut App, room_key: RoomKey, measured: f32, tx: &mut Tx| {
            let prev = target.doc(app).room_heights.get(&room_key).copied();
            if prev.is_none_or(|old| (old - measured).abs() > 0.5) {
                target.doc_mut(app).room_heights.insert(room_key, measured);
            } else {
                tx.live_only();
            }
        },
        k,
    );
    for room in rooms {
        code = code.line_room(room.line, room.height, room.el);
    }
    code
}

fn ensure_mode_for(app: &mut App, target: Target, number: u64) {
    let want_source = {
        let has_preview = matches!(target.preview(app).content(), Content::Text { document: Some(_), .. })
            || crate::web::has_page(app, target);
        if !has_preview {
            return;
        }
        let Some(key) = target.review_key(app) else {
            return;
        };
        match app[&STORE].review(&key).and_then(|review| review.get(number)) {
            Some(comment) if comment.text_lines().is_some() => true,
            Some(comment) if comment.passage().is_some() || comment.page().is_some() => false,
            _ => return,
        }
    };
    target.set_md_source(app, want_source);
}

pub(crate) fn edit_target(app: &mut App, target: Target, number: u64, tx: &mut Tx) {
    flush_target(app, target);
    target.doc_mut(app).selection = None;
    target.doc_mut(app).line_selection = LineSelection::default();
    ensure_mode_for(app, target, number);
    let is_page_comment = target.review_key(app).is_some_and(|key| {
        let is_page = app[&STORE]
            .review(&key)
            .and_then(|review| review.get(number))
            .is_some_and(|comment| comment.page().is_some());
        app[&STORE].edit_comment(&key, number);
        is_page
    });
    crate::web::reconcile(app, target);
    sync_target(app, target);
    if is_page_comment {
        crate::web::reveal_mark(app, target, number);
    } else {
        target.comments_mut(app).reveal = Some(number);
        reveal(app, target, tx);
    }
    tx.focus_when_shown(WORDS, false);
}

pub(crate) fn open_target(app: &mut App, target: Target, number: u64, tx: &mut Tx) {
    ensure_mode_for(app, target, number);
    let is_page_comment = target
        .review_key(app)
        .and_then(|key| app[&STORE].review(&key)?.get(number))
        .is_some_and(|comment| comment.page().is_some());
    if is_page_comment {
        edit_target(app, target, number, tx);
        return;
    }
    target.comments_mut(app).reveal = Some(number);
    reveal(app, target, tx);
}

fn reveal(app: &mut App, target: Target, tx: &mut Tx) -> bool {
    let in_code = target.is_code(app);
    let wanted = {
        let store = &app[&STORE];
        let Some(number) = target.comments(app).reveal else {
            return false;
        };
        let Some(key) = target.review_key(app) else {
            return false;
        };
        let Some(review) = store.review(&key) else {
            return false;
        };
        let Some(comment) = review.get(number) else {
            return false;
        };
        let Some(place) = target.places(app).get(&comment.id) else {
            return false;
        };
        let unfold = match (in_code, place) {
            (true, Place::TextLines(range)) => Some(range.clone()),
            (false, Place::Passage(_)) => None,
            _ => return false,
        };
        let writing_id = review.writing.as_ref().map(|writing| writing.id);
        Some((scroll_key(comment, writing_id), writing_id == Some(comment.id), unfold))
    };
    let Some((target_key, focus_editor, unfold)) = wanted else {
        return false;
    };
    if target == Target::Slot && in_code && !target.shown(app).has_layout() {
        return false;
    }
    if let Some(range) = unfold
        && target.shown_mut(app).unfold_lines(&range)
    {
        return true;
    }
    target.comments_mut(app).reveal = None;
    if target == Target::Slot {
        tx.scroll_center(target_key);
    } else {
        tx.scroll_into_view(target_key);
    }
    if focus_editor {
        tx.focus_when_shown(WORDS, false);
    }
    true
}

pub(crate) fn notes(app: &App, target: Target, doc: &str, k: &Kit) -> (Vec<(NoteAnchor, El)>, bool) {
    let key = target.review_key(app).unwrap_or_default();
    let review = app[&STORE].review(&key);
    let copy_on_empty = target
        .doc(app)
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
    let actions = actions_target(target);
    let rendered = target.shown(app).rendered();
    doc_notes(
        review,
        target.places(app),
        &rendered,
        doc,
        target.comments(app),
        font(app),
        copy_on_empty,
        &actions,
        k,
    )
}

pub fn bar(app: &App, id: PageId, k: &Kit, p: &Palette) -> Option<El> {
    bar_target(app, Target::Page(id), k, p)
}

pub(crate) fn bar_target(app: &App, target: Target, k: &Kit, p: &Palette) -> Option<El> {
    if target == Target::Slot || crate::web::is_shown(app, target) {
        return None;
    }
    let store = &app[&STORE];
    let key = target.review_key(app)?;
    let review = store.review(&key)?;
    let away_writing = review.writing.as_ref().is_some_and(|comment| {
        if target.is_code(app) {
            return !is_writing_placed(review, target.places(app), target.shown(app).folds());
        }
        let Content::Text {
            document: Some(doc), ..
        } = target.preview(app).content()
        else {
            return true;
        };
        let Some(range) = target.places(app).get(&comment.id).and_then(Place::passage) else {
            return true;
        };
        note_anchor(&target.shown(app).rendered(), doc, range).is_none()
    });
    let menu_key = target.key(AGENTS);
    let actions = actions_target(target);
    let state = target.comments(app);
    comments::bar(
        &CommentBar {
            review: Some(review),
            places: target.places(app),
            state,
            code_font: font(app),
            agent: state.bar_agent(),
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
    let targets = app[&PAGE]
        .visible()
        .map(Target::Page)
        .chain(app[&standalone::SLOT].is_open().then_some(Target::Slot));
    for target in targets {
        let state = target.comments(app);
        if !state.agents.is_open() {
            continue;
        }
        let Some(file) = target.file(app) else { continue };
        let chosen = target.agent(app).map(Session::key);
        let sessions = app[&STORE].document_sessions(file);
        let menu_key = target.key(AGENTS);
        agents_overlay_in(
            app,
            &STORE,
            sessions,
            &menu_key,
            &state.agents,
            chosen,
            now(),
            move |app: &mut App| &mut target.comments_mut(app).agents,
            move |app: &App| target.review_key(app),
            move |app: &mut App| sync_agent_target(app, target),
            cx,
            over,
        );
    }
}

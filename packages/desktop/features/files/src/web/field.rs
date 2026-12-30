//! Floating comment field and interaction handlers over a live HTML page: Comment button, `C` shortcut, field
//! placement and actions (Add, Send, Esc, widen/narrow, remove, agent chooser), and settle-on-leave.

use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, Mods, Tx};
use rune_kit::{Kit, MenuState};
use vibest_client::store::{STORE, doc_review_key};
use vibest_kernel::App;
use vibest_state::comments::{Comment, FieldSide};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::comments::{self, ReviewStore, WORDS};
use vibest_ui::marks::{
    self, FIELD_MIN_HEIGHT, FIELD_OPEN_HEIGHT, FieldActions, FieldAgent, FieldView, Placement, field, field_host,
    field_width, outline_rect,
};
use vibest_ui::parts::pill;

use super::WEB;
use super::marks::{capture_key, is_gone, part_name, reconcile, rest_key, visible_viewport};
use super::page::{Live, Phase};
use crate::preview::Target;

fn button_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-comment".into(),
        Target::Slot(slot) => format!("hub-page-comment-{slot}"),
    }
}

pub(super) fn field_key(id: Target, mark_id: u64) -> String {
    match id {
        Target::Page(_) => format!("page-field-{mark_id}"),
        Target::Slot(slot) => format!("hub-page-field-{slot}-{mark_id}"),
    }
}

fn field_host_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-field-host".into(),
        Target::Slot(slot) => format!("hub-page-field-host-{slot}"),
    }
}

/// The "Comment" toggle button in the file header, shown when the live HTML page is loaded.
pub(crate) fn button(app: &App, id: Target, k: &Kit) -> Option<El> {
    let live = app[&WEB].live.get(&id)?;
    if !live.is_settled || matches!(live.phase, Phase::Failed(_)) {
        return None;
    }
    Some(
        pill("Comment", live.pointing)
            .on_press(move |app: &mut App, tx: &mut Tx| toggle(app, id, tx))
            .build(k)
            .key(button_key(id)),
    )
}

/// Handles `C` when the panel (not the page or any text field) has the keyboard.
pub(crate) fn on_key(app: &mut App, id: Target, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.mods != Mods::NONE {
        return false;
    }
    let Key::Text(ch) = &event.key else {
        return false;
    };
    if !ch.eq_ignore_ascii_case("c") || !super::is_shown(app, id) {
        return false;
    }
    let ready = app[&WEB]
        .live
        .get(&id)
        .is_some_and(|live| live.is_settled && !matches!(live.phase, Phase::Failed(_)));
    if !ready {
        return false;
    }
    toggle(app, id, tx);
    true
}

pub(super) fn focus_layer(app: &App, id: Target, tx: &mut Tx) {
    let key = if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
        capture_key(id)
    } else {
        rest_key(id)
    };
    tx.focus_when_shown(key, false);
}

pub(super) fn toggle(app: &mut App, id: Target, tx: &mut Tx) {
    let was_marking = app[&WEB].live.get(&id).is_some_and(|live| live.pointing);
    if was_marking {
        settle_writing(app, id, false);
    }
    let next = {
        let Some(live) = app[&WEB].live.get_mut(&id) else {
            return;
        };
        live.over = None;
        live.pointing = !was_marking;
        if !live.pointing {
            live.page.run("vibest.clearOver()");
        }
        live.pointing
    };
    if next {
        tx.focus_when_shown(capture_key(id), false);
    } else {
        tx.focus_when_shown(rest_key(id), false);
    }
}

/// Keeps the active page comment's words into `ReviewStore` (or removes it if empty) and closes its field.
pub(super) fn settle_writing(app: &mut App, id: Target, sent: bool) {
    app[&WEB].marks.exit_sent.insert(id, sent);
    id.comments_mut(app).agents = MenuState::default();
    crate::comments::flush_target(app, id);
    let Some(key) = id.review_key(app) else { return };
    let is_page = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .is_some_and(|comment| comment.page().is_some());
    if is_page {
        app[&STORE].keep_writing_comment(&key);
        reconcile(app, id);
        crate::comments::sync_target(app, id);
    }
}

/// Settles any open page comment when leaving the live page (switching file, tab, Source, or closing the panel).
pub(super) fn settle_on_leave(app: &mut App, id: Target) {
    let Some(file) = app[&WEB].live.get(&id).map(|live| live.file.clone()) else {
        return;
    };
    crate::comments::flush_target(app, id);
    let key = doc_review_key(&file);
    let is_page = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .is_some_and(|comment| comment.page().is_some());
    if is_page {
        app[&STORE].keep_writing_comment(&key);
        reconcile(app, id);
        crate::comments::sync_target(app, id);
    }
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.pointing = false;
        live.over = None;
    }
    app[&WEB].marks.hovered_badge.remove(&id);
    app[&WEB].marks.exit_sent.remove(&id);
}

pub(super) fn widen_open(app: &mut App, id: Target, tx: &mut Tx) {
    let Some(key) = id.review_key(app) else { return };
    let mark_id = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .and_then(Comment::page)
        .map(|page| page.mark_id);
    if let (Some(mark_id), Some(live)) = (mark_id, app[&WEB].live.get(&id)) {
        live.page.run(&format!("vibest.widen({mark_id})"));
        tx.focus_when_shown(WORDS, false);
    }
}

pub(super) fn narrow_open(app: &mut App, id: Target, tx: &mut Tx) {
    let Some(key) = id.review_key(app) else { return };
    let mark_id = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .and_then(Comment::page)
        .map(|page| page.mark_id);
    if let Some(mark_id) = mark_id
        && app[&WEB].marks.can_narrow.get(&mark_id).copied().unwrap_or(false)
        && let Some(live) = app[&WEB].live.get(&id)
    {
        live.page.run(&format!("vibest.narrow({mark_id})"));
        tx.focus_when_shown(WORDS, false);
    }
}

pub(super) fn remove_open(app: &mut App, id: Target, tx: &mut Tx) {
    app[&WEB].marks.exit_sent.insert(id, false);
    id.comments_mut(app).agents = MenuState::default();
    let Some(key) = id.review_key(app) else { return };
    let open = app[&STORE].review(&key).and_then(|review| {
        review
            .writing
            .as_ref()
            .filter(|comment| comment.page().is_some())
            .map(|comment| comment.id)
    });
    match open {
        Some(0) => app[&STORE].stop_writing_comment(&key),
        Some(comment_id) => app[&STORE].remove_comment(&key, comment_id),
        None => return,
    }
    reconcile(app, id);
    crate::comments::sync_target(app, id);
    focus_layer(app, id, tx);
}

fn add_from_field(app: &mut App, id: Target, tx: &mut Tx) {
    settle_writing(app, id, false);
    focus_layer(app, id, tx);
}

fn send_from_field(app: &mut App, id: Target, tx: &mut Tx) {
    let Some(file) = app[&WEB].live.get(&id).map(|live| live.file.clone()) else {
        return;
    };
    match field_agent_of(app, id, &file) {
        FieldAgent::Unchosen => {
            id.comments_mut(app).agents = MenuState::with_open(true);
        }
        FieldAgent::None => {
            settle_writing(app, id, false);
            focus_layer(app, id, tx);
        }
        FieldAgent::Chosen { .. } => {
            settle_writing(app, id, true);
            if let Some(live) = app[&WEB].live.get_mut(&id) {
                live.pointing = false;
                live.over = None;
                live.page.run("vibest.clearOver()");
            }
            super::sending::send_comments(app, id);
            crate::comments::sync_target(app, id);
            tx.focus_when_shown(rest_key(id), false);
        }
    }
}

pub(super) fn escape_layer(app: &mut App, id: Target, tx: &mut Tx) {
    if id.comments(app).agents.is_open() {
        id.comments_mut(app).agents = MenuState::default();
        tx.focus_when_shown(WORDS, false);
        return;
    }
    let has_open_field = id.review_key(app).is_some_and(|key| {
        app[&STORE]
            .review(&key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.page().is_some())
    });
    if has_open_field {
        settle_writing(app, id, false);
        focus_layer(app, id, tx);
        return;
    }
    if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
        toggle(app, id, tx);
    }
}

fn field_agent_of(app: &App, id: Target, file: &PanelFile) -> FieldAgent {
    let store = &app[&STORE];
    if let Some(session) = id.agent(app) {
        let (name, machine) = comments::agent_name(store.sessions_for_session(session), store.watched(), session);
        FieldAgent::Chosen {
            harness: session.session.harness.clone(),
            name,
            machine,
        }
    } else if !store.document_sessions(file).is_empty() {
        FieldAgent::Unchosen
    } else {
        FieldAgent::None
    }
}

/// The floating comment field host over the live page (always mounted once settled so field exit transitions play).
pub(super) fn view(app: &App, id: Target, live: &Live, size: [f32; 2], cx: &Cx<App>, k: &Kit) -> El {
    let viewport = visible_viewport(live, size);
    let exit_sent = app[&WEB].marks.exit_sent.get(&id).copied().unwrap_or(false);
    let active = build_open_field(app, id, live, viewport, cx, k);
    field_host(&field_host_key(id), viewport, exit_sent, active)
}

fn build_open_field(app: &App, id: Target, live: &Live, viewport: [f32; 2], cx: &Cx<App>, k: &Kit) -> Option<El> {
    let review_key = doc_review_key(&live.file);
    let review = app[&STORE].review(&review_key)?;
    let writing = review.writing.as_ref().filter(|comment| comment.page().is_some())?;
    let page = writing.page()?;
    let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten();
    let gone = is_gone(app, page.mark_id);
    if rect.is_none() && !gone {
        return None;
    }
    let width = field_width(viewport);
    let placement = Placement::viewport(viewport);
    let state = id.comments(app);
    let has_words = !state.words.text_with_preedit().trim().is_empty();
    let fk = field_key(id, page.mark_id);
    let est_h = cx
        .layout_size(&fk)
        .map_or(if has_words { FIELD_OPEN_HEIGHT } else { FIELD_MIN_HEIGHT }, |s| s[1]);
    let outline = rect.map(|r| outline_rect(r.array()));
    let place = app[&WEB].marks.places.get(&page.mark_id).copied();
    let at = marks::field_place(outline, place, placement, [width, est_h])?;
    let side = place.map_or(FieldSide::Below, |p| p.side);
    let other_unsent = review
        .comments
        .iter()
        .filter(|comment| comment.is_unsent() && comment.id != writing.id)
        .count();
    let send_count = other_unsent + usize::from(has_words);
    let menu_key = id.key(crate::comments::AGENTS);
    let name = part_name(writing, gone);
    let actions = FieldActions {
        edit_words: Rc::new(move |app: &mut App| &mut id.comments_mut(app).words),
        on_add: Rc::new(move |app: &mut App, tx: &mut Tx| add_from_field(app, id, tx)),
        on_send: Rc::new(move |app: &mut App, tx: &mut Tx| send_from_field(app, id, tx)),
        on_escape: Rc::new(move |app: &mut App, tx: &mut Tx| escape_layer(app, id, tx)),
        on_widen: Rc::new(move |app: &mut App, tx: &mut Tx| widen_open(app, id, tx)),
        on_narrow: Rc::new(move |app: &mut App, tx: &mut Tx| narrow_open(app, id, tx)),
        on_toggle_agents: Rc::new(move |app: &mut App| {
            let agents = &mut id.comments_mut(app).agents;
            *agents = MenuState::with_open(!agents.is_open());
        }),
    };
    Some(field(
        &FieldView {
            key: &fk,
            words_key: WORDS,
            menu_key: &menu_key,
            part_name: &name,
            words: &state.words,
            agent: field_agent_of(app, id, &live.file),
            agents_open: state.agents.is_open(),
            send_count,
            at,
            width,
            side,
        },
        &actions,
        k,
    ))
}

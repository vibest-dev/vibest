//! Floating comment field and interaction handlers over a live HTML page: Comment button, `C` shortcut, field
//! placement and actions (Add, Send, Esc, widen/narrow, remove, agent chooser), and settle-on-leave.

use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, Mods, Tx};
use rune_kit::{Kit, MenuState};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::comments::{Comment, FieldSide, PageShape};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::comments::{self, ReviewStore, WORDS};
use vibest_ui::marks::{
    self, FIELD_MIN_HEIGHT, FIELD_OPEN_HEIGHT, FieldActions, FieldAgent, FieldMode, FieldView, Placement, Tool,
    clear_draft, comment_button, comment_button_compact, field, field_host, field_width, is_drawing, preview_button,
};

use super::WEB;
use super::bar;
use super::feedback;
use super::marks::{capture_key, is_gone, part_name, reconcile, rest_key, shape_anchor, visible_viewport};
use super::page::{Live, Phase};
use crate::preview::Target;

fn button_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-comment".into(),
        Target::Slot => "hub-page-comment-0".into(),
    }
}

fn preview_button_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-preview".into(),
        Target::Slot => "hub-page-preview-0".into(),
    }
}

pub(super) fn field_key(id: Target, mark_id: u64) -> String {
    match id {
        Target::Page(_) => format!("page-field-{mark_id}"),
        Target::Slot => format!("hub-page-field-0-{mark_id}"),
    }
}

fn field_host_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-field-host".into(),
        Target::Slot => "hub-page-field-host-0".into(),
    }
}

/// The **Comment** toggle button in a live HTML page header, or the **Preview** button in its Source header.
pub(crate) fn button(app: &App, id: Target, k: &Kit) -> Option<El> {
    if !super::has_page(app, id) {
        return None;
    }
    if id.md_source(app) {
        if id == Target::Slot {
            return None;
        }
        return Some(preview_button(
            &preview_button_key(id),
            move |app: &mut App, _| id.set_md_source(app, false),
            k,
        ));
    }
    let live = app[&WEB].live.get(&id)?;
    if !live.is_settled || matches!(live.phase, Phase::Failed(_)) {
        return None;
    }
    match id {
        Target::Slot => Some(comment_button_compact(
            &button_key(id),
            live.pointing,
            move |app: &mut App, tx: &mut Tx| toggle(app, id, tx),
            k,
        )),
        Target::Page(_) => Some(comment_button(
            &button_key(id),
            live.pointing,
            move |app: &mut App, tx: &mut Tx| toggle(app, id, tx),
            k,
        )),
    }
}

/// Handles `C` (toggle marking) and `V`/`A`/`P` (switch tool while marking) when the panel has the keyboard.
pub(crate) fn on_key(app: &mut App, id: Target, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.mods != Mods::NONE || tx.text_focused() {
        return false;
    }
    let Key::Text(ch) = &event.key else {
        return false;
    };
    if !super::is_shown(app, id) {
        return false;
    }
    let Some(live) = app[&WEB]
        .live
        .get(&id)
        .filter(|live| live.is_settled && !matches!(live.phase, Phase::Failed(_)))
    else {
        return false;
    };
    if ch.eq_ignore_ascii_case("c") {
        toggle(app, id, tx);
        return true;
    }
    if live.pointing {
        let tool = if ch.eq_ignore_ascii_case("v") {
            Some(Tool::Point)
        } else if ch.eq_ignore_ascii_case("a") {
            Some(Tool::Arrow)
        } else if ch.eq_ignore_ascii_case("p") {
            Some(Tool::Pen)
        } else {
            None
        };
        if let Some(tool) = tool {
            choose_tool(app, id, tool, tx);
            return true;
        }
    }
    false
}

pub(super) fn clear_target_draft(app: &mut App, id: Target) {
    if let Some(draft_key) = app[&WEB].live.get(&id).map(|live| live.draft_key.clone()) {
        clear_draft(app, &draft_key);
    }
}

pub(super) fn choose_tool(app: &mut App, id: Target, tool: Tool, tx: &mut Tx) {
    settle(app, id, Settle::Keep);
    bar::close_list(app, id);
    clear_target_draft(app, id);
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.tool = tool;
    }
    focus_layer(app, id, tx);
}

pub(super) fn focus_layer(app: &App, id: Target, tx: &mut Tx) {
    let key = if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
        capture_key(id)
    } else {
        rest_key(id)
    };
    tx.focus_when_shown(key, false);
}

pub(super) fn stop_marking(app: &mut App, id: Target) {
    clear_target_draft(app, id);
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.pointing = false;
        live.tool = Tool::Point;
        live.over = None;
        live.page.run("vibest.clearOver()");
    }
}

pub(super) fn toggle(app: &mut App, id: Target, tx: &mut Tx) {
    let was_marking = app[&WEB].live.get(&id).is_some_and(|live| live.pointing);
    bar::close_list(app, id);
    clear_target_draft(app, id);
    if was_marking {
        settle(app, id, Settle::Keep);
    } else if let Some(key) = id.review_key(app) {
        bar::clear_sent(app, &key);
        feedback::turn_off_before(app, &key);
        feedback::finish_answered(app, &key);
        reconcile(app, id);
    }
    let next = {
        let Some(live) = app[&WEB].live.get_mut(&id) else {
            return;
        };
        live.over = None;
        live.pointing = !was_marking;
        if !live.pointing {
            live.tool = Tool::Point;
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

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Settle {
    Keep,
    Send,
    Leave,
}

/// Keeps the active page comment's words into `ReviewStore` (or removes it if empty), closes its field, and resets
/// overlays when leaving the page. Uses the kept file key on `Live` and checks `id.exists(app)` so closing an HTML
/// tab after `Pages` has dropped its entry never indexes a removed view.
pub(super) fn settle(app: &mut App, id: Target, mode: Settle) {
    let live_key = app[&WEB].live.get(&id).map(|live| live.review_key.clone());
    if mode == Settle::Leave && live_key.is_none() {
        return;
    }
    let alive = id.exists(app);
    match mode {
        Settle::Keep => {
            app[&WEB].marks.exit_sent.insert(id, false);
        }
        Settle::Send => {
            app[&WEB].marks.exit_sent.insert(id, true);
        }
        Settle::Leave => {}
    }
    if alive {
        id.comments_mut(app).agents = MenuState::default();
        crate::comments::flush_target(app, id);
    }
    let key = live_key.or_else(|| alive.then(|| id.review_key(app)).flatten());
    if let Some(key) = key
        && app[&STORE]
            .review(&key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.page().is_some())
    {
        app[&STORE].keep_writing_comment(&key);
        reconcile(app, id);
        if alive {
            crate::comments::sync_target(app, id);
        }
    }
    if mode == Settle::Leave {
        clear_target_draft(app, id);
        if let Some(live) = app[&WEB].live.get_mut(&id) {
            live.pointing = false;
            live.tool = Tool::Point;
            live.over = None;
            live.page.run("vibest.clearOver()");
        }
        app[&WEB].marks.hovered_badge.remove(&id);
        app[&WEB].marks.exit_sent.remove(&id);
        bar::close_list(app, id);
    }
}

pub(super) fn widen_open(app: &mut App, id: Target, tx: &mut Tx) {
    let Some(key) = id.review_key(app) else { return };
    let mark_id = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .and_then(Comment::page)
        .filter(|page| page.shape == PageShape::Point)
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
        .filter(|page| page.shape == PageShape::Point)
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
    settle(app, id, Settle::Keep);
    focus_layer(app, id, tx);
}

/// Settles any active page comment, closes marking UI, and sends all unsent comments for `id` (shared by the field
/// and floating bar). Does nothing while another send for the same file is already in flight.
pub(super) fn send_all(app: &mut App, id: Target, tx: &mut Tx) {
    if id == Target::Slot {
        return;
    }
    let Some(key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) else {
        return;
    };
    if app[&STORE].is_sending_comments(&key) {
        return;
    }
    settle(app, id, Settle::Send);
    bar::close_list(app, id);
    stop_marking(app, id);
    super::sending::send_comments(app, id);
    crate::comments::sync_target(app, id);
    tx.focus_when_shown(rest_key(id), false);
}

fn send_from_field(app: &mut App, id: Target, tx: &mut Tx) {
    if id == Target::Slot {
        add_from_field(app, id, tx);
        return;
    }
    let Some((file, key)) = app[&WEB]
        .live
        .get(&id)
        .and_then(|live| Some((live.file()?.clone(), live.review_key.clone())))
    else {
        return;
    };
    if app[&STORE].is_sending_comments(&key) {
        return;
    }
    match field_agent_of(app, id, &file) {
        FieldAgent::Unchosen => {
            id.comments_mut(app).agents = MenuState::with_open(true);
        }
        FieldAgent::None => {
            settle(app, id, Settle::Keep);
            focus_layer(app, id, tx);
        }
        FieldAgent::Chosen { .. } => send_all(app, id, tx),
    }
}

pub(super) fn escape_layer(app: &mut App, id: Target, tx: &mut Tx) {
    escape_if_active(app, id, tx);
}

/// Closes one active page-comment layer (agent menu -> bar list -> in-progress drag -> open field -> marking mode)
/// and reports whether any layer was active.
pub(super) fn escape_if_active(app: &mut App, id: Target, tx: &mut Tx) -> bool {
    if id.exists(app) && id.comments(app).agents.is_open() {
        id.comments_mut(app).agents = MenuState::default();
        let has_open_field = id.review_key(app).is_some_and(|key| {
            app[&STORE]
                .review(&key)
                .and_then(|review| review.writing.as_ref())
                .is_some_and(|comment| comment.page().is_some())
        });
        if has_open_field {
            tx.focus_when_shown(WORDS, false);
        } else {
            focus_layer(app, id, tx);
        }
        return true;
    }
    if bar::is_list_open(app, id) {
        bar::close_list(app, id);
        focus_layer(app, id, tx);
        return true;
    }
    if app[&WEB]
        .live
        .get(&id)
        .is_some_and(|live| is_drawing(app, &live.draft_key))
    {
        clear_target_draft(app, id);
        focus_layer(app, id, tx);
        return true;
    }
    let has_open_field = id.exists(app)
        && id.review_key(app).is_some_and(|key| {
            app[&STORE]
                .review(&key)
                .and_then(|review| review.writing.as_ref())
                .is_some_and(|comment| comment.page().is_some())
        });
    if has_open_field {
        settle(app, id, Settle::Keep);
        focus_layer(app, id, tx);
        return true;
    }
    if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
        toggle(app, id, tx);
        return true;
    }
    if let Some(key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) {
        if feedback::is_before_on(app, &key) {
            feedback::turn_off_before(app, &key);
            tx.animated();
            return true;
        }
        if feedback::finish_answered(app, &key) {
            reconcile(app, id);
            tx.animated();
            return true;
        }
    }
    false
}

/// Whether `id`'s live HTML page currently owns arrow/Enter keys (marking mode, open comment field, or open list).
pub(crate) fn captures_keys(app: &App, id: Target) -> bool {
    if bar::is_list_open(app, id) || app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
        return true;
    }
    id.exists(app)
        && id.review_key(app).is_some_and(|key| {
            app[&STORE]
                .review(&key)
                .and_then(|review| review.writing.as_ref())
                .is_some_and(|comment| comment.page().is_some())
        })
}

pub(super) fn field_agent_of(app: &App, id: Target, file: &PanelFile) -> FieldAgent {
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
pub(super) fn view(app: &App, id: Target, live: &Live, size: [f32; 2], bottom_inset: f32, cx: &Cx<App>, k: &Kit) -> El {
    let viewport = visible_viewport(live, size);
    let exit_sent = app[&WEB].marks.exit_sent.get(&id).copied().unwrap_or(false);
    let active = build_open_field(app, id, live, viewport, bottom_inset, cx, k);
    field_host(&field_host_key(id), viewport, exit_sent, active)
}

fn build_open_field(
    app: &App,
    id: Target,
    live: &Live,
    viewport: [f32; 2],
    bottom_inset: f32,
    cx: &Cx<App>,
    k: &Kit,
) -> Option<El> {
    let review_key = live.review_key.as_str();
    let review = app[&STORE].review(review_key)?;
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
    let outline = rect.map(|r| shape_anchor(app, page.mark_id, r));
    let place = app[&WEB].marks.places.get(&page.mark_id).copied();
    let at = marks::field_place(outline, place, placement, [width, est_h], bottom_inset)?;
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
            mode: if id == Target::Slot {
                FieldMode::KeepOnly
            } else {
                FieldMode::Send
            },
            agent: live
                .file()
                .map_or(FieldAgent::None, |file| field_agent_of(app, id, file)),
            agents_open: state.agents.is_open(),
            is_sending: app[&STORE].is_sending_comments(review_key),
            send_count,
            at,
            width,
            side,
        },
        &actions,
        k,
    ))
}

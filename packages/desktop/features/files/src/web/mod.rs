//! An HTML file shown live in place of its source, reloaded in place when its files change, keeping its scroll
//! position, with numbered point comments kept in `ReviewStore` and sent with per-comment page screenshots (or
//! collected into the Attention answer when opened from a question).

mod bar;
mod body;
mod feedback;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod feedback_tests;
mod feedback_view;
mod field;
mod marks;
mod page;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod persist_tests;
mod pictures;
mod protocol;
mod remote;
mod sending;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod slot_tests;
mod still;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod still_tests;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod tests;

use std::collections::HashMap;

use rune::{Tx, Waker};
use vibest_client::preview::{Content, is_html};
use vibest_client::store::{AskKey, STORE, parse_attention_review_key};
use vibest_kernel::{App, Slot};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::marks::is_drawing;

pub(crate) use self::field::{button, captures_keys, on_key};
pub(crate) use self::marks::{is_gone as is_mark_gone, place_of, reconcile, reveal_mark};
pub(crate) use self::page::view;
pub(crate) use self::remote::unavailable_view;
pub(crate) use self::sending::send_comments;
pub(crate) use self::still::{STILLS, draw as draw_still, poll as poll_still};
use crate::preview::Target;
use crate::standalone;

/// Machine and file path identifying one open HTML file across tabs and reloads.
pub(super) type Key = (Option<String>, String);

#[derive(Default)]
pub(crate) struct Webs {
    waker: Option<Waker>,
    live: HashMap<Target, page::Live>,
    /// Live mount counts for drawn `file-page` elements; paired with `Store::visible()` as the single drawn test.
    mounted: HashMap<Target, usize>,
    scroll: HashMap<Key, [f32; 2]>,
    marks: marks::PageMarks,
    bars: bar::Bars,
    feedback: feedback::Feedback,
}

pub(crate) static WEB: Slot<Webs> = Slot::new();

pub(crate) fn start(app: &mut App, waker: Waker) {
    app[&WEB].waker = Some(waker);
    app[&vibest_ui::still::KNOWN_SESSION] = Some(|app, id| app[&STORE].linked_session(None, id).is_some());
}

pub(super) fn key(file: &PanelFile) -> Key {
    (file.on.clone(), file.path.clone())
}

/// Whether the file or web page on screen has a live page view.
pub(crate) fn has_page(app: &App, id: Target) -> bool {
    if !vibest_page::is_available() {
        return false;
    }
    if id == Target::Slot && standalone::is_web(app) {
        return true;
    }
    let preview = id.preview(app);
    let is_html = preview.file().is_some_and(|file| is_html(&file.path));
    is_html && matches!(preview.content(), Content::Text { .. })
}

pub(crate) fn is_shown(app: &App, id: Target) -> bool {
    shown(app, id).is_some() || (id == Target::Slot && vibest_page::is_available() && standalone::is_web(app))
}

/// The file whose live page should be shown here.
pub(super) fn shown(app: &App, id: Target) -> Option<PanelFile> {
    let is_shown = has_page(app, id) && !id.md_source(app);
    id.preview(app).file().filter(|_| is_shown).cloned()
}

/// Settles any in-progress page comment and clears marking overlays when leaving `id`.
pub(crate) fn settle_leave(app: &mut App, id: Target) {
    field::settle(app, id, field::Settle::Leave);
}

/// Keeps any in-progress page comment and ends marking on Attention's standalone viewer.
pub(crate) fn flush_slot(app: &mut App) {
    field::settle(app, Target::Slot, field::Settle::Leave);
}

/// Clears any active mid-drag drawing draft on Attention's standalone viewer only if it belongs to `ask`.
pub(crate) fn clear_slot_draft_for(app: &mut App, ask: &AskKey) {
    if slot_drawing_ask(app).as_ref() == Some(ask) {
        field::clear_target_draft(app, Target::Slot);
    }
}

/// Question whose page in Attention's standalone viewer currently has an active mid-drag drawing.
pub(crate) fn slot_drawing_ask(app: &App) -> Option<AskKey> {
    let live = app[&WEB].live.get(&Target::Slot)?;
    if !is_drawing(app, &live.draft_key) {
        return None;
    }
    let (env_id, ask_id, _, _) = parse_attention_review_key(&live.review_key)?;
    Some((env_id.to_owned(), ask_id.to_owned()))
}

/// Handles Escape for an active page comment list, field, or marking mode on Attention's standalone viewer.
pub(crate) fn escape_slot(app: &mut App, tx: &mut Tx) -> bool {
    field::escape_if_active(app, Target::Slot, tx)
}

/// Reveals and edits `comment_id` on Attention's standalone viewer if its live page is settled on `review_key`.
pub(crate) fn reveal_slot_comment(app: &mut App, review_key: &str, comment_id: u64, tx: &mut Tx) -> bool {
    let ready = app[&WEB]
        .live
        .get(&Target::Slot)
        .is_some_and(|live| live.is_settled && live.review_key == review_key);
    if !ready {
        return false;
    }
    marks::open_comment(app, Target::Slot, comment_id, tx);
    true
}

/// Flushes locally typed edits on live HTML pages before `Pages::sync_tabs` can remove a closed tab's view.
pub(crate) fn flush_live(app: &mut App) {
    let ids: Vec<Target> = app[&WEB].live.keys().copied().collect();
    for id in ids {
        if id.exists(app) {
            crate::comments::flush_target(app, id);
        }
    }
}

/// Reveals and flashes the HTML element matching `selector` on `path` (called when clicking a line in Chat).
pub(crate) fn peek_selector(app: &mut App, id: Target, path: String, selector: String) {
    feedback_view::peek_selector(app, id, path, selector);
}

/// Turns off any `Before` overlay and clears answered state when switching to HTML source view.
pub(crate) fn on_switch_to_source(app: &mut App, id: Target) {
    if let Some(key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) {
        feedback::turn_off_before(app, &key);
        feedback::finish_answered(app, &key);
    }
}

/// Whether any live page is still waiting on a viewport screenshot or a restored screenshot read from disk.
pub(crate) fn has_pending_pictures(app: &App) -> bool {
    let webs = &app[&WEB];
    !webs.marks.loading_pictures.is_empty() || webs.live.values().any(|live| !live.pictured.is_empty())
}

/// Follows drawn HTML targets, pauses file reading/watching when off-screen, reconciles marks with `ReviewStore`, and
/// handles page, file, and snapshot events.
pub(crate) fn poll(app: &mut App, ids: &[Target], now: f64, tx: &mut Tx) -> bool {
    let mut changed = feedback::poll(app, now, tx);
    changed |= bar::poll(app, now, tx);
    changed |= page::poll(app, ids, now, tx);
    changed |= pictures::poll_loading(app);
    for id in ids.iter().copied() {
        changed |= marks::reconcile(app, id);
    }
    marks::gc_unused(app);
    changed
}

//! An HTML file shown live in place of its source, reloaded in place when its files change, keeping its scroll
//! position, with numbered point comments kept in `ReviewStore` and sent with per-comment page screenshots.

mod bar;
mod field;
mod marks;
mod page;
mod protocol;
mod sending;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod tests;

use std::collections::HashMap;

use rune::{Tx, Waker};
use vibest_client::preview::{Content, is_html};
use vibest_kernel::{App, Slot};
use vibest_state::panel_tabs::PanelFile;

pub(crate) use self::field::{button, on_key};
pub(crate) use self::marks::{place_of, reconcile, reveal_mark};
pub(crate) use self::page::view;
pub(crate) use self::sending::send_comments;
use crate::preview::Target;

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
}

pub(crate) static WEB: Slot<Webs> = Slot::new();

pub(crate) fn start(app: &mut App, waker: Waker) {
    app[&WEB].waker = Some(waker);
}

pub(super) fn key(file: &PanelFile) -> Key {
    (file.on.clone(), file.path.clone())
}

/// Whether the file on screen has a live page view beside its source.
pub(crate) fn has_page(app: &App, id: Target) -> bool {
    if !vibest_page::is_available() {
        return false;
    }
    let preview = id.preview(app);
    let is_html = preview.file().is_some_and(|file| is_html(&file.path));
    is_html && matches!(preview.content(), Content::Text { .. })
}

pub(crate) fn is_shown(app: &App, id: Target) -> bool {
    shown(app, id).is_some()
}

/// The file whose live page should be shown here.
pub(super) fn shown(app: &App, id: Target) -> Option<PanelFile> {
    let is_shown = has_page(app, id) && !id.md_source(app);
    id.preview(app).file().filter(|_| is_shown).cloned()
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

/// Follows drawn HTML targets, pauses file reading/watching when off-screen, reconciles marks with `ReviewStore`, and
/// handles page, file, and snapshot events.
pub(crate) fn poll(app: &mut App, ids: &[Target], now: f64, tx: &mut Tx) -> bool {
    let mut changed = bar::poll(app, now, tx);
    changed |= page::poll(app, ids, tx);
    for id in ids.iter().copied() {
        changed |= marks::reconcile(app, id);
    }
    marks::gc_unused(app);
    changed
}

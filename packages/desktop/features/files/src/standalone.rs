//! Standalone file preview for Attention: reuses `preview`'s rendering body (Markdown, code, pictures, live HTML
//! pages) with fresh disk reads whenever reopened, scoped per-question page comments, and bottom padding to clear the
//! floating question card.

use std::collections::HashMap;

use rune::{Cx, El, KeyEvent, Tx, col};
use rune_kit::{Kit, KitCx as _};
use vibest_client::preview::{Content, Preview};
use vibest_client::store::{AskKey, STORE, attention_review_key, doc_review_key};
use vibest_kernel::{App, Slot};
use vibest_state::comments::Place;
use vibest_state::panel_tabs::{FileMark, PanelFile};
use vibest_ui::comments::CommentBox;
use vibest_ui::motion::at_once;
use vibest_ui::theme::Palette;
use vibest_ui::tile::Arriving;

use crate::{comments, preview, web};

#[derive(Default)]
pub(crate) struct Standalone {
    /// The question and file currently synced into this slot so periodic sync does not reload the same file.
    synced: Option<(AskKey, PanelFile, Option<FileMark>)>,
    pub ask: Option<AskKey>,
    wanted: Option<PanelFile>,
    /// Set when in-viewer link navigation moves to another file so Attention records it and updates its open target.
    navigated: bool,
    pub preview: Preview,
    pub shown: preview::Shown,
    arriving: Option<Arriving>,
    pub comments: CommentBox,
    pub places: HashMap<u64, Place>,
    pub data_version: u64,
}

impl Standalone {
    pub(crate) fn is_open(&self) -> bool {
        self.wanted.is_some()
    }
}

pub(crate) static SLOT: Slot<Standalone> = Slot::new();

/// Points Attention's standalone file viewer at `(ask, file, mark)`, or clears it on `None` so reopening reads fresh.
pub fn sync(app: &mut App, file: Option<(AskKey, PanelFile, Option<FileMark>)>) -> bool {
    if app[&SLOT].synced == file {
        return false;
    }
    web::settle_leave(app, preview::Target::Slot);
    comments::flush_target(app, preview::Target::Slot);
    let Some((ask, file, mark)) = file else {
        app[&SLOT] = Standalone::default();
        return true;
    };
    let mut entry = Standalone {
        synced: Some((ask.clone(), file.clone(), mark.clone())),
        ask: Some(ask),
        wanted: Some(file.clone()),
        data_version: 1,
        ..Standalone::default()
    };
    entry.preview.show(&app[&STORE], Some(&file));
    entry.preview.turn();
    entry.shown.follow_preview(&entry.preview, None);
    if let Some(mark) = mark {
        entry.shown.mark(mark);
    }
    app[&SLOT] = entry;
    comments::sync_target(app, preview::Target::Slot);
    true
}

/// Navigates Attention's open standalone viewer to another confined file and notifies Attention on the next sync.
pub(crate) fn navigate(app: &mut App, file: PanelFile) {
    let Some(ask) = app[&SLOT].ask.clone() else {
        return;
    };
    web::settle_leave(app, preview::Target::Slot);
    comments::flush_target(app, preview::Target::Slot);
    let mut entry = Standalone {
        synced: Some((ask.clone(), file.clone(), None)),
        ask: Some(ask),
        wanted: Some(file.clone()),
        navigated: true,
        data_version: 1,
        ..Standalone::default()
    };
    entry.preview.show(&app[&STORE], Some(&file));
    entry.preview.turn();
    entry.shown.follow_preview(&entry.preview, None);
    app[&SLOT] = entry;
    comments::sync_target(app, preview::Target::Slot);
}

/// Takes the file navigated to inside Attention's standalone viewer since the last check.
pub fn take_navigated(app: &mut App) -> Option<(AskKey, PanelFile)> {
    if !app[&SLOT].navigated {
        return None;
    }
    app[&SLOT].navigated = false;
    Some((app[&SLOT].ask.clone()?, app[&SLOT].wanted.clone()?))
}

pub(crate) fn poll(app: &mut App, tx: &mut Tx) -> bool {
    if app[&SLOT].wanted.is_none() {
        return false;
    }
    let mut changed = false;
    if app[&SLOT].preview.has_news() {
        let mut preview = std::mem::take(&mut app[&SLOT].preview);
        preview.poll();
        if preview.is_ready() {
            preview.turn();
        }
        let entry = &mut app[&SLOT];
        let is_behind = entry.shown.is_behind_preview(&preview);
        let arrived = match preview.content() {
            Content::Image(_) if is_behind => entry.arriving.take(),
            _ => None,
        };
        entry
            .shown
            .follow_preview(&preview, arrived.and_then(|arrived| arrived.image));
        entry.preview = preview;
        if is_behind {
            entry.data_version += 1;
            comments::sync_target(app, preview::Target::Slot);
        }
        changed = true;
    }
    changed |= decode(app);
    changed |= preview::poll_target(app, preview::Target::Slot, tx);
    changed | comments::poll_target(app, preview::Target::Slot, tx)
}

fn decode(app: &mut App) -> bool {
    let entry = &app[&SLOT];
    let Some(bytes) = entry.preview.undecoded().cloned() else {
        return false;
    };
    let started = entry.arriving.clone().filter(|arriving| arriving.is_of(&bytes));
    let arriving = started.unwrap_or_else(|| {
        let arriving = Arriving::new(app, bytes);
        app[&SLOT].arriving = Some(arriving.clone());
        arriving
    });
    if arriving.is_ready() {
        let mut preview = std::mem::take(&mut app[&SLOT].preview);
        preview.decoded();
        if preview.is_ready() {
            preview.turn();
        }
        let entry = &mut app[&SLOT];
        let arrived = entry.arriving.take();
        entry
            .shown
            .follow_preview(&preview, arrived.and_then(|arrived| arrived.image));
        entry.preview = preview;
    }
    arriving.is_ready()
}

pub fn view(app: &App, cx: &mut Cx<App>, bottom_inset: f32) -> El {
    if app[&SLOT].wanted.is_none() {
        return col();
    }
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let target = preview::Target::Slot;
    let body = preview::view_target(app, target, true, cx, bottom_inset, &k, &p);
    at_once(
        col()
            .key("attention-file-view")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(body),
    )
}

/// Handles page-level shortcuts (such as `C` to start/stop commenting) for Attention's standalone viewer.
pub fn on_key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    web::on_key(app, preview::Target::Slot, event, tx)
}

/// Review key for `file` inside Attention's standalone viewer, scoped to the active question when set.
pub(crate) fn review_key(app: &App, file: &PanelFile) -> String {
    app[&SLOT]
        .ask
        .as_ref()
        .map_or_else(|| doc_review_key(file), |ask| attention_review_key(ask, file))
}

/// Compact **Comment** button for an HTML page open in Attention's standalone viewer.
pub fn comment_button(app: &App, k: &Kit) -> Option<El> {
    web::button(app, preview::Target::Slot, k)
}

/// Keeps any in-progress page comment on Attention's open HTML page before answering, dismissing, or listing comments.
pub fn flush_comments(app: &mut App) {
    web::flush_slot(app);
}

/// Copies typed words of any open comment on Attention's standalone viewer into `ReviewStore` without closing or
/// dropping an unfinished drawing.
pub fn sync_comment_words(app: &mut App) {
    comments::flush_target(app, preview::Target::Slot);
}

/// Question whose open HTML page in Attention currently has an active mid-drag drawing.
pub fn drawing_ask(app: &App) -> Option<AskKey> {
    web::slot_drawing_ask(app)
}

/// Handles Escape for an open page comment list, field, or marking mode inside Attention.
pub fn escape(app: &mut App, tx: &mut Tx) -> bool {
    web::escape_slot(app, tx)
}

/// Whether Attention's open HTML page is actively capturing keyboard input (marking mode, open field, or list).
pub fn captures_keys(app: &App) -> bool {
    web::captures_keys(app, preview::Target::Slot)
}

/// Opens and reveals `comment_id` on Attention's open HTML page once it is loaded on `review_key`.
pub fn reveal_comment(app: &mut App, review_key: &str, comment_id: u64, tx: &mut Tx) -> bool {
    web::reveal_slot_comment(app, review_key, comment_id, tx)
}

/// Reconciles page marks after comments are removed or sent from Attention's answer card.
pub fn reconcile_comments(app: &mut App) {
    web::clear_slot_draft(app);
    web::reconcile(app, preview::Target::Slot);
    comments::sync_target(app, preview::Target::Slot);
}

/// Whether a live HTML page mark is known to be missing after a reload.
pub fn is_mark_gone(app: &App, mark_id: u64) -> bool {
    web::is_mark_gone(app, mark_id)
}

/// Loaded HTML source for `review_key` if Attention's standalone viewer currently holds that file.
pub fn loaded_html(app: &App, review_key: &str) -> Option<String> {
    let target = preview::Target::Slot;
    if target.review_key(app).as_deref() != Some(review_key) {
        return None;
    }
    match target.preview(app).content() {
        Content::Text { text, .. } => Some(text.clone()),
        _ => None,
    }
}

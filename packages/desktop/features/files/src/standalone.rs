//! Standalone file preview for Attention: reuses `preview`'s rendering body (Markdown, code, pictures, live HTML
//! pages) with fresh disk reads whenever reopened, scoped per-question page comments, and bottom padding to clear the
//! floating question card.

use std::collections::HashMap;

use rune::{Cx, El, KeyEvent, Tx, col};
use rune_kit::line_selection::LineSelection;
use rune_kit::{Kit, KitCx as _};
use vibest_client::preview::{Content, Preview};
use vibest_client::store::{AskKey, STORE, attention_review_key, doc_review_key};
use vibest_kernel::{App, Slot};
use vibest_state::attention_links::canonical_web_url;
use vibest_state::comments::Place;
use vibest_state::panel_tabs::{FileMark, PanelFile};
use vibest_ui::comments::CommentBox;
use vibest_ui::motion::at_once;
use vibest_ui::theme::Palette;
use vibest_ui::tile::Arriving;

use crate::target::DocCommentUi;
use crate::{comments, preview, web};

/// Target shown inside Attention's standalone viewer: either a local project file or a live web address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StandaloneTarget {
    File {
        ask: AskKey,
        file: PanelFile,
        mark: Option<FileMark>,
    },
    Web {
        ask: AskKey,
        url: String,
    },
}

/// Destination reached by following a link inside Attention's standalone viewer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StandaloneNavigated {
    File { ask: AskKey, file: PanelFile },
    Web { ask: AskKey, url: String },
}

#[derive(Default)]
pub(crate) struct Standalone {
    /// The question and target currently synced into this slot so periodic sync does not reload the same view.
    synced: Option<StandaloneTarget>,
    pub ask: Option<AskKey>,
    wanted: Option<PanelFile>,
    pub web_url: Option<String>,
    pub web_title: Option<String>,
    /// Set when in-viewer link navigation moves to another file or web page so Attention records it.
    navigated: Option<StandaloneNavigated>,
    pub preview: Preview,
    pub shown: preview::Shown,
    arriving: Option<Arriving>,
    pub comments: CommentBox,
    pub places: HashMap<u64, Place>,
    pub data_version: u64,
    pub doc: DocCommentUi,
}

impl Standalone {
    pub(crate) fn is_open(&self) -> bool {
        self.wanted.is_some() || self.web_url.is_some()
    }
}

pub(crate) static SLOT: Slot<Standalone> = Slot::new();

pub(crate) fn is_web(app: &App) -> bool {
    app[&SLOT].web_url.is_some()
}

pub(crate) fn web_target(app: &App) -> Option<(AskKey, String)> {
    Some((app[&SLOT].ask.clone()?, app[&SLOT].web_url.clone()?))
}

/// Current URL and `<title>` (if loaded) of a web page open in Attention's standalone viewer.
pub fn web_meta(app: &App) -> Option<(String, Option<String>)> {
    Some((app[&SLOT].web_url.clone()?, app[&SLOT].web_title.clone()))
}

fn settle_leave_slot(app: &mut App) {
    let target = preview::Target::Slot;
    web::settle_leave(app, target);
    comments::flush_target(app, target);
    if let Some(key) = target.review_key(app)
        && app[&STORE].review(&key).is_some_and(|review| review.writing.is_some())
    {
        app[&STORE].keep_writing_comment(&key);
    }
}

fn same_target(current: &Standalone, next: &Option<StandaloneTarget>) -> bool {
    match (&current.synced, next) {
        (Some(StandaloneTarget::Web { ask: a1, url: u1 }), Some(StandaloneTarget::Web { ask: a2, url: u2 })) => {
            if a1 != a2 {
                return false;
            }
            let next_canon = canonical_web_url(u2);
            canonical_web_url(u1) == next_canon
                || current
                    .web_url
                    .as_deref()
                    .is_some_and(|live| canonical_web_url(live) == next_canon)
        }
        (a, b) => a == b,
    }
}

/// Points Attention's standalone viewer at a file or web address, or clears it on `None` so reopening loads fresh.
pub fn sync(app: &mut App, target: Option<StandaloneTarget>) -> bool {
    if same_target(&app[&SLOT], &target) {
        return false;
    }
    settle_leave_slot(app);
    let Some(target) = target else {
        app[&SLOT] = Standalone::default();
        return true;
    };
    match target {
        StandaloneTarget::File { ask, file, mark } => {
            let mut entry = Standalone {
                synced: Some(StandaloneTarget::File {
                    ask: ask.clone(),
                    file: file.clone(),
                    mark: mark.clone(),
                }),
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
        }
        StandaloneTarget::Web { ask, url } => {
            app[&SLOT] = Standalone {
                synced: Some(StandaloneTarget::Web {
                    ask: ask.clone(),
                    url: url.clone(),
                }),
                ask: Some(ask),
                web_url: Some(url),
                data_version: 1,
                ..Standalone::default()
            };
        }
    }
    comments::sync_target(app, preview::Target::Slot);
    true
}

/// Navigates Attention's open standalone viewer to another confined file and notifies Attention on the next sync.
pub(crate) fn navigate(app: &mut App, file: PanelFile) {
    let Some(ask) = app[&SLOT].ask.clone() else {
        return;
    };
    settle_leave_slot(app);
    let mut entry = Standalone {
        synced: Some(StandaloneTarget::File {
            ask: ask.clone(),
            file: file.clone(),
            mark: None,
        }),
        ask: Some(ask.clone()),
        wanted: Some(file.clone()),
        navigated: Some(StandaloneNavigated::File {
            ask,
            file: file.clone(),
        }),
        data_version: 1,
        ..Standalone::default()
    };
    entry.preview.show(&app[&STORE], Some(&file));
    entry.preview.turn();
    entry.shown.follow_preview(&entry.preview, None);
    app[&SLOT] = entry;
    comments::sync_target(app, preview::Target::Slot);
}

/// Updates the current web URL and title reported by the live web view; notifies Attention when the canonical address
/// (without fragment) changes.
pub(crate) fn update_web(app: &mut App, url: String, title: Option<String>) {
    let slot = &mut app[&SLOT];
    if slot.web_url.is_none() {
        return;
    }
    let canonical_changed = slot
        .web_url
        .as_deref()
        .is_none_or(|prev| canonical_web_url(prev) != canonical_web_url(&url));
    slot.web_url = Some(url.clone());
    if title.is_some() {
        slot.web_title = title;
    } else if canonical_changed {
        slot.web_title = None;
    }
    if canonical_changed && let Some(ask) = slot.ask.clone() {
        slot.synced = Some(StandaloneTarget::Web {
            ask: ask.clone(),
            url: url.clone(),
        });
        slot.navigated = Some(StandaloneNavigated::Web { ask, url });
    }
}

/// Takes the file or web page navigated to inside Attention's standalone viewer since the last check.
pub fn take_navigated(app: &mut App) -> Option<StandaloneNavigated> {
    app[&SLOT].navigated.take()
}

pub(crate) fn poll(app: &mut App, tx: &mut Tx) -> bool {
    if !app[&SLOT].is_open() {
        return false;
    }
    if app[&SLOT].wanted.is_none() {
        return comments::poll_target(app, preview::Target::Slot, tx);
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
            entry.doc.selection = None;
            entry.doc.line_selection = LineSelection::default();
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
    if !app[&SLOT].is_open() {
        return col();
    }
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let target = preview::Target::Slot;
    let body = if let Some(url) = app[&SLOT].web_url.clone() {
        web::view(app, target, true, bottom_inset, cx, &k, &p).unwrap_or_else(|| web::unavailable_view(url, &k, &p))
    } else {
        preview::view_target(app, target, true, cx, bottom_inset, &k, &p)
    };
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

/// Keeps any in-progress page, Markdown, or code comment on Attention's open file before answering, dismissing, or
/// listing comments.
pub fn flush_comments(app: &mut App) {
    web::flush_slot(app);
    let target = preview::Target::Slot;
    if !target.exists(app) {
        return;
    }
    comments::flush_target(app, target);
    if let Some(key) = target.review_key(app)
        && app[&STORE].review(&key).is_some_and(|review| review.writing.is_some())
    {
        app[&STORE].keep_writing_comment(&key);
        comments::sync_target(app, target);
    }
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

/// Handles Escape for an open comment list, editor, marking mode, or code line selection inside Attention.
pub fn escape(app: &mut App, tx: &mut Tx) -> bool {
    if web::escape_slot(app, tx) {
        return true;
    }
    let target = preview::Target::Slot;
    if !target.exists(app) {
        return false;
    }
    if target
        .review_key(app)
        .is_some_and(|key| app[&STORE].review(&key).is_some_and(|review| review.writing.is_some()))
    {
        comments::cancel_escape_target(app, target, tx);
        return true;
    }
    if target.doc(app).line_selection.selected().is_some() {
        target.doc_mut(app).line_selection = LineSelection::default();
        let caret = target.shown(app).code.focus;
        target.shown_mut(app).code.set_caret(caret);
        return true;
    }
    false
}

/// Whether Attention's open file is actively capturing keyboard input (marking mode, open comment editor/list, or code
/// gutter line selection).
pub fn captures_keys(app: &App) -> bool {
    if web::captures_keys(app, preview::Target::Slot) {
        return true;
    }
    let target = preview::Target::Slot;
    if !target.exists(app) {
        return false;
    }
    if target.doc(app).line_selection.selected().is_some() {
        return true;
    }
    target
        .review_key(app)
        .is_some_and(|key| app[&STORE].review(&key).is_some_and(|review| review.writing.is_some()))
}

/// Opens and reveals `comment_id` on Attention's open HTML, Markdown, or code file once it is loaded on `review_key`.
pub fn reveal_comment(app: &mut App, review_key: &str, comment_id: u64, tx: &mut Tx) -> bool {
    let is_page = app[&STORE]
        .review(review_key)
        .and_then(|review| review.get(comment_id))
        .is_some_and(|comment| comment.page().is_some());
    if is_page {
        return web::reveal_slot_comment(app, review_key, comment_id, tx);
    }
    let target = preview::Target::Slot;
    if target.review_key(app).as_deref() != Some(review_key) {
        return false;
    }
    if !matches!(target.preview(app).content(), Content::Text { .. }) {
        return false;
    }
    comments::open_target(app, target, comment_id, tx);
    true
}

/// Reconciles page marks and inline Markdown/code comments after changes from Attention's answer card, clearing an
/// active mid-drag stroke only when it belongs to `ask`.
pub fn reconcile_comments(app: &mut App, ask: &AskKey) {
    web::clear_slot_draft_for(app, ask);
    web::reconcile(app, preview::Target::Slot);
    comments::sync_target(app, preview::Target::Slot);
}

/// Whether a live HTML page mark is known to be missing after a reload.
pub fn is_mark_gone(app: &App, mark_id: u64) -> bool {
    web::is_mark_gone(app, mark_id)
}

/// Live resolved place of `comment_id` when Attention's standalone viewer currently holds `review_key`.
pub fn comment_place(app: &App, review_key: &str, comment_id: u64) -> Option<Place> {
    let target = preview::Target::Slot;
    if target.review_key(app).as_deref() != Some(review_key) {
        return None;
    }
    target.places(app).get(&comment_id).cloned()
}

/// Loaded text and frontmatter-stripped Markdown body (if any) for `review_key` when currently open in Attention.
pub fn loaded_text(app: &App, review_key: &str) -> Option<(String, Option<String>)> {
    let target = preview::Target::Slot;
    if target.review_key(app).as_deref() != Some(review_key) {
        return None;
    }
    match target.preview(app).content() {
        Content::Text { text, document } => Some((text.clone(), document.clone())),
        _ => None,
    }
}

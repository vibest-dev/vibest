//! Part marks over a live HTML page, anchored to `ReviewStore` comments: the Comment toggle button, hover/click and
//! keyboard picking, active/kept outlines, name tags, corner number badges, floating field placement, and per-mark
//! screenshot capture.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use rune::{El, Transition, Tx, WheelEvent, col};
use rune_kit::Kit;
use vibest_client::store::{STORE, doc_review_key};
use vibest_client::work::{Watch, Watcher};
use vibest_kernel::App;
use vibest_state::comments::{Comment, FieldPlace, GONE_PART, PageElement, PagePoint, PageRect, Place, Review};
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::comments::{self, WORDS};
use vibest_ui::marks::{self, Layer, Mark, Placement, StepKey, outline_rect};
use vibest_ui::parts::pill;
use vibest_ui::style::{PANEL_CARD_ROUNDED, SIZE_POPOVER, SPACING_2, shadow_float};
use vibest_ui::theme::Palette;

use super::WEB;
use super::page::{Live, Phase};
use super::protocol::MarkSnapshot;
use crate::preview::Target;

const CARD_HEIGHT: f32 = 170.0;

static NEXT_MARK_ID: AtomicU64 = AtomicU64::new(1);

fn next_mark_id() -> u64 {
    NEXT_MARK_ID.fetch_add(1, Ordering::Relaxed)
}

/// Snapshot lifecycle for one page comment mark.
#[derive(Clone, Debug)]
pub(super) enum PictureState {
    Pending,
    Ready(Arc<[u8]>),
    Failed,
}

/// Latest element details and screenshot state shared between `marks` and an in-flight `Send`.
#[derive(Clone, Debug)]
pub(super) struct PictureSnapshot {
    pub(super) about: Option<PageElement>,
    pub(super) picture: PictureState,
}

/// Metadata queued when `page.picture()` is requested, so `Event::Pictured` draws the part's outline and corner badge.
pub(super) struct PendingPicture {
    pub(super) mark_id: u64,
    pub(super) number: usize,
    pub(super) rect: [f32; 4],
}

/// Runtime mark geometry, field placements, hover state, and screenshots across all open pages, keyed by immutable
/// `PageAnchor::mark_id`.
#[derive(Default)]
pub(super) struct PageMarks {
    /// Latest known viewport rect for each `mark_id` (`None` means the element is gone after reload).
    pub(super) rects: HashMap<u64, Option<PageRect>>,
    /// Field offset relative to the part's outline corner, chosen once when the part is marked or changed.
    pub(super) places: HashMap<u64, FieldPlace>,
    /// Whether each marked part has a wider ancestor ("The part around it").
    pub(super) can_widen: HashMap<u64, bool>,
    /// Whether each marked part can step back down after widening.
    pub(super) can_narrow: HashMap<u64, bool>,
    /// Kept badge number currently hovered or keyboard-focused on each target.
    pub(super) hovered_badge: HashMap<Target, usize>,
    /// Per-mark screenshot channel, kept across tab/file switches until the comment is removed.
    pub(super) pictures: HashMap<u64, Watch<PictureSnapshot>>,
    /// Saved comment currently popped open as a floating card beside its badge.
    pub(super) selected: HashMap<Target, u64>,
}

fn button_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-comment".into(),
        Target::Slot(slot) => format!("hub-page-comment-{slot}"),
    }
}

pub(super) fn layer_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-marks".into(),
        Target::Slot(slot) => format!("hub-page-marks-{slot}"),
    }
}

pub(super) fn capture_key(id: Target) -> String {
    format!("{}-capture", layer_key(id))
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

fn toggle(app: &mut App, id: Target, tx: &mut Tx) {
    let next = {
        let Some(live) = app[&WEB].live.get_mut(&id) else {
            return;
        };
        live.over = None;
        live.pointing = !live.pointing;
        if !live.pointing {
            live.page.run("vibest.clearOver()");
        }
        live.pointing
    };
    if next {
        tx.focus_when_shown(capture_key(id), false);
    } else {
        crate::comments::flush_target(app, id);
        if let Some(key) = id.review_key(app) {
            let empty_new = app[&STORE]
                .review(&key)
                .and_then(|review| review.writing.as_ref())
                .is_some_and(|comment| comment.id == 0 && comment.page().is_some() && comment.text.trim().is_empty());
            if empty_new {
                app[&STORE].stop_writing_comment(&key);
                reconcile(app, id);
                crate::comments::sync_target(app, id);
            }
        }
    }
}

/// Returns the current [`Place::Page`] for `mark_id`, or `None` when the element is gone.
pub(crate) fn place_of(app: &App, mark_id: u64) -> Option<Place> {
    app[&WEB].marks.rects.get(&mark_id).copied().flatten().map(Place::Page)
}

pub(crate) fn clear_selected(app: &mut App, id: Target) {
    app[&WEB].marks.selected.remove(&id);
}

pub(crate) fn reveal_mark(app: &mut App, id: Target, comment_id: u64) {
    let Some(key) = id.review_key(app) else { return };
    let mark_id = app[&STORE]
        .review(&key)
        .and_then(|review| review.get(comment_id))
        .and_then(Comment::page)
        .map(|page| page.mark_id);
    if let (Some(mark_id), Some(live)) = (mark_id, app[&WEB].live.get(&id)) {
        live.page.run(&format!("vibest.reveal({mark_id})"));
    }
}

pub(crate) fn select_and_reveal(app: &mut App, id: Target, comment_id: u64) {
    app[&WEB].marks.selected.insert(id, comment_id);
    reveal_mark(app, id, comment_id);
}

pub(super) fn subscribe(app: &App, mark_id: u64) -> Option<Watcher<PictureSnapshot>> {
    app[&WEB].marks.pictures.get(&mark_id).map(Watch::watch)
}

pub(super) fn is_gone(app: &App, mark_id: u64) -> bool {
    matches!(app[&WEB].marks.rects.get(&mark_id), Some(None))
}

pub(super) fn update_placed(marks: &mut PageMarks, mark_id: u64, rect: Option<[f32; 4]>, can_widen: bool) -> bool {
    let next = rect.map(PageRect::from_array);
    let prev_rect = marks.rects.insert(mark_id, next);
    let prev_widen = marks.can_widen.insert(mark_id, can_widen);
    prev_rect != Some(next) || prev_widen != Some(can_widen)
}

pub(super) fn fail_pending_pictures(marks: &mut PageMarks, live: &mut Live) {
    while let Some(pending) = live.pictured.pop_front() {
        if let Some(tx) = marks.pictures.get(&pending.mark_id) {
            tx.update(|snap| {
                if matches!(snap.picture, PictureState::Pending) {
                    snap.picture = PictureState::Failed;
                }
            });
        }
    }
}

/// Re-registers every existing page comment (both saved and being written) with `page.js` after load or reload.
pub(super) fn find_on_load(app: &mut App, id: Target, review_key: &str) {
    let Some(review) = app[&STORE].review(review_key) else {
        return;
    };
    let mut to_find = vec![];
    let mut to_keep = vec![];
    for comment in review.all() {
        let Some(page) = comment.page() else { continue };
        match &page.about {
            Some(about) => to_find.push((page.mark_id, about.path.clone())),
            None => to_keep.push((page.mark_id, page.offset.array())),
        }
    }
    let Some(live) = app[&WEB].live.get_mut(&id) else {
        return;
    };
    live.tracked.clear();
    if !to_find.is_empty() {
        let entries: Vec<_> = to_find
            .iter()
            .map(|(number, path)| serde_json::json!({ "number": number, "path": path }))
            .collect();
        for (number, _) in &to_find {
            live.tracked.insert(*number);
        }
        live.page
            .run(&format!("vibest.find({})", serde_json::Value::Array(entries)));
    }
    for (number, [x, y]) in to_keep {
        live.tracked.insert(number);
        live.page.run(&format!("vibest.keep({number}, [{x}, {y}])"));
    }
}

/// Handles `Said::Kept` and `Said::Changed`: records element details, relative offset, and field placement, and
/// requests a screenshot (always retaking it when widen/narrow changed the marked part).
pub(super) fn on_mark_snapshot(app: &mut App, id: Target, file: &PanelFile, snap: MarkSnapshot, retake_picture: bool) {
    let MarkSnapshot {
        number: mark_id,
        about,
        rect,
        place,
        can_widen,
        can_narrow,
        ..
    } = snap;
    let key = doc_review_key(file);
    let info = app[&STORE].review(&key).and_then(|review| {
        let comment = review
            .all()
            .find(|comment| comment.page().is_some_and(|page| page.mark_id == mark_id))?;
        let page = comment.page()?;
        let click_at = if page.about.is_none() {
            page.offset.array()
        } else {
            [rect[0] + page.offset.x, rect[1] + page.offset.y]
        };
        let number = display_number(review, comment);
        Some((click_at, number))
    });
    let Some((click_at, number)) = info else {
        return;
    };
    let rel = PagePoint::new(click_at[0] - rect[0], click_at[1] - rect[1]);
    app[&STORE].set_page_anchor(&key, mark_id, rel, about.clone());
    let webs = &mut app[&WEB];
    webs.marks.rects.insert(mark_id, Some(PageRect::from_array(rect)));
    webs.marks.places.insert(mark_id, place);
    webs.marks.can_widen.insert(mark_id, can_widen);
    webs.marks.can_narrow.insert(mark_id, can_narrow);
    let need_picture = retake_picture
        || webs
            .marks
            .pictures
            .get(&mark_id)
            .is_none_or(|tx| tx.with(|snap| matches!(snap.picture, PictureState::Pending)));
    if let Some(tx) = webs.marks.pictures.get(&mark_id) {
        tx.update(|snap| {
            snap.about = Some(about);
            if retake_picture {
                snap.picture = PictureState::Pending;
            }
        });
    } else {
        webs.marks.pictures.insert(
            mark_id,
            Watch::new(PictureSnapshot {
                about: Some(about),
                picture: PictureState::Pending,
            }),
        );
    }
    if need_picture && let Some(live) = webs.live.get_mut(&id) {
        live.pictured.push_back(PendingPicture { mark_id, number, rect });
        live.page.picture();
    }
}

/// Handles `Said::Missed` (click on empty page): drops the placeholder draft while keeping any earlier comment.
pub(super) fn on_missed(app: &mut App, id: Target, file: &PanelFile, mark_id: u64, tx: &mut Tx) {
    let key = doc_review_key(file);
    let is_placeholder = app[&STORE]
        .review(&key)
        .and_then(|review| review.writing.as_ref())
        .is_some_and(|comment| comment.id == 0 && comment.page().is_some_and(|page| page.mark_id == mark_id));
    if !is_placeholder {
        return;
    }
    app[&STORE].stop_writing_comment(&key);
    reconcile(app, id);
    crate::comments::sync_target(app, id);
    if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
        tx.focus_when_shown(capture_key(id), false);
    }
}

/// Handles `Event::Pictured`: composites the part's active outline and corner number badge onto the screenshot.
pub(super) fn on_pictured(marks: &mut PageMarks, live: &mut Live, bytes: Option<Vec<u8>>) {
    let Some(pending) = live.pictured.pop_front() else {
        return;
    };
    let state = match bytes {
        Some(raw) => {
            let worn = live.worn.borrow();
            let mark = Mark {
                number: pending.number,
                rect: pending.rect,
                name: String::new(),
                text: String::new(),
                is_open: false,
                can_widen: false,
            };
            let drawn = worn
                .as_ref()
                .and_then(|worn| {
                    marks::draw_into_viewport_png(&raw, worn.size, &mark, &worn.palette, worn.is_dark).ok()
                })
                .unwrap_or(raw);
            PictureState::Ready(Arc::from(drawn))
        }
        None => PictureState::Failed,
    };
    if let Some(tx) = marks.pictures.get(&pending.mark_id) {
        tx.update(|snap| snap.picture = state);
    }
}

/// Removes JS marks for any page comment that was cancelled, deleted, or dropped as empty.
pub(crate) fn reconcile(app: &mut App, id: Target) -> bool {
    let Some(file) = app[&WEB].live.get(&id).map(|live| live.file.clone()) else {
        return false;
    };
    let key = doc_review_key(&file);
    let active_marks: HashSet<u64> = app[&STORE]
        .review(&key)
        .map(|review| {
            review
                .all()
                .filter_map(Comment::page)
                .map(|page| page.mark_id)
                .collect()
        })
        .unwrap_or_default();
    let saved_ids: HashSet<u64> = app[&STORE]
        .review(&key)
        .map(|review| review.comments.iter().map(|comment| comment.id).collect())
        .unwrap_or_default();

    let webs = &mut app[&WEB];
    let mut changed = false;
    if let Some(selected) = webs.marks.selected.get(&id).copied()
        && !saved_ids.contains(&selected)
    {
        webs.marks.selected.remove(&id);
        changed = true;
    }
    if let Some(live) = webs.live.get_mut(&id) {
        let gone: Vec<u64> = live
            .tracked
            .iter()
            .copied()
            .filter(|mark_id| !active_marks.contains(mark_id))
            .collect();
        for mark_id in gone {
            live.tracked.remove(&mark_id);
            live.page.run(&format!("vibest.forget({mark_id})"));
            changed = true;
        }
    }
    changed
}

/// Frees cached rects, field placements, and screenshots for `mark_id`s that no longer exist in any review.
pub(super) fn gc_unused(app: &mut App) {
    let marks = &app[&WEB].marks;
    if marks.rects.is_empty()
        && marks.places.is_empty()
        && marks.can_widen.is_empty()
        && marks.can_narrow.is_empty()
        && marks.pictures.is_empty()
    {
        return;
    }
    let live_ids: HashSet<u64> = app[&STORE]
        .reviews()
        .values()
        .flat_map(Review::all)
        .filter_map(Comment::page)
        .map(|page| page.mark_id)
        .collect();
    let marks = &mut app[&WEB].marks;
    marks.rects.retain(|id, _| live_ids.contains(id));
    marks.places.retain(|id, _| live_ids.contains(id));
    marks.can_widen.retain(|id, _| live_ids.contains(id));
    marks.can_narrow.retain(|id, _| live_ids.contains(id));
    marks.pictures.retain(|id, _| live_ids.contains(id));
}

fn next_comment_id(review: &Review) -> u64 {
    review.comments.iter().map(|comment| comment.id).max().unwrap_or(0) + 1
}

fn display_number(review: &Review, comment: &Comment) -> usize {
    let number = if comment.id != 0 {
        comment.id
    } else {
        next_comment_id(review)
    };
    usize::try_from(number).unwrap_or(usize::MAX)
}

fn mark_for(app: &App, review: &Review, comment: &Comment, is_open: bool) -> Option<Mark> {
    let page = comment.page()?;
    let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten()?.array();
    let name = page
        .about
        .as_ref()
        .map(PageElement::display_name)
        .unwrap_or_else(|| page.file.clone());
    let can_widen = app[&WEB].marks.can_widen.get(&page.mark_id).copied().unwrap_or(false);
    Some(Mark {
        number: display_number(review, comment),
        rect,
        name,
        text: comment.text.clone(),
        is_open,
        can_widen,
    })
}

fn visible_viewport(live: &Live, size: [f32; 2]) -> [f32; 2] {
    let seen = live.view.unwrap_or(size);
    [size[0].min(seen[0]), size[1].min(seen[1])]
}

fn card_width(viewport: [f32; 2]) -> f32 {
    SIZE_POPOVER.min((viewport[0] - 2.0 * SPACING_2).max(160.0))
}

/// Whether the active `writing` comment on `id` is currently drawn as a floating editor card over the live page.
pub(crate) fn is_writing_placed(app: &App, id: Target, review: &Review) -> bool {
    let Some(writing) = review.writing.as_ref() else {
        return false;
    };
    let Some(page) = writing.page() else {
        return false;
    };
    let Some(live) = app[&WEB].live.get(&id) else {
        return false;
    };
    if !live.is_settled || matches!(live.phase, Phase::Failed(_)) {
        return false;
    }
    let Some(size) = live.worn.borrow().as_ref().map(|worn| worn.size) else {
        return false;
    };
    let viewport = visible_viewport(live, size);
    let placement = Placement::viewport(viewport);
    let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten();
    let outline = rect.map(|r| outline_rect(r.array()));
    let place = app[&WEB].marks.places.get(&page.mark_id).copied();
    let has_position = outline.is_some() || is_gone(app, page.mark_id);
    has_position && marks::field_place(outline, place, placement, [card_width(viewport), CARD_HEIGHT]).is_some()
}

fn begin_mark(app: &mut App, id: Target, at: [f32; 2]) -> Option<u64> {
    let file = app[&WEB].live.get(&id).map(|live| live.file.clone())?;
    crate::comments::flush_target(app, id);
    let key = doc_review_key(&file);
    let mark_id = next_mark_id();
    let comment = Comment::on_page(file_name(&file.path).into(), mark_id, at);
    app[&WEB].marks.pictures.insert(
        mark_id,
        Watch::new(PictureSnapshot {
            about: None,
            picture: PictureState::Pending,
        }),
    );
    app[&WEB].marks.selected.remove(&id);
    app[&WEB].marks.hovered_badge.remove(&id);
    app[&STORE].write_comment(&key, comment);
    reconcile(app, id);
    Some(mark_id)
}

fn pick(app: &mut App, id: Target, at: [f32; 2], tx: &mut Tx) {
    let Some(mark_id) = begin_mark(app, id, at) else {
        return;
    };
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.over = None;
        live.tracked.insert(mark_id);
        live.page
            .run(&format!("vibest.keep({mark_id}, [{}, {}])", at[0], at[1]));
    }
    crate::comments::sync_target(app, id);
    tx.focus_when_shown(WORDS, false);
}

fn step_layer(app: &mut App, id: Target, step: StepKey, tx: &mut Tx) {
    match step {
        StepKey::Next => {
            if let Some(live) = app[&WEB].live.get(&id) {
                live.page.run("vibest.step(\"next\")");
            }
            tx.live_only();
        }
        StepKey::Prev => {
            if let Some(live) = app[&WEB].live.get(&id) {
                live.page.run("vibest.step(\"prev\")");
            }
            tx.live_only();
        }
        StepKey::Up => {
            if let Some(live) = app[&WEB].live.get(&id) {
                live.page.run("vibest.step(\"up\")");
            }
            tx.live_only();
        }
        StepKey::Keep => {
            let Some(over) = app[&WEB].live.get(&id).and_then(|live| live.over.as_ref()) else {
                return;
            };
            let pt = [
                over.rect[0] + 24.0_f32.min(over.rect[2] / 2.0),
                over.rect[1] + over.rect[3].min(40.0),
            ];
            let Some(mark_id) = begin_mark(app, id, pt) else {
                return;
            };
            if let Some(live) = app[&WEB].live.get_mut(&id) {
                live.over = None;
                live.tracked.insert(mark_id);
                live.page.run(&format!("vibest.keepOver({mark_id})"));
            }
            crate::comments::sync_target(app, id);
            tx.focus_when_shown(WORDS, false);
        }
    }
}

fn widen_open(app: &mut App, id: Target, tx: &mut Tx) {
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

fn remove_open(app: &mut App, id: Target, tx: &mut Tx) {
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
        None => {
            if let Some(sel_id) = app[&WEB].marks.selected.remove(&id) {
                app[&STORE].remove_comment(&key, sel_id);
            } else {
                return;
            }
        }
    }
    reconcile(app, id);
    crate::comments::sync_target(app, id);
    if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
        tx.focus_when_shown(capture_key(id), false);
    }
}

fn press_badge(app: &mut App, id: Target, number: usize, tx: &mut Tx) {
    let Some(key) = id.review_key(app) else { return };
    let target_comment = app[&STORE].review(&key).and_then(|review| {
        if let Some(writing) = review.writing.as_ref()
            && display_number(review, writing) == number
        {
            return Some((writing.id, true));
        }
        review
            .comments
            .iter()
            .find(|comment| comment.page().is_some() && display_number(review, comment) == number)
            .map(|comment| (comment.id, false))
    });
    let Some((comment_id, is_writing)) = target_comment else {
        return;
    };
    if is_writing {
        tx.focus_when_shown(WORDS, false);
        return;
    }
    crate::comments::flush_target(app, id);
    app[&WEB].marks.hovered_badge.remove(&id);
    if app[&STORE].review(&key).is_some_and(|review| review.writing.is_some()) {
        app[&STORE].keep_writing_comment(&key);
        reconcile(app, id);
        crate::comments::sync_target(app, id);
    }
    if app[&WEB].marks.selected.get(&id).copied() == Some(comment_id) {
        app[&WEB].marks.selected.remove(&id);
    } else {
        app[&WEB].marks.selected.insert(id, comment_id);
    }
}

/// The marks overlay drawn above the live page.
pub(super) fn layer(app: &App, id: Target, live: &Live, size: [f32; 2], k: &Kit) -> El {
    let review_key = doc_review_key(&live.file);
    let review = app[&STORE].review(&review_key);
    let viewport = visible_viewport(live, size);
    let placement = Placement::viewport(viewport);
    let mut drawn = vec![];
    let mut gone_open = None;

    if let Some(review) = review {
        let writing_id = review.writing.as_ref().map(|comment| comment.id);
        let sel_id = app[&WEB].marks.selected.get(&id).copied();
        for comment in &review.comments {
            let is_open = writing_id == Some(comment.id) || (writing_id.is_none() && sel_id == Some(comment.id));
            if let Some(mark) = mark_for(app, review, comment, is_open) {
                drawn.push(mark);
            } else if is_open
                && let Some(page) = comment.page()
                && is_gone(app, page.mark_id)
                && let Some(pos) = marks::field_place(None, None, placement, [card_width(viewport), CARD_HEIGHT])
            {
                gone_open = Some((display_number(review, comment), GONE_PART.to_owned(), pos));
            }
        }
        if let Some(writing) = review.writing.as_ref().filter(|comment| comment.id == 0)
            && let Some(mark) = mark_for(app, review, writing, true)
        {
            drawn.push(mark);
        }
    }

    let key = layer_key(id);
    let hovered_badge = app[&WEB].marks.hovered_badge.get(&id).copied();
    Layer::new(&key, &drawn, placement)
        .active(live.pointing)
        .hover(live.over.as_ref())
        .hovered_badge(hovered_badge)
        .gone_open(gone_open)
        .on_pick(move |app, at, tx| pick(app, id, at, tx))
        .on_press(move |app, number, tx| press_badge(app, id, number, tx))
        .on_badge_hover(move |app, number, inside, _| {
            let hovered = &mut app[&WEB].marks.hovered_badge;
            if inside {
                hovered.insert(id, number);
            } else if hovered.get(&id).copied() == Some(number) {
                hovered.remove(&id);
            }
        })
        .on_widen(move |app, tx| widen_open(app, id, tx))
        .on_remove(move |app, tx| remove_open(app, id, tx))
        .on_step(move |app, step, tx| step_layer(app, id, step, tx))
        .on_escape(move |app, tx| {
            if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
                toggle(app, id, tx);
            }
            app[&WEB].marks.selected.remove(&id);
        })
        .on_hover(move |app, at, tx| {
            let Some(live) = app[&WEB].live.get(&id) else { return };
            match at {
                Some([x, y]) if live.pointing => {
                    live.page.run(&format!("vibest.over({x}, {y})"));
                    tx.live_only();
                }
                _ => {
                    if let Some(live) = app[&WEB].live.get_mut(&id) {
                        live.over = None;
                        live.page.run("vibest.clearOver()");
                    }
                }
            }
        })
        .on_wheel(move |app, event, tx| {
            if let Some(live) = app[&WEB].live.get(&id) {
                let WheelEvent { x, y, dx, dy, .. } = event;
                live.page.run(&format!("vibest.wheel({x}, {y}, {}, {})", -dx, -dy));
            }
            tx.live_only();
            true
        })
        .build(k)
}

/// The floating comment editor or saved comment card positioned via `field_place` on the live page.
pub(super) fn floating_card(app: &App, id: Target, live: &Live, size: [f32; 2], k: &Kit, _p: &Palette) -> Option<El> {
    let review_key = doc_review_key(&live.file);
    let review = app[&STORE].review(&review_key)?;
    let viewport = visible_viewport(live, size);
    let width = card_width(viewport);
    let placement = Placement::viewport(viewport);
    let actions = crate::comments::actions_target(id);
    let font = crate::comments::font(app);
    let places = id.places(app);
    let wrap = |left: f32, top: f32, card: El| {
        k.elevate(
            col()
                .absolute(left, top)
                .w(width)
                .radius(PANEL_CARD_ROUNDED)
                .transition(Transition::none())
                .child(card),
            &shadow_float(),
        )
    };

    if let Some(writing) = review.writing.as_ref().filter(|comment| comment.page().is_some()) {
        let page = writing.page()?;
        let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten();
        if rect.is_none() && !is_gone(app, page.mark_id) {
            return None;
        }
        let outline = rect.map(|r| outline_rect(r.array()));
        let place = app[&WEB].marks.places.get(&page.mark_id).copied();
        let [left, top] = marks::field_place(outline, place, placement, [width, CARD_HEIGHT])?;
        let words = &id.comments(app).words;
        let card = comments::editor(writing, places.get(&writing.id), words, font, None, &actions, k);
        return Some(wrap(left, top, card));
    }

    let sel_id = app[&WEB].marks.selected.get(&id).copied()?;
    let comment = review.get(sel_id).filter(|comment| comment.page().is_some())?;
    let page = comment.page()?;
    let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten();
    if rect.is_none() && !is_gone(app, page.mark_id) {
        return None;
    }
    let outline = rect.map(|r| outline_rect(r.array()));
    let place = app[&WEB].marks.places.get(&page.mark_id).copied();
    let [left, top] = marks::field_place(outline, place, placement, [width, CARD_HEIGHT])?;
    let card = comments::comment_card(comment, places.get(&comment.id), false, font, &actions, k);
    Some(wrap(left, top, card))
}

//! Part marks over a live HTML page, anchored to `ReviewStore` comments: hover/click and keyboard picking,
//! active/kept outlines, name tags, corner number badges, and per-mark screenshot capture.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use rune::{Cx, El, Tx, WheelEvent};
use rune_kit::{Kit, MenuState};
use vibest_client::store::STORE;
use vibest_client::work::{Watch, Watcher};
use vibest_kernel::App;
use vibest_state::comments::{
    Comment, FieldPlace, GONE_PART, PageElement, PagePoint, PageRect, PageShape, Place, Review,
};
use vibest_ui::comments::WORDS;
use vibest_ui::marks::{
    self, FIELD_MIN_HEIGHT, FIELD_OPEN_HEIGHT, Layer, Mark, MarkShape, Placement, StepKey, active_preview, field_width,
    outline_rect,
};

use super::WEB;
use super::feedback;
use super::feedback_view;
use super::field::{escape_layer, field_key, focus_layer, remove_open, widen_open};
use super::page::{Live, Worn};
use super::protocol::{ElementSnap, MarkSnapshot, keep_shape_args, keep_shape_script, shape_kind};
use crate::preview::Target;

static NEXT_MARK_ID: AtomicU64 = AtomicU64::new(1);

fn next_mark_id() -> u64 {
    NEXT_MARK_ID.fetch_add(1, Ordering::Relaxed)
}

/// Bare page screenshot captured at mark or widen/narrow time, paired with the part's viewport rectangle, drawn
/// shape, scroll position at capture time, and theme so outline/shape and final sequential number are drawn when
/// sending and the clean capture can be laid over the page for "Before".
#[derive(Clone, Debug)]
pub(super) struct BarePicture {
    pub(super) bytes: Arc<[u8]>,
    pub(super) rect: [f32; 4],
    pub(super) shape: MarkShape,
    pub(super) scroll: [f32; 2],
    pub(super) worn: Option<Worn>,
}

/// Snapshot lifecycle for one page comment mark.
#[derive(Clone, Debug)]
pub(super) enum PictureState {
    Pending,
    Ready(Arc<BarePicture>),
    Failed,
}

/// Latest element details and screenshot state shared between `marks` and an in-flight `Send`.
#[derive(Clone, Debug)]
pub(super) struct PictureSnapshot {
    pub(super) about: Option<PageElement>,
    pub(super) picture: PictureState,
}

/// Metadata queued when `page.picture()` is requested, so `Event::Pictured` stores the bare screenshot with the part's
/// viewport rectangle and scroll position at capture time.
pub(super) struct PendingPicture {
    pub(super) mark_id: u64,
    pub(super) rect: [f32; 4],
    pub(super) shape: MarkShape,
    pub(super) scroll: [f32; 2],
}

/// Runtime mark geometry, field placements, hover state, element snapshots, and screenshots across all open pages,
/// keyed by immutable `PageAnchor::mark_id`.
#[derive(Default)]
pub(super) struct PageMarks {
    /// Latest known viewport rect for each `mark_id` (`None` means the element is gone after reload).
    pub(super) rects: HashMap<u64, Option<PageRect>>,
    /// Drawn shape in viewport coordinates awaiting its initial `Said::Kept` snapshot.
    pub(super) pending_shapes: HashMap<u64, MarkShape>,
    /// Drawn shape stored relative to the anchored element's top-left corner so it follows scrolling and reloads.
    pub(super) shapes: HashMap<u64, MarkShape>,
    /// Field offset relative to the part's outline or shape bounds corner, chosen once when marked or changed.
    pub(super) places: HashMap<u64, FieldPlace>,
    /// Whether each marked part has a wider ancestor ("The part around it").
    pub(super) can_widen: HashMap<u64, bool>,
    /// Whether each marked part can step back down after widening.
    pub(super) can_narrow: HashMap<u64, bool>,
    /// Element fingerprint captured when the part was marked (or widened/narrowed), used to detect post-send changes.
    pub(super) baseline_snaps: HashMap<u64, ElementSnap>,
    /// Most recent element fingerprint reported by `places`.
    pub(super) current_snaps: HashMap<u64, Option<ElementSnap>>,
    /// Badge target id (`mark_id`) currently hovered or keyboard-focused on each target.
    pub(super) hovered_badge: HashMap<Target, usize>,
    /// Whether the most recent field close on this target was triggered by Send (lifts upward on exit).
    pub(super) exit_sent: HashMap<Target, bool>,
    /// Per-mark screenshot channel, kept across tab/file switches until the comment (and any feedback batch) finishes.
    pub(super) pictures: HashMap<u64, Watch<PictureSnapshot>>,
}

pub(super) fn layer_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-marks".into(),
        Target::Slot => "hub-page-marks-0".into(),
    }
}

pub(super) fn draft_key(id: Target, review_key: &str) -> String {
    format!("{}:{review_key}", id.key("page-marks"))
}

pub(super) fn capture_key(id: Target) -> String {
    format!("{}-capture", layer_key(id))
}

pub(super) fn rest_key(id: Target) -> String {
    format!("{}-rest", layer_key(id))
}

pub(super) fn reveal_script(marks: &PageMarks, mark_id: u64) -> String {
    match marks.shapes.get(&mark_id).and_then(MarkShape::bounds) {
        Some([x, y, w, h]) => format!("vibest.reveal({mark_id}, [{x}, {y}, {w}, {h}])"),
        None => format!("vibest.reveal({mark_id})"),
    }
}

/// Returns the current [`Place::Page`] for `mark_id`, or `None` when the element is gone.
pub(crate) fn place_of(app: &App, mark_id: u64) -> Option<Place> {
    app[&WEB].marks.rects.get(&mark_id).copied().flatten().map(Place::Page)
}

pub(crate) fn reveal_mark(app: &mut App, id: Target, comment_id: u64) {
    let Some(key) = id.review_key(app) else { return };
    let mark_id = app[&STORE]
        .review(&key)
        .and_then(|review| review.get(comment_id))
        .and_then(Comment::page)
        .map(|page| page.mark_id);
    if let Some(mark_id) = mark_id {
        let script = reveal_script(&app[&WEB].marks, mark_id);
        if let Some(live) = app[&WEB].live.get_mut(&id) {
            live.pointing = true;
            live.over = None;
            live.page.run("vibest.clearOver()");
            live.page.run(&script);
        }
    }
}

pub(super) fn subscribe(app: &App, mark_id: u64) -> Option<Watcher<PictureSnapshot>> {
    app[&WEB].marks.pictures.get(&mark_id).map(Watch::watch)
}

pub(crate) fn is_gone(app: &App, mark_id: u64) -> bool {
    matches!(app[&WEB].marks.rects.get(&mark_id), Some(None))
}

pub(super) fn update_placed(
    marks: &mut PageMarks,
    mark_id: u64,
    rect: Option<[f32; 4]>,
    can_widen: bool,
    snap: Option<ElementSnap>,
) -> bool {
    let next = rect.map(PageRect::from_array);
    let prev_rect = marks.rects.insert(mark_id, next);
    let prev_widen = marks.can_widen.insert(mark_id, can_widen);
    let prev_snap = marks.current_snaps.insert(mark_id, snap.clone());
    prev_rect != Some(next) || prev_widen != Some(can_widen) || prev_snap != Some(snap)
}

pub(super) fn has_pending_pictures(marks: &PageMarks, live: &Live) -> bool {
    !live.pictured.is_empty()
        || live.tracked.iter().any(|mark_id| {
            marks
                .pictures
                .get(mark_id)
                .is_some_and(|tx| tx.with(|snap| matches!(snap.picture, PictureState::Pending)))
        })
}

pub(super) fn fail_picture(marks: &mut PageMarks, mark_id: u64) {
    if let Some(tx) = marks.pictures.get(&mark_id) {
        tx.update(|snap| {
            if matches!(snap.picture, PictureState::Pending) {
                snap.picture = PictureState::Failed;
            }
        });
    }
}

pub(super) fn fail_pending_pictures(marks: &mut PageMarks, live: &mut Live) {
    let mut ids: Vec<u64> = live.pictured.drain(..).map(|pending| pending.mark_id).collect();
    ids.extend(live.tracked.iter().copied());
    for mark_id in ids {
        fail_picture(marks, mark_id);
    }
}

/// Re-registers every existing page comment (saved, being written, and active post-send feedback marks) with
/// `page.js` after load or reload.
pub(super) fn find_on_load(app: &mut App, id: Target, review_key: &str) {
    let mut to_find = feedback::marks_to_find(app, review_key);
    let mut to_keep = vec![];
    if let Some(review) = app[&STORE].review(review_key) {
        for comment in review.all() {
            let Some(page) = comment.page() else { continue };
            match &page.about {
                Some(about) => to_find.push((page.mark_id, about.path.clone())),
                None => to_keep.push((page.mark_id, page.offset.array())),
            }
        }
    }
    if to_find.is_empty() && to_keep.is_empty() {
        return;
    }
    let to_keep_scripts: Vec<(u64, String)> = to_keep
        .into_iter()
        .map(|(number, [x, y])| {
            let script = app[&WEB]
                .marks
                .pending_shapes
                .get(&number)
                .and_then(|shape| keep_shape_script(number, shape))
                .unwrap_or_else(|| format!("vibest.keep({number}, [{x}, {y}])"));
            (number, script)
        })
        .collect();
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
    for (number, script) in to_keep_scripts {
        live.tracked.insert(number);
        live.page.run(&script);
    }
}

/// Handles `Said::Kept` and `Said::Changed`: records element details, relative offset, and field placement, and
/// requests a screenshot (always retaking it when widen/narrow changed the marked part).
pub(super) fn on_mark_snapshot(app: &mut App, id: Target, review_key: &str, snap: MarkSnapshot, retake_picture: bool) {
    let MarkSnapshot {
        number: mark_id,
        about,
        rect,
        place,
        can_widen,
        can_narrow,
        shift,
        snap: elem_snap,
        ..
    } = snap;
    let key = app[&WEB]
        .live
        .get(&id)
        .map(|live| live.review_key.clone())
        .unwrap_or_else(|| review_key.to_owned());
    let click_at = app[&STORE].review(&key).and_then(|review| {
        let comment = review
            .all()
            .find(|comment| comment.page().is_some_and(|page| page.mark_id == mark_id))?;
        let page = comment.page()?;
        if page.about.is_none() {
            Some([page.offset.x - shift[0], page.offset.y - shift[1]])
        } else {
            Some([rect[0] + page.offset.x, rect[1] + page.offset.y])
        }
    });
    let Some(click_at) = click_at else {
        return;
    };
    let rel = PagePoint::new(click_at[0] - rect[0], click_at[1] - rect[1]);
    app[&STORE].set_page_anchor(&key, mark_id, rel, about.clone());
    let webs = &mut app[&WEB];
    let viewport_shape = if let Some(raw) = webs.marks.pending_shapes.remove(&mark_id) {
        let shifted = raw.translated([-shift[0], -shift[1]]);
        webs.marks
            .shapes
            .insert(mark_id, shifted.translated([-rect[0], -rect[1]]));
        shifted
    } else if let Some(rel_shape) = webs.marks.shapes.get(&mark_id) {
        rel_shape.translated([rect[0], rect[1]])
    } else {
        MarkShape::Point
    };
    webs.marks.rects.insert(mark_id, Some(PageRect::from_array(rect)));
    webs.marks.places.insert(mark_id, place);
    webs.marks.can_widen.insert(mark_id, can_widen);
    webs.marks.can_narrow.insert(mark_id, can_narrow);
    if let Some(elem_snap) = elem_snap {
        webs.marks.baseline_snaps.insert(mark_id, elem_snap.clone());
        webs.marks.current_snaps.insert(mark_id, Some(elem_snap));
    }
    // Attention resolves with text only (no screenshots attached), so skip viewport capture there.
    if id == Target::Slot {
        return;
    }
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
        let scroll = webs.scroll.get(&live.scroll_key()).copied().unwrap_or([0.0, 0.0]);
        live.pictured.push_back(PendingPicture {
            mark_id,
            rect,
            shape: viewport_shape,
            scroll,
        });
        live.page.picture();
    }
}

/// Handles `Said::Missed` (click on empty page): drops the placeholder draft while keeping any earlier comment.
pub(super) fn on_missed(app: &mut App, id: Target, review_key: &str, mark_id: u64, tx: &mut Tx) {
    let key = app[&WEB]
        .live
        .get(&id)
        .map(|live| live.review_key.clone())
        .unwrap_or_else(|| review_key.to_owned());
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
    focus_layer(app, id, tx);
}

/// Handles `Event::Pictured`: stores the bare screenshot alongside the part's viewport rectangle and active theme so
/// outline and final sequential number are drawn when sending.
pub(super) fn on_pictured(marks: &mut PageMarks, live: &mut Live, bytes: Option<Vec<u8>>) {
    let Some(pending) = live.pictured.pop_front() else {
        return;
    };
    if live.pictured.iter().any(|later| later.mark_id == pending.mark_id) {
        return;
    }
    let state = match bytes {
        Some(raw) => PictureState::Ready(Arc::new(BarePicture {
            bytes: Arc::from(raw),
            rect: pending.rect,
            shape: pending.shape,
            scroll: pending.scroll,
            worn: live.worn.borrow().clone(),
        })),
        None => PictureState::Failed,
    };
    if let Some(tx) = marks.pictures.get(&pending.mark_id) {
        tx.update(|snap| snap.picture = state);
    }
}

/// Removes JS marks for any page comment that was cancelled, deleted, or dropped as empty.
pub(crate) fn reconcile(app: &mut App, id: Target) -> bool {
    let Some(key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) else {
        return false;
    };
    let mut active_marks: HashSet<u64> = app[&STORE]
        .review(&key)
        .map(|review| {
            review
                .all()
                .filter_map(Comment::page)
                .map(|page| page.mark_id)
                .collect()
        })
        .unwrap_or_default();
    active_marks.extend(feedback::active_mark_ids(app, Some(&key)));

    let webs = &mut app[&WEB];
    let mut changed = false;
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
        && marks.pending_shapes.is_empty()
        && marks.shapes.is_empty()
        && marks.places.is_empty()
        && marks.can_widen.is_empty()
        && marks.can_narrow.is_empty()
        && marks.pictures.is_empty()
    {
        return;
    }
    let mut live_ids: HashSet<u64> = app[&STORE]
        .reviews()
        .values()
        .flat_map(Review::all)
        .filter_map(Comment::page)
        .map(|page| page.mark_id)
        .collect();
    live_ids.extend(feedback::active_mark_ids(app, None));
    let marks = &mut app[&WEB].marks;
    marks.rects.retain(|id, _| live_ids.contains(id));
    marks.pending_shapes.retain(|id, _| live_ids.contains(id));
    marks.shapes.retain(|id, _| live_ids.contains(id));
    marks.places.retain(|id, _| live_ids.contains(id));
    marks.can_widen.retain(|id, _| live_ids.contains(id));
    marks.can_narrow.retain(|id, _| live_ids.contains(id));
    marks.baseline_snaps.retain(|id, _| live_ids.contains(id));
    marks.current_snaps.retain(|id, _| live_ids.contains(id));
    marks.pictures.retain(|id, _| live_ids.contains(id));
}

pub(super) fn part_name(comment: &Comment, is_gone_part: bool) -> String {
    if is_gone_part {
        return GONE_PART.into();
    }
    comment.page().map(|page| page.display_name()).unwrap_or_default()
}

pub(super) fn shape_anchor(app: &App, mark_id: u64, elem_rect: PageRect) -> [f32; 4] {
    let rect = elem_rect.array();
    app[&WEB]
        .marks
        .shapes
        .get(&mark_id)
        .and_then(|rel| rel.translated([rect[0], rect[1]]).bounds())
        .unwrap_or_else(|| outline_rect(rect))
}

fn mark_for(app: &App, review: &Review, comment: &Comment, is_open: bool) -> Option<Mark> {
    let page = comment.page()?;
    let number = review.message_number(comment)?;
    let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten()?.array();
    let shape = app[&WEB]
        .marks
        .shapes
        .get(&page.mark_id)
        .map(|rel| rel.translated([rect[0], rect[1]]))
        .unwrap_or(MarkShape::Point);
    let can_widen =
        matches!(shape, MarkShape::Point) && app[&WEB].marks.can_widen.get(&page.mark_id).copied().unwrap_or(false);
    Some(Mark {
        id: page.mark_id as usize,
        number,
        rect,
        shape,
        name: part_name(comment, false),
        text: comment.text.clone(),
        is_open,
        can_widen,
        ..Mark::default()
    })
}

pub(super) fn visible_viewport(live: &Live, size: [f32; 2]) -> [f32; 2] {
    let seen = live.view.unwrap_or(size);
    [size[0].min(seen[0]), size[1].min(seen[1])]
}

fn begin_mark(app: &mut App, id: Target, shape: PageShape, at: [f32; 2]) -> Option<u64> {
    let (label, key) = app[&WEB]
        .live
        .get(&id)
        .map(|live| (live.comment_label(), live.review_key.clone()))?;
    super::bar::close_list(app, id);
    app[&WEB].marks.exit_sent.insert(id, false);
    id.comments_mut(app).agents = MenuState::default();
    crate::comments::flush_target(app, id);
    super::bar::clear_sent(app, &key);
    feedback::turn_off_before(app, &key);
    feedback::finish_answered(app, &key);
    let mark_id = next_mark_id();
    let comment = Comment::on_page_shape(label, mark_id, shape, at);
    if id != Target::Slot {
        app[&WEB].marks.pictures.insert(
            mark_id,
            Watch::new(PictureSnapshot {
                about: None,
                picture: PictureState::Pending,
            }),
        );
    }
    app[&WEB].marks.hovered_badge.remove(&id);
    app[&STORE].write_comment(&key, comment);
    reconcile(app, id);
    Some(mark_id)
}

fn pick(app: &mut App, id: Target, at: [f32; 2], tx: &mut Tx) {
    let Some(mark_id) = begin_mark(app, id, PageShape::Point, at) else {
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

fn draw(app: &mut App, id: Target, shape: MarkShape, tx: &mut Tx) {
    let Some((_, _, pt)) = keep_shape_args(&shape) else {
        return;
    };
    let Some(mark_id) = begin_mark(app, id, shape_kind(&shape), pt) else {
        return;
    };
    let Some(script) = keep_shape_script(mark_id, &shape) else {
        return;
    };
    app[&WEB].marks.pending_shapes.insert(mark_id, shape);
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.over = None;
        live.tracked.insert(mark_id);
        live.page.run(&script);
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
            let Some(mark_id) = begin_mark(app, id, PageShape::Point, pt) else {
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

pub(super) fn open_comment(app: &mut App, id: Target, comment_id: u64, tx: &mut Tx) {
    let Some(key) = id.review_key(app) else { return };
    super::bar::close_list(app, id);
    super::bar::clear_sent(app, &key);
    app[&WEB].marks.exit_sent.insert(id, false);
    id.comments_mut(app).agents = MenuState::default();
    crate::comments::flush_target(app, id);
    app[&WEB].marks.hovered_badge.remove(&id);
    let mark_id = app[&STORE]
        .review(&key)
        .and_then(|review| review.get(comment_id))
        .and_then(Comment::page)
        .map(|page| page.mark_id);
    app[&STORE].edit_comment(&key, comment_id);
    let script = mark_id.map(|mark_id| reveal_script(&app[&WEB].marks, mark_id));
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.pointing = true;
        live.over = None;
        live.page.run("vibest.clearOver()");
        if let Some(script) = script {
            live.page.run(&script);
        }
    }
    reconcile(app, id);
    crate::comments::sync_target(app, id);
    tx.focus_when_shown(WORDS, false);
}

fn press_badge(app: &mut App, id: Target, target_id: usize, tx: &mut Tx) {
    let mark_id = target_id as u64;
    let Some(key) = id.review_key(app) else { return };
    let comment_id = app[&STORE].review(&key).and_then(|review| {
        review
            .comments
            .iter()
            .find(|comment| comment.page().is_some_and(|page| page.mark_id == mark_id))
            .map(|comment| comment.id)
    });
    // A part whose message is still on its way is the comment's.
    if let Some(comment_id) = comment_id {
        open_comment(app, id, comment_id, tx);
    } else {
        feedback_view::press_sent_badge(app, id, mark_id, tx);
    }
}

/// The marks overlay drawn above the live page.
#[allow(clippy::too_many_arguments)]
pub(super) fn layer(
    app: &App,
    id: Target,
    live: &Live,
    size: [f32; 2],
    bottom_inset: f32,
    round_bottom_right: bool,
    cx: &Cx<App>,
    k: &Kit,
) -> El {
    let review = app[&STORE].review(&live.review_key);
    let viewport = visible_viewport(live, size);
    let placement = Placement::viewport(viewport);
    let mut drawn = vec![];
    let mut gone_open = None;

    if let Some(review) = review {
        let writing_id = review.writing.as_ref().map(|comment| comment.id);
        for comment in &review.comments {
            let is_open = writing_id == Some(comment.id);
            if let Some(mark) = mark_for(app, review, comment, is_open) {
                drawn.push(mark);
            } else if is_open
                && let Some(page) = comment.page()
                && is_gone(app, page.mark_id)
            {
                let fk = field_key(id, page.mark_id);
                let has_words = !id.comments(app).words.text_with_preedit().trim().is_empty();
                let est_h = cx
                    .layout_size(&fk)
                    .map_or(if has_words { FIELD_OPEN_HEIGHT } else { FIELD_MIN_HEIGHT }, |s| s[1]);
                if let Some(pos) =
                    marks::field_place_above(None, None, placement, [field_width(viewport), est_h], bottom_inset)
                    && let Some(number) = review.message_number(comment)
                {
                    gone_open = Some((number, GONE_PART.to_owned(), pos));
                }
            }
        }
        if let Some(writing) = review.writing.as_ref().filter(|comment| comment.id == 0)
            && let Some(mark) = mark_for(app, review, writing, true)
        {
            drawn.push(mark);
        }
    }
    if id != Target::Slot {
        feedback_view::append_marks(app, live, &mut drawn);
    }

    let before = (id != Target::Slot)
        .then(|| feedback_view::before_overlay(app, live))
        .flatten();
    let flashes = if id != Target::Slot {
        feedback_view::flashes_for(app, id, live)
    } else {
        vec![]
    };
    let key = layer_key(id);
    let hovered_badge = app[&WEB].marks.hovered_badge.get(&id).copied();
    let mut layer = Layer::new(&key, &drawn, placement)
        .draft_key(&live.draft_key)
        .active(live.pointing)
        .tool(live.tool)
        .preview(active_preview(app, &live.draft_key))
        .round_bottom_right(round_bottom_right)
        .bottom_inset(bottom_inset)
        .hover(live.over.as_ref())
        .hovered_badge(hovered_badge)
        .before(before.as_ref())
        .flashes(&flashes)
        .gone_open(gone_open)
        .on_pick(move |app, at, tx| pick(app, id, at, tx))
        .on_draw(move |app, shape, tx| draw(app, id, shape, tx))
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
            if let Some(live) = app[&WEB].live.get_mut(&id) {
                let WheelEvent { x, y, dx, dy, .. } = event;
                let had_hover = live.over.take().is_some();
                live.page.run(&format!("vibest.wheel({x}, {y}, {}, {})", -dx, -dy));
                if had_hover {
                    tx.animated();
                } else {
                    tx.live_only();
                }
            } else {
                tx.live_only();
            }
            true
        });
    if id != Target::Slot {
        layer = layer.on_escape(move |app, tx| escape_layer(app, id, tx));
    }
    layer.build(k)
}

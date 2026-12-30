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
use vibest_state::comments::{Comment, FieldPlace, GONE_PART, PageElement, PagePoint, PageRect, Place, Review};
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::comments::WORDS;
use vibest_ui::marks::{self, FIELD_MIN_HEIGHT, FIELD_OPEN_HEIGHT, Layer, Mark, Placement, StepKey, field_width};

use super::WEB;
use super::field::{escape_layer, field_key, focus_layer, remove_open, widen_open};
use super::page::{Live, Worn};
use super::protocol::MarkSnapshot;
use crate::preview::Target;

static NEXT_MARK_ID: AtomicU64 = AtomicU64::new(1);

fn next_mark_id() -> u64 {
    NEXT_MARK_ID.fetch_add(1, Ordering::Relaxed)
}

/// Bare page screenshot captured at mark or widen/narrow time, paired with the part's viewport rectangle and theme so
/// outline and final sequential number are drawn when sending.
#[derive(Clone, Debug)]
pub(super) struct BarePicture {
    pub(super) bytes: Arc<[u8]>,
    pub(super) rect: [f32; 4],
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
/// viewport rectangle at capture time (outline and final sequential number are drawn at send time).
pub(super) struct PendingPicture {
    pub(super) mark_id: u64,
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
    /// Whether the most recent field close on this target was triggered by Send (lifts upward on exit).
    pub(super) exit_sent: HashMap<Target, bool>,
    /// Per-mark screenshot channel, kept across tab/file switches until the comment is removed.
    pub(super) pictures: HashMap<u64, Watch<PictureSnapshot>>,
}

pub(super) fn layer_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-marks".into(),
        Target::Slot => "hub-page-marks-0".into(),
    }
}

pub(super) fn capture_key(id: Target) -> String {
    format!("{}-capture", layer_key(id))
}

pub(super) fn rest_key(id: Target) -> String {
    format!("{}-rest", layer_key(id))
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
    if let (Some(mark_id), Some(live)) = (mark_id, app[&WEB].live.get_mut(&id)) {
        live.pointing = true;
        live.over = None;
        live.page.run("vibest.clearOver()");
        live.page.run(&format!("vibest.reveal({mark_id})"));
    }
}

pub(super) fn subscribe(app: &App, mark_id: u64) -> Option<Watcher<PictureSnapshot>> {
    app[&WEB].marks.pictures.get(&mark_id).map(Watch::watch)
}

pub(crate) fn is_gone(app: &App, mark_id: u64) -> bool {
    matches!(app[&WEB].marks.rects.get(&mark_id), Some(None))
}

pub(super) fn update_placed(marks: &mut PageMarks, mark_id: u64, rect: Option<[f32; 4]>, can_widen: bool) -> bool {
    let next = rect.map(PageRect::from_array);
    let prev_rect = marks.rects.insert(mark_id, next);
    let prev_widen = marks.can_widen.insert(mark_id, can_widen);
    prev_rect != Some(next) || prev_widen != Some(can_widen)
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
    let key = app[&WEB]
        .live
        .get(&id)
        .map(|live| live.review_key.clone())
        .unwrap_or_else(|| id.review_key_for(app, file));
    let click_at = app[&STORE].review(&key).and_then(|review| {
        let comment = review
            .all()
            .find(|comment| comment.page().is_some_and(|page| page.mark_id == mark_id))?;
        let page = comment.page()?;
        if page.about.is_none() {
            Some(page.offset.array())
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
    webs.marks.rects.insert(mark_id, Some(PageRect::from_array(rect)));
    webs.marks.places.insert(mark_id, place);
    webs.marks.can_widen.insert(mark_id, can_widen);
    webs.marks.can_narrow.insert(mark_id, can_narrow);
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
        live.pictured.push_back(PendingPicture { mark_id, rect });
        live.page.picture();
    }
}

/// Handles `Said::Missed` (click on empty page): drops the placeholder draft while keeping any earlier comment.
pub(super) fn on_missed(app: &mut App, id: Target, file: &PanelFile, mark_id: u64, tx: &mut Tx) {
    let key = app[&WEB]
        .live
        .get(&id)
        .map(|live| live.review_key.clone())
        .unwrap_or_else(|| id.review_key_for(app, file));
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

pub(super) fn part_name(comment: &Comment, is_gone_part: bool) -> String {
    if is_gone_part {
        return GONE_PART.into();
    }
    comment
        .page()
        .map(|page| {
            page.about
                .as_ref()
                .map(PageElement::display_name)
                .unwrap_or_else(|| page.file.clone())
        })
        .unwrap_or_default()
}

fn mark_for(app: &App, review: &Review, comment: &Comment, is_open: bool) -> Option<Mark> {
    let page = comment.page()?;
    let number = review.message_number(comment)?;
    let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten()?.array();
    let can_widen = app[&WEB].marks.can_widen.get(&page.mark_id).copied().unwrap_or(false);
    Some(Mark {
        number,
        rect,
        name: part_name(comment, false),
        text: comment.text.clone(),
        is_open,
        can_widen,
    })
}

pub(super) fn visible_viewport(live: &Live, size: [f32; 2]) -> [f32; 2] {
    let seen = live.view.unwrap_or(size);
    [size[0].min(seen[0]), size[1].min(seen[1])]
}

fn begin_mark(app: &mut App, id: Target, at: [f32; 2]) -> Option<u64> {
    let (file, key) = app[&WEB]
        .live
        .get(&id)
        .map(|live| (live.file.clone(), live.review_key.clone()))?;
    super::bar::close_list(app, id);
    app[&WEB].marks.exit_sent.insert(id, false);
    id.comments_mut(app).agents = MenuState::default();
    crate::comments::flush_target(app, id);
    super::bar::clear_sent(app, &key);
    let mark_id = next_mark_id();
    let comment = Comment::on_page(file_name(&file.path).into(), mark_id, at);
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
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.pointing = true;
        live.over = None;
        live.page.run("vibest.clearOver()");
        if let Some(mark_id) = mark_id {
            live.page.run(&format!("vibest.reveal({mark_id})"));
        }
    }
    reconcile(app, id);
    crate::comments::sync_target(app, id);
    tx.focus_when_shown(WORDS, false);
}

fn press_badge(app: &mut App, id: Target, number: usize, tx: &mut Tx) {
    let Some(key) = id.review_key(app) else { return };
    let comment_id = app[&STORE].review(&key).and_then(|review| {
        review
            .comments
            .iter()
            .find(|comment| comment.page().is_some() && review.message_number(comment) == Some(number))
            .map(|comment| comment.id)
    });
    if let Some(comment_id) = comment_id {
        open_comment(app, id, comment_id, tx);
    }
}

/// The marks overlay drawn above the live page.
pub(super) fn layer(
    app: &App,
    id: Target,
    live: &Live,
    size: [f32; 2],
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
                if let Some(pos) = marks::field_place(None, None, placement, [field_width(viewport), est_h])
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

    let key = layer_key(id);
    let hovered_badge = app[&WEB].marks.hovered_badge.get(&id).copied();
    let mut layer = Layer::new(&key, &drawn, placement)
        .active(live.pointing)
        .round_bottom_right(round_bottom_right)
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

//! Post-send live-page feedback lifecycle (Piece 5): tracking sent batches against exact agent turns, detecting
//! changes on reload/mutation, firing the green flash once per changed part, and running the 9 s auto-clear timer.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use rune::{LiveRegion, Tx, WakeKey};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::comments::{Comment, PageRect, TurnStage};
use vibest_ui::marks::{MarkShape, outline_rect};
use vibest_ui::tile::Arriving;

use super::WEB;
use super::bar;
use super::marks::{BarePicture, PageMarks, PictureState};
use super::protocol::ElementSnap;
use crate::preview::Target;

/// Grace window (in Rune seconds) after HTTP 200 to receive `session.inbox.enqueued` before falling back to Piece 3.
const CONFIRM_GRACE_S: f64 = 0.35;
/// How long an answered batch stays visible before clearing on its own.
const CLEAR_AFTER_S: f64 = 9.0;
/// Duration of the green highlight flash when a part changes or is revealed.
pub(super) const FLASH_FOR_S: f64 = 1.4;
pub(super) const FEEDBACK_WAKE: WakeKey = WakeKey::new(0x7669_6265_6665_6564);

static NEXT_SEQ: AtomicU64 = AtomicU64::new(1);

pub(super) fn next_seq() -> u64 {
    NEXT_SEQ.fetch_add(1, Ordering::Relaxed)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum BatchPhase {
    Sending,
    Waiting,
    Working,
    Answered,
}

pub(super) struct SentMark {
    pub(super) mark_id: u64,
    pub(super) number: usize,
    pub(super) path: Option<String>,
    pub(super) shape: MarkShape,
    pub(super) name: String,
    pub(super) text: String,
    pub(super) baseline: Option<ElementSnap>,
    /// Last known anchor corner in page coordinates (`view_corner + scroll`) so gone marks stay where the part stood.
    pub(super) last_page_pos: [f32; 2],
    pub(super) picture: Option<Arc<BarePicture>>,
    pub(super) changed: bool,
    pub(super) flashed: bool,
    pub(super) gone: bool,
}

pub(super) struct SentBatch {
    pub(super) seq: u64,
    pub(super) review_key: String,
    pub(super) request_id: String,
    pub(super) agent_name: String,
    pub(super) phase: BatchPhase,
    pub(super) marks: Vec<SentMark>,
    pub(super) confirming_since: Option<f64>,
    pub(super) clear_at: Option<f64>,
    pub(super) before_on: bool,
    pub(super) before_image: Option<Arriving>,
    /// Index into `marks` that `Show` or a badge click went to last (used by `Before`).
    pub(super) last_shown: Option<usize>,
    pub(super) show_cursor: usize,
    pub(super) announced_answered: bool,
}

pub(super) enum FlashKind {
    Mark(u64),
    Peek { page_rect: [f32; 4] },
}

pub(super) struct ActiveFlash {
    pub(super) key: String,
    pub(super) target: Target,
    pub(super) kind: FlashKind,
    pub(super) until: f64,
}

#[derive(Default)]
pub(super) struct Feedback {
    pub(super) batches: Vec<SentBatch>,
    pub(super) flashes: Vec<ActiveFlash>,
    /// Pending `(file_path, selector)` to reveal and flash once `Target`'s live page finishes loading.
    pub(super) pending_peek: HashMap<Target, (String, String)>,
    pub(super) bar_hovered: HashSet<Target>,
    pub(super) bar_focused: HashSet<Target>,
    pub(super) last_now: f64,
}

/// Summary of the active feedback batch for rendering the floating bar.
pub(super) enum BarFeedback<'a> {
    Sending,
    Working {
        agent_name: &'a str,
        count: usize,
    },
    Answered {
        changed: usize,
        has_before: bool,
        before_on: bool,
    },
}

/// Captures a snapshot of outgoing page comments and starts tracking their exact agent turn.
pub(super) fn begin_batch(
    app: &mut App,
    id: Target,
    review_key: String,
    request_id: String,
    agent_name: String,
    went: &[Comment],
) {
    finish_answered(app, &review_key);
    bar::clear_sent(app, &review_key);

    let scroll = app[&WEB]
        .live
        .get(&id)
        .and_then(|live| app[&WEB].scroll.get(&super::key(&live.file)).copied())
        .unwrap_or([0.0, 0.0]);
    let mut sent_marks = Vec::new();
    for (idx, comment) in went.iter().enumerate() {
        let Some(page) = comment.page() else { continue };
        let mark_id = page.mark_id;
        let shape = app[&WEB]
            .marks
            .shapes
            .get(&mark_id)
            .cloned()
            .unwrap_or(MarkShape::Point);
        let rect = app[&WEB].marks.rects.get(&mark_id).copied().flatten();
        let gone = matches!(app[&WEB].marks.rects.get(&mark_id), Some(None));
        let last_page_pos = anchor_page_pos(rect, &shape, scroll);
        let baseline = app[&WEB].marks.baseline_snaps.get(&mark_id).cloned();
        let picture = app[&WEB].marks.pictures.get(&mark_id).and_then(|tx| {
            tx.with(|snap| match &snap.picture {
                PictureState::Ready(bare) => Some(Arc::clone(bare)),
                _ => None,
            })
        });
        sent_marks.push(SentMark {
            mark_id,
            number: idx + 1,
            path: page.about.as_ref().map(|about| about.path.clone()),
            shape,
            name: page.display_name(),
            text: comment.text.clone(),
            baseline,
            last_page_pos,
            picture,
            changed: gone,
            flashed: false,
            gone,
        });
    }
    if sent_marks.is_empty() {
        return;
    }
    app[&WEB].feedback.batches.push(SentBatch {
        seq: next_seq(),
        review_key,
        request_id,
        agent_name,
        phase: BatchPhase::Sending,
        marks: sent_marks,
        confirming_since: None,
        clear_at: None,
        before_on: false,
        before_image: None,
        last_shown: None,
        show_cursor: 0,
        announced_answered: false,
    });
}

fn anchor_page_pos(rect: Option<PageRect>, shape: &MarkShape, scroll: [f32; 2]) -> [f32; 2] {
    let Some(rect) = rect else {
        return scroll;
    };
    let r = rect.array();
    let corner = match shape {
        MarkShape::Point => {
            let outline = outline_rect(r);
            [outline[0], outline[1]]
        }
        MarkShape::Box { rect: b } => [r[0] + b[0], r[1] + b[1]],
        MarkShape::Arrow { from, .. } => [r[0] + from[0], r[1] + from[1]],
        MarkShape::Pen { samples } => samples
            .first()
            .map_or([r[0], r[1]], |s| [r[0] + s.at[0], r[1] + s.at[1]]),
    };
    [corner[0] + scroll[0], corner[1] + scroll[1]]
}

/// Every `mark_id` kept alive by an active post-send batch (for `reconcile` and `gc_unused`).
pub(super) fn active_mark_ids(app: &App, review_key: Option<&str>) -> HashSet<u64> {
    app[&WEB]
        .feedback
        .batches
        .iter()
        .filter(|batch| review_key.is_none_or(|key| batch.review_key == key))
        .flat_map(|batch| batch.marks.iter().map(|mark| mark.mark_id))
        .collect()
}

/// Returns `(mark_id, path)` pairs of active feedback marks on `review_key` so `find_on_load` re-registers them.
pub(super) fn marks_to_find(app: &App, review_key: &str) -> Vec<(u64, String)> {
    app[&WEB]
        .feedback
        .batches
        .iter()
        .filter(|batch| batch.review_key == review_key)
        .flat_map(|batch| {
            batch
                .marks
                .iter()
                .filter_map(|mark| mark.path.as_ref().map(|path| (mark.mark_id, path.clone())))
        })
        .collect()
}

/// Returns the latest active feedback bar state for `review_key`, if any.
pub(super) fn bar_state<'a>(app: &'a App, review_key: &str) -> Option<BarFeedback<'a>> {
    let batch = app[&WEB]
        .feedback
        .batches
        .iter()
        .rev()
        .find(|batch| batch.review_key == review_key)?;
    Some(match batch.phase {
        BatchPhase::Sending => BarFeedback::Sending,
        BatchPhase::Waiting | BatchPhase::Working => BarFeedback::Working {
            agent_name: batch.agent_name.as_str(),
            count: batch.marks.len(),
        },
        BatchPhase::Answered => {
            let changed = batch.marks.iter().filter(|mark| mark.changed).count();
            let has_before = before_mark_index(batch).is_some();
            BarFeedback::Answered {
                changed,
                has_before,
                before_on: batch.before_on,
            }
        }
    })
}

pub(super) fn before_mark_index(batch: &SentBatch) -> Option<usize> {
    if let Some(idx) = batch.last_shown
        && batch.marks.get(idx).is_some_and(|mark| mark.picture.is_some())
    {
        return Some(idx);
    }
    batch
        .marks
        .iter()
        .position(|mark| mark.changed && mark.picture.is_some())
        .or_else(|| batch.marks.iter().position(|mark| mark.picture.is_some()))
}

/// Whether `review_key` currently has a feedback batch in `Before` mode.
pub(super) fn is_before_on(app: &App, review_key: &str) -> bool {
    app[&WEB]
        .feedback
        .batches
        .iter()
        .rev()
        .find(|batch| batch.review_key == review_key)
        .is_some_and(|batch| batch.before_on)
}

/// Turns off `Before` for `review_key`, if active. Returns whether it was on.
pub(super) fn turn_off_before(app: &mut App, review_key: &str) -> bool {
    let mut was_on = false;
    for batch in &mut app[&WEB].feedback.batches {
        if batch.review_key == review_key && batch.before_on {
            batch.before_on = false;
            batch.before_image = None;
            was_on = true;
        }
    }
    was_on
}

/// Closes any `Answered` batch on `review_key` (called by `×`, Escape, or starting new marking).
pub(super) fn finish_answered(app: &mut App, review_key: &str) -> bool {
    let mut removed = Vec::new();
    app[&WEB].feedback.batches.retain(|batch| {
        if batch.review_key == review_key && batch.phase == BatchPhase::Answered {
            removed.push(batch.request_id.clone());
            false
        } else {
            true
        }
    });
    if removed.is_empty() {
        return false;
    }
    for req in removed {
        app[&STORE].forget_page_turn(&req);
    }
    true
}

/// Clears target-local hover/focus/flash state when a live target is dropped or unmounted.
pub(super) fn drop_target(app: &mut App, id: Target, review_key: Option<&str>) {
    let fb = &mut app[&WEB].feedback;
    fb.bar_hovered.remove(&id);
    fb.bar_focused.remove(&id);
    fb.flashes.retain(|flash| flash.target != id);
    if let Some(key) = review_key {
        turn_off_before(app, key);
    }
}

pub(super) fn set_bar_hovered(app: &mut App, id: Target, inside: bool) {
    if inside {
        app[&WEB].feedback.bar_hovered.insert(id);
    } else {
        app[&WEB].feedback.bar_hovered.remove(&id);
    }
}

pub(super) fn set_bar_focused(app: &mut App, id: Target, focused: bool) {
    if focused {
        app[&WEB].feedback.bar_focused.insert(id);
    } else {
        app[&WEB].feedback.bar_focused.remove(&id);
    }
}

pub(super) fn push_mark_flash(app: &mut App, id: Target, mark_id: u64, now: f64, tx: &mut Tx) {
    let until = now + FLASH_FOR_S;
    app[&WEB].feedback.flashes.push(ActiveFlash {
        key: format!("page-flash-{}", next_seq()),
        target: id,
        kind: FlashKind::Mark(mark_id),
        until,
    });
    tx.animated();
    tx.wake_at_key(FEEDBACK_WAKE, until);
}

/// Records newly arrived bare pictures / updated element snapshots & rects for any active sent marks, firing the
/// 1.4-second green flash the first time a visible sent part changes.
pub(super) fn on_places(app: &mut App, id: Target, scroll: [f32; 2], tx: &mut Tx) {
    let now = app[&WEB].feedback.last_now;
    let mut new_flashes: Vec<u64> = Vec::new();
    {
        let webs = &mut app[&WEB];
        let Some(review_key) = webs.live.get(&id).map(|live| live.review_key.clone()) else {
            return;
        };
        for batch in &mut webs.feedback.batches {
            if batch.review_key != review_key {
                continue;
            }
            for mark in &mut batch.marks {
                refresh_picture_and_about(mark, &webs.marks);
                match webs.marks.rects.get(&mark.mark_id).copied() {
                    Some(None) => {
                        mark.gone = true;
                        mark.changed = true;
                    }
                    Some(Some(rect)) => {
                        mark.gone = false;
                        mark.last_page_pos = anchor_page_pos(Some(rect), &mark.shape, scroll);
                        let now_changed = match (
                            &mark.baseline,
                            webs.marks.current_snaps.get(&mark.mark_id).and_then(Option::as_ref),
                        ) {
                            (Some(base), Some(curr)) => curr.differs_from(base),
                            _ => false,
                        };
                        mark.changed = now_changed;
                        if now_changed && !mark.flashed {
                            mark.flashed = true;
                            new_flashes.push(mark.mark_id);
                        }
                    }
                    None => {}
                }
            }
        }
    }
    for mark_id in new_flashes {
        push_mark_flash(app, id, mark_id, now, tx);
    }
}

fn refresh_picture_and_about(mark: &mut SentMark, marks: &PageMarks) {
    if (mark.picture.is_none() || mark.path.is_none())
        && let Some(tx) = marks.pictures.get(&mark.mark_id)
    {
        tx.with(|snap| {
            if mark.path.is_none()
                && let Some(about) = &snap.about
            {
                mark.path = Some(about.path.clone());
            }
            if mark.picture.is_none()
                && let PictureState::Ready(bare) = &snap.picture
            {
                mark.picture = Some(Arc::clone(bare));
            }
        });
    }
    if mark.baseline.is_none()
        && let Some(base) = marks.baseline_snaps.get(&mark.mark_id)
    {
        mark.baseline = Some(base.clone());
    }
}

/// Polls turn stages from `Store`, expires confirmation grace windows, pauses/fires 9-second auto-clear, and clears
/// finished green flashes.
pub(super) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    app[&WEB].feedback.last_now = now;

    let before_flashes = app[&WEB].feedback.flashes.len();
    app[&WEB].feedback.flashes.retain(|flash| flash.until > now);
    if app[&WEB].feedback.flashes.len() != before_flashes {
        changed = true;
    }

    let window_visible = app[&STORE].visible();
    let mut fallback_sent: Vec<(String, String)> = Vec::new();
    let mut forget_requests: Vec<String> = Vec::new();
    let mut announcements: Vec<(String, LiveRegion)> = Vec::new();
    let mut next_wake: Option<f64> = app[&WEB]
        .feedback
        .flashes
        .iter()
        .map(|flash| flash.until)
        .reduce(f64::min);

    let stages: Vec<Option<TurnStage>> = app[&WEB]
        .feedback
        .batches
        .iter()
        .map(|batch| app[&STORE].page_turn(&batch.request_id))
        .collect();

    let paused_keys: HashSet<String> = {
        let webs = &app[&WEB];
        let mut paused = HashSet::new();
        for (target, live) in &webs.live {
            if webs.feedback.bar_hovered.contains(target) || webs.feedback.bar_focused.contains(target) {
                paused.insert(live.review_key.clone());
            }
            if let Some(hovered_id) = webs.marks.hovered_badge.get(target).copied() {
                let is_sent = webs.feedback.batches.iter().any(|batch| {
                    batch.review_key == live.review_key
                        && batch.marks.iter().any(|mark| mark.mark_id as usize == hovered_id)
                });
                if is_sent {
                    paused.insert(live.review_key.clone());
                }
            }
        }
        paused
    };

    let mut idx = 0;
    let mut stage_idx = 0;
    while idx < app[&WEB].feedback.batches.len() {
        let stage = stages[stage_idx];
        stage_idx += 1;
        let mut drop_batch = false;
        {
            let webs = &mut app[&WEB];
            let batch = &mut webs.feedback.batches[idx];
            for mark in &mut batch.marks {
                refresh_picture_and_about(mark, &webs.marks);
            }
            match stage {
                Some(TurnStage::Sending) => {}
                Some(TurnStage::Confirming { .. }) => {
                    let since = *batch.confirming_since.get_or_insert(now);
                    let due = since + CONFIRM_GRACE_S;
                    if now >= due {
                        fallback_sent.push((batch.review_key.clone(), batch.agent_name.clone()));
                        forget_requests.push(batch.request_id.clone());
                        drop_batch = true;
                    } else {
                        next_wake = Some(next_wake.map_or(due, |cur| cur.min(due)));
                    }
                }
                Some(TurnStage::Unconfirmed) => {
                    fallback_sent.push((batch.review_key.clone(), batch.agent_name.clone()));
                    forget_requests.push(batch.request_id.clone());
                    drop_batch = true;
                }
                Some(TurnStage::Cancelled) | None => {
                    forget_requests.push(batch.request_id.clone());
                    drop_batch = true;
                }
                Some(TurnStage::Waiting { .. }) => {
                    batch.confirming_since = None;
                    if batch.phase != BatchPhase::Waiting {
                        batch.phase = BatchPhase::Waiting;
                        changed = true;
                    }
                }
                Some(TurnStage::Working { .. }) => {
                    batch.confirming_since = None;
                    if batch.phase != BatchPhase::Working {
                        batch.phase = BatchPhase::Working;
                        changed = true;
                    }
                }
                Some(TurnStage::Answered { .. }) => {
                    batch.confirming_since = None;
                    if batch.phase != BatchPhase::Answered {
                        batch.phase = BatchPhase::Answered;
                        batch.clear_at = Some(now + CLEAR_AFTER_S);
                        if !batch.announced_answered {
                            batch.announced_answered = true;
                            let changed_count = batch.marks.iter().filter(|mark| mark.changed).count();
                            let msg = if changed_count > 0 {
                                format!("{} answered. {changed_count} changed.", batch.agent_name)
                            } else {
                                format!("{} answered. Nothing changed.", batch.agent_name)
                            };
                            announcements.push((msg, LiveRegion::Polite));
                        }
                        changed = true;
                    }
                    let is_paused = !window_visible || batch.before_on || paused_keys.contains(&batch.review_key);
                    if let Some(due) = batch.clear_at {
                        if now >= due {
                            if is_paused {
                                let later = now + CLEAR_AFTER_S;
                                batch.clear_at = Some(later);
                                next_wake = Some(next_wake.map_or(later, |cur| cur.min(later)));
                            } else {
                                forget_requests.push(batch.request_id.clone());
                                drop_batch = true;
                            }
                        } else {
                            next_wake = Some(next_wake.map_or(due, |cur| cur.min(due)));
                        }
                    }
                }
            }
        }
        if drop_batch {
            app[&WEB].feedback.batches.remove(idx);
            changed = true;
        } else {
            idx += 1;
        }
    }

    for req in forget_requests {
        app[&STORE].forget_page_turn(&req);
    }
    for (review_key, agent_name) in fallback_sent {
        bar::show_sent(app, review_key, agent_name, now, tx);
        changed = true;
    }
    for (msg, region) in announcements {
        tx.announce(msg, region);
    }
    if let Some(due) = next_wake {
        tx.wake_at_key(FEEDBACK_WAKE, due);
    }
    changed
}

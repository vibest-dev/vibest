//! Presentation & interaction helpers for post-send live-page feedback: Before overlay, Show cycling, sent badge
//! click-to-reveal, Chat element peeking, and projecting sent marks and flashes for `vibest_ui::marks::Layer`.

use std::sync::Arc;

use rune::Tx;
use vibest_kernel::App;
use vibest_state::comments::PageRect;
use vibest_ui::marks::{BeforeOverlay, FlashOverlay, Mark, MarkShape, MarkStage, outline_rect};
use vibest_ui::tile::Arriving;

use super::WEB;
use super::feedback::{
    ActiveFlash, BatchPhase, FEEDBACK_WAKE, FLASH_FOR_S, FlashKind, before_mark_index, next_seq, push_mark_flash,
};
use super::marks::{BarePicture, reveal_script};
use super::page::{Live, Phase};
use crate::preview::Target;

/// Queues or immediately runs `vibest.peek(selector)` on `id` for `path` (from clicking a comment row in Chat).
pub(super) fn peek_selector(app: &mut App, id: Target, path: String, selector: String) {
    let ready = app[&WEB]
        .live
        .get(&id)
        .is_some_and(|live| live.file.path == path && live.is_settled && !matches!(live.phase, Phase::Failed(_)));
    if ready {
        run_peek(app, id, &selector);
    } else {
        app[&WEB].feedback.pending_peek.insert(id, (path, selector));
    }
}

/// Dispatches any pending `vibest.peek` selector once `id`'s live page has finished loading.
pub(super) fn flush_pending_peek(app: &mut App, id: Target) {
    let Some(current_path) = app[&WEB].live.get(&id).map(|live| live.file.path.clone()) else {
        return;
    };
    let matches = app[&WEB]
        .feedback
        .pending_peek
        .get(&id)
        .is_some_and(|(path, _)| *path == current_path);
    if matches && let Some((_, selector)) = app[&WEB].feedback.pending_peek.remove(&id) {
        run_peek(app, id, &selector);
    }
}

fn run_peek(app: &mut App, id: Target, selector: &str) {
    if let Some(live) = app[&WEB].live.get(&id) {
        let arg = serde_json::to_string(selector).unwrap_or_else(|_| "\"\"".into());
        live.page.run(&format!("vibest.peek({arg})"));
    }
}

/// Handles `Said::Peek { rect }`: triggers a 1.4-second green flash over the revealed part.
pub(super) fn on_peeked(app: &mut App, id: Target, rect: Option<[f32; 4]>, tx: &mut Tx) {
    let Some(rect) = rect else { return };
    let scroll = app[&WEB]
        .live
        .get(&id)
        .and_then(|live| app[&WEB].scroll.get(&super::key(&live.file)).copied())
        .unwrap_or([0.0, 0.0]);
    let page_rect = outline_rect([rect[0] + scroll[0], rect[1] + scroll[1], rect[2], rect[3]]);
    let now = app[&WEB].feedback.last_now;
    let until = now + FLASH_FOR_S;
    app[&WEB].feedback.flashes.push(ActiveFlash {
        key: format!("page-flash-{}", next_seq()),
        target: id,
        kind: FlashKind::Peek { page_rect },
        until,
    });
    tx.animated();
    tx.wake_at_key(FEEDBACK_WAKE, until);
}

/// Toggles the "Before" screenshot overlay for the answered batch on `id`.
pub(super) fn toggle_before(app: &mut App, id: Target, tx: &mut Tx) {
    let Some(review_key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) else {
        return;
    };
    let target_bare: Option<Arc<BarePicture>> = {
        let Some(batch) = app[&WEB]
            .feedback
            .batches
            .iter_mut()
            .rev()
            .find(|batch| batch.review_key == review_key && batch.phase == BatchPhase::Answered)
        else {
            return;
        };
        if batch.before_on {
            batch.before_on = false;
            batch.before_image = None;
            None
        } else {
            let idx = before_mark_index(batch);
            let bare = idx.and_then(|i| batch.marks[i].picture.clone());
            if bare.is_some() {
                batch.before_on = true;
            }
            bare
        }
    };
    if let Some(bare) = target_bare {
        let arriving = Arriving::new(app, Arc::clone(&bare.bytes));
        if let Some(batch) = app[&WEB]
            .feedback
            .batches
            .iter_mut()
            .rev()
            .find(|batch| batch.review_key == review_key && batch.before_on)
        {
            batch.before_image = Some(arriving);
        }
        if let Some(live) = app[&WEB].live.get(&id) {
            live.page
                .run(&format!("vibest.restore({}, {})", bare.scroll[0], bare.scroll[1]));
        }
    }
    tx.animated();
}

/// Steps to the next changed mark in the answered batch on `id`, turning off `Before`, scrolling it into view, and
/// flashing it green.
pub(super) fn show_next_changed(app: &mut App, id: Target, tx: &mut Tx) {
    let Some(review_key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) else {
        return;
    };
    let mark_id = {
        let Some(batch) = app[&WEB]
            .feedback
            .batches
            .iter_mut()
            .rev()
            .find(|batch| batch.review_key == review_key && batch.phase == BatchPhase::Answered)
        else {
            return;
        };
        batch.before_on = false;
        batch.before_image = None;
        let changed_indices: Vec<usize> = batch
            .marks
            .iter()
            .enumerate()
            .filter_map(|(i, mark)| mark.changed.then_some(i))
            .collect();
        if changed_indices.is_empty() {
            return;
        }
        let chosen = changed_indices[batch.show_cursor % changed_indices.len()];
        batch.show_cursor = batch.show_cursor.wrapping_add(1);
        batch.last_shown = Some(chosen);
        batch.marks[chosen].mark_id
    };
    peek_sent_mark(app, id, mark_id, tx);
}

/// Handles pressing a sent (working/answered) badge on `id`: turns off `Before`, remembers it for `Before`, scrolls it
/// into view, and flashes it green. Returns `true` if `mark_id` belongs to a sent batch.
pub(super) fn press_sent_badge(app: &mut App, id: Target, mark_id: u64, tx: &mut Tx) -> bool {
    let Some(review_key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) else {
        return false;
    };
    let found = {
        let mut hit = false;
        for batch in &mut app[&WEB].feedback.batches {
            if batch.review_key != review_key {
                continue;
            }
            if let Some(idx) = batch.marks.iter().position(|mark| mark.mark_id == mark_id) {
                batch.before_on = false;
                batch.before_image = None;
                batch.last_shown = Some(idx);
                hit = true;
                break;
            }
        }
        hit
    };
    if found {
        peek_sent_mark(app, id, mark_id, tx);
    }
    found
}

fn peek_sent_mark(app: &mut App, id: Target, mark_id: u64, tx: &mut Tx) {
    let now = app[&WEB].feedback.last_now;
    let gone_pos = app[&WEB].feedback.batches.iter().find_map(|batch| {
        batch
            .marks
            .iter()
            .find(|mark| mark.mark_id == mark_id && mark.gone)
            .map(|mark| mark.last_page_pos)
    });
    if let Some([px, py]) = gone_pos {
        if let Some(live) = app[&WEB].live.get(&id) {
            let vh = live.view.map_or(480.0, |v| v[1]);
            let target_y = (py - (vh / 2.5).max(48.0)).max(0.0);
            let target_x = (px - 40.0).max(0.0);
            live.page.run(&format!("vibest.restore({target_x}, {target_y})"));
        }
        return;
    }
    let script = reveal_script(&app[&WEB].marks, mark_id);
    if let Some(live) = app[&WEB].live.get(&id) {
        live.page.run(&script);
    }
    push_mark_flash(app, id, mark_id, now, tx);
}

/// Returns the active `BeforeOverlay` for `live` when `Before` is on and its image is decoded.
pub(super) fn before_overlay(app: &App, live: &Live) -> Option<BeforeOverlay> {
    let batch = app[&WEB]
        .feedback
        .batches
        .iter()
        .rev()
        .find(|batch| batch.review_key == live.review_key && batch.before_on)?;
    let idx = before_mark_index(batch)?;
    let bare = batch.marks[idx].picture.as_ref()?;
    let image = batch
        .before_image
        .as_ref()
        .and_then(|arriving| arriving.image.clone())
        .filter(|image| image.is_ready() && image.error().is_none())?;
    let current_scroll = app[&WEB]
        .scroll
        .get(&super::key(&live.file))
        .copied()
        .unwrap_or([0.0, 0.0]);
    let size = bare
        .worn
        .as_ref()
        .map(|worn| worn.size)
        .or_else(|| image.intrinsic_size())?;
    Some(BeforeOverlay {
        image,
        at: [bare.scroll[0] - current_scroll[0], bare.scroll[1] - current_scroll[1]],
        size,
    })
}

/// Appends rendered `Mark` entries for every active post-send batch on `live.review_key`.
pub(super) fn append_marks(app: &App, live: &Live, out: &mut Vec<Mark>) {
    let scroll = app[&WEB]
        .scroll
        .get(&super::key(&live.file))
        .copied()
        .unwrap_or([0.0, 0.0]);
    let latest_seq = app[&WEB]
        .feedback
        .batches
        .iter()
        .rev()
        .find(|batch| batch.review_key == live.review_key)
        .map(|batch| batch.seq);

    for batch in &app[&WEB].feedback.batches {
        if batch.review_key != live.review_key {
            continue;
        }
        let is_latest = Some(batch.seq) == latest_seq;
        for mark in &batch.marks {
            let (stage, tip_detail) = match batch.phase {
                BatchPhase::Sending | BatchPhase::Waiting => {
                    (MarkStage::Waiting, format!("Waits for {}", batch.agent_name))
                }
                BatchPhase::Working => (MarkStage::Working, format!("{} is working on it", batch.agent_name)),
                BatchPhase::Answered => (
                    MarkStage::Answered { changed: mark.changed },
                    if mark.changed { "Changed" } else { "Not changed" }.into(),
                ),
            };
            let live_rect = app[&WEB].marks.rects.get(&mark.mark_id).copied().flatten();
            let (rect, shape, is_gone) = match live_rect {
                Some(rect) if !mark.gone => {
                    let r = rect.array();
                    let s = mark.shape.translated([r[0], r[1]]);
                    (r, s, false)
                }
                _ => {
                    let vx = mark.last_page_pos[0] - scroll[0];
                    let vy = mark.last_page_pos[1] - scroll[1];
                    ([vx, vy, 0.0, 0.0], MarkShape::Point, true)
                }
            };
            let key_id = if is_latest {
                format!("sent-{}", mark.number)
            } else {
                format!("prev-{}-{}", batch.seq, mark.number)
            };
            out.push(Mark {
                id: mark.mark_id as usize,
                number: mark.number,
                key_id: Some(key_id),
                rect,
                shape,
                name: mark.name.clone(),
                text: mark.text.clone(),
                tip_detail,
                stage,
                is_open: false,
                is_gone,
                can_widen: false,
            });
        }
    }
}

/// Returns active green flash overlays for `id`.
pub(super) fn flashes_for(app: &App, id: Target, live: &Live) -> Vec<FlashOverlay> {
    let scroll = app[&WEB]
        .scroll
        .get(&super::key(&live.file))
        .copied()
        .unwrap_or([0.0, 0.0]);
    app[&WEB]
        .feedback
        .flashes
        .iter()
        .filter(|flash| flash.target == id)
        .filter_map(|flash| {
            let rect = match flash.kind {
                FlashKind::Mark(mark_id) => {
                    let elem_rect = app[&WEB].marks.rects.get(&mark_id).copied().flatten()?.array();
                    super::marks::shape_anchor(app, mark_id, PageRect::from_array(elem_rect))
                }
                FlashKind::Peek { page_rect } => [
                    page_rect[0] - scroll[0],
                    page_rect[1] - scroll[1],
                    page_rect[2],
                    page_rect[3],
                ],
            };
            Some(FlashOverlay {
                key: flash.key.clone(),
                rect,
            })
        })
        .collect()
}

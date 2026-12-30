//! Point marks over a live HTML page, anchored to `ReviewStore` comments: the Comment toggle button, hover/click
//! picking, badge interaction, floating shared editor/card placement, and per-mark screenshot capture.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use rune::{El, Transition, Tx, WheelEvent, col};
use rune_kit::Kit;
use vibest_client::store::{STORE, doc_review_key};
use vibest_client::work::{Watch, Watcher};
use vibest_kernel::App;
use vibest_state::comments::{Comment, PageElement, PagePoint, PageRect, Place, Review};
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::comments::{self, WORDS};
use vibest_ui::marks::{self, Layer, Mark, Placement};
use vibest_ui::parts::pill;
use vibest_ui::style::{PANEL_CARD_ROUNDED, SIZE_POPOVER, SPACING_2, shadow_float};
use vibest_ui::theme::Palette;

use super::WEB;
use super::page::{Live, Phase};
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

/// Metadata queued when `page.picture()` is requested, so `Event::Pictured` draws the exact badge number, point, and
/// element outline.
pub(super) struct PendingPicture {
    pub(super) mark_id: u64,
    pub(super) number: usize,
    pub(super) at: [f32; 2],
    pub(super) rect: [f32; 4],
}

/// Runtime mark geometry and screenshots across all open pages, keyed by immutable `PageAnchor::mark_id`.
#[derive(Default)]
pub(super) struct PageMarks {
    /// Latest known viewport rect for each `mark_id` (`None` means the element is gone after reload).
    pub(super) rects: HashMap<u64, Option<PageRect>>,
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

fn layer_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-marks".into(),
        Target::Slot(slot) => format!("hub-page-marks-{slot}"),
    }
}

/// The "Comment" toggle button in the file header, shown when the live HTML page is loaded.
pub(crate) fn button(app: &App, id: Target, k: &Kit) -> Option<El> {
    let live = app[&WEB].live.get(&id)?;
    if !live.is_settled || matches!(live.phase, Phase::Failed(_)) {
        return None;
    }
    Some(
        pill("Comment", live.pointing)
            .on_press(move |app: &mut App| toggle(app, id))
            .build(k)
            .key(button_key(id)),
    )
}

fn toggle(app: &mut App, id: Target) {
    let next = {
        let Some(live) = app[&WEB].live.get_mut(&id) else {
            return;
        };
        live.over = None;
        live.pointing = !live.pointing;
        live.pointing
    };
    if !next {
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

pub(super) fn update_rect(marks: &mut PageMarks, mark_id: u64, rect: Option<[f32; 4]>) -> bool {
    let next = rect.map(PageRect::from_array);
    let prev = marks.rects.insert(mark_id, next);
    prev != Some(next)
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

/// Handles `Said::Kept`: records element details and relative offset in `ReviewStore`, and requests the mark snapshot.
pub(super) fn on_kept(app: &mut App, id: Target, file: &PanelFile, mark_id: u64, about: PageElement, rect: [f32; 4]) {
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
    let need_picture = webs
        .marks
        .pictures
        .get(&mark_id)
        .is_none_or(|tx| tx.with(|snap| matches!(snap.picture, PictureState::Pending)));
    if let Some(tx) = webs.marks.pictures.get(&mark_id) {
        tx.update(|snap| snap.about = Some(about));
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
        live.pictured.push_back(PendingPicture {
            mark_id,
            number,
            at: click_at,
            rect,
        });
        live.page.picture();
    }
}

/// Handles `Event::Pictured`: composites the numbered point mark onto the screenshot and notifies any waiting `Send`.
pub(super) fn on_pictured(marks: &mut PageMarks, live: &mut Live, bytes: Option<Vec<u8>>) {
    let Some(pending) = live.pictured.pop_front() else {
        return;
    };
    let state = match bytes {
        Some(raw) => {
            let worn = live.worn.borrow();
            let mark = Mark {
                number: pending.number,
                at: pending.at,
            };
            let drawn = worn
                .as_ref()
                .and_then(|worn| {
                    marks::draw_into_viewport_png(
                        &raw,
                        worn.size,
                        &mark,
                        Some(pending.rect),
                        &worn.palette,
                        worn.is_dark,
                    )
                    .ok()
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

/// Frees cached rects and screenshots for `mark_id`s that no longer exist in any review.
pub(super) fn gc_unused(app: &mut App) {
    if app[&WEB].marks.rects.is_empty() && app[&WEB].marks.pictures.is_empty() {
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

fn mark_for(app: &App, review: &Review, comment: &Comment) -> Option<Mark> {
    let page = comment.page()?;
    let rect = app[&WEB].marks.rects.get(&page.mark_id).copied().flatten();
    let at = page.mark_at(rect)?;
    Some(Mark {
        number: display_number(review, comment),
        at,
    })
}

fn visible_viewport(live: &Live, size: [f32; 2]) -> [f32; 2] {
    let seen = live.view.unwrap_or(size);
    [size[0].min(seen[0]), size[1].min(seen[1])]
}

fn card_width(viewport: [f32; 2]) -> f32 {
    SIZE_POPOVER.min((viewport[0] - 2.0 * SPACING_2).max(200.0))
}

/// Whether the active `writing` comment on `id` is currently drawn as a floating editor card over the live page.
pub(crate) fn is_writing_placed(app: &App, id: Target, review: &Review) -> bool {
    let Some(writing) = review.writing.as_ref() else {
        return false;
    };
    if writing.page().is_none() {
        return false;
    }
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
    let Some(mark) = mark_for(app, review, writing) else {
        return false;
    };
    marks::is_visible(&mark, placement)
        && marks::card_place(&mark, placement, [card_width(viewport), CARD_HEIGHT]).is_some()
}

fn pick(app: &mut App, id: Target, at: [f32; 2], tx: &mut Tx) {
    let Some(file) = app[&WEB].live.get(&id).map(|live| live.file.clone()) else {
        return;
    };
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
    app[&STORE].write_comment(&key, comment);
    reconcile(app, id);
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.over = None;
        live.tracked.insert(mark_id);
        live.page
            .run(&format!("vibest.keep({mark_id}, [{}, {}])", at[0], at[1]));
    }
    crate::comments::sync_target(app, id);
    tx.focus_when_shown(WORDS, false);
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
    let mut drawn = vec![];
    let mut selected = None;
    if let Some(review) = review {
        let writing_id = review.writing.as_ref().map(|comment| comment.id);
        for comment in &review.comments {
            if let Some(mark) = mark_for(app, review, comment) {
                if writing_id == Some(comment.id) {
                    selected = Some(mark.number);
                }
                drawn.push(mark);
            }
        }
        if let Some(writing) = review.writing.as_ref().filter(|comment| comment.id == 0)
            && let Some(mark) = mark_for(app, review, writing)
        {
            selected = Some(mark.number);
            drawn.push(mark);
        }
        if selected.is_none()
            && let Some(sel_id) = app[&WEB].marks.selected.get(&id).copied()
            && let Some(comment) = review.get(sel_id)
        {
            selected = Some(display_number(review, comment));
        }
    }
    let placement = Placement::viewport(visible_viewport(live, size));
    let key = layer_key(id);
    Layer::new(&key, &drawn, placement)
        .active(live.pointing)
        .outline(live.over)
        .selected(selected)
        .on_pick(move |app, at, tx| pick(app, id, at, tx))
        .on_press(move |app, number, tx| press_badge(app, id, number, tx))
        .on_escape(move |app, _| {
            if app[&WEB].live.get(&id).is_some_and(|live| live.pointing) {
                toggle(app, id);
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

/// The floating shared editor or saved comment card positioned beside its badge on the live page.
pub(super) fn floating_card(app: &App, id: Target, live: &Live, size: [f32; 2], k: &Kit, _p: &Palette) -> Option<El> {
    let review_key = doc_review_key(&live.file);
    let review = app[&STORE].review(&review_key)?;
    let viewport = visible_viewport(live, size);
    let width = card_width(viewport);
    let placement = Placement::viewport(viewport);
    let actions = crate::comments::actions_target(id);
    let font = crate::comments::font(app);
    let places = id.places(app);
    let shadows = shadow_float();
    let wrap = |left: f32, top: f32, card: El| {
        col()
            .absolute(left, top)
            .w(width)
            .radius(PANEL_CARD_ROUNDED)
            .shadow(shadows[0].y, shadows[0].blur, shadows[0].color)
            .transition(Transition::none())
            .child(card)
    };

    if let Some(writing) = review.writing.as_ref().filter(|comment| comment.page().is_some()) {
        let mark = mark_for(app, review, writing)?;
        if !marks::is_visible(&mark, placement) {
            return None;
        }
        let [left, top] = marks::card_place(&mark, placement, [width, CARD_HEIGHT])?;
        let words = &id.comments(app).words;
        let card = comments::editor(writing, places.get(&writing.id), words, font, None, &actions, k);
        return Some(wrap(left, top, card));
    }

    let sel_id = app[&WEB].marks.selected.get(&id).copied()?;
    let comment = review.get(sel_id).filter(|comment| comment.page().is_some())?;
    let mark = mark_for(app, review, comment)?;
    if !marks::is_visible(&mark, placement) {
        return None;
    }
    let [left, top] = marks::card_place(&mark, placement, [width, CARD_HEIGHT])?;
    let card = comments::comment_card(comment, places.get(&comment.id), false, font, &actions, k);
    Some(wrap(left, top, card))
}

//! Per-mark bare screenshot types, capturing into `Store`, and hydrating restored drawn shapes and screenshots from
//! disk after a restart.

use std::sync::Arc;

use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_client::work::{Job, Watch};
use vibest_kernel::App;
use vibest_state::comments::{PageAnchor, PageElement, PagePicture, PagePoint, PageRect};
use vibest_ui::marks::MarkShape;
use vibest_ui::theme::Palette;

use super::WEB;
use super::marks::PageMarks;
use super::page::{Live, Worn};
use crate::preview::Target;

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

/// Newly captured bare screenshot waiting to be registered on its comment in `Store`.
pub(super) struct PictureToSave {
    pub(super) review_key: String,
    pub(super) mark_id: u64,
    pub(super) rect: PageRect,
    pub(super) scroll: PagePoint,
    pub(super) size: PagePoint,
    pub(super) dark: bool,
    pub(super) bytes: Arc<[u8]>,
}

/// Restored screenshot metadata converted once into viewport-space geometry and theme for rendering or sending.
pub(super) struct SavedPictureView {
    pub(super) file: String,
    rect: [f32; 4],
    shape: MarkShape,
    scroll: [f32; 2],
    worn: Worn,
}

impl SavedPictureView {
    pub(super) fn from_anchor(page: &PageAnchor, pic: &PagePicture, light: &Palette, dark: &Palette) -> Self {
        let rel_shape = page
            .drawing
            .as_ref()
            .map(MarkShape::from_page_drawing)
            .unwrap_or(MarkShape::Point);
        Self {
            file: pic.file.clone(),
            rect: pic.rect.array(),
            shape: rel_shape.translated([pic.rect.x, pic.rect.y]),
            scroll: pic.scroll.array(),
            worn: Worn {
                palette: if pic.dark { dark.clone() } else { light.clone() },
                is_dark: pic.dark,
                zoom: 1.0,
                size: pic.size.array(),
            },
        }
    }

    pub(super) fn into_bare(self, bytes: Arc<[u8]>) -> BarePicture {
        BarePicture {
            bytes,
            rect: self.rect,
            shape: self.shape,
            scroll: self.scroll,
            worn: Some(self.worn),
        }
    }
}

/// Background disk read for one restored mark's bare screenshot.
pub(super) struct LoadingPicture {
    job: Job<Option<Vec<u8>>>,
    view: SavedPictureView,
}

/// Handles `Event::Pictured`: stores the bare screenshot alongside the part's viewport rectangle and active theme so
/// outline and final sequential number are drawn when sending, returning persistence data for `Store`.
pub(super) fn on_pictured(marks: &mut PageMarks, live: &mut Live, bytes: Option<Vec<u8>>) -> Option<PictureToSave> {
    let pending = live.pictured.pop_front()?;
    if live.pictured.iter().any(|later| later.mark_id == pending.mark_id) {
        return None;
    }
    let worn = live.worn.borrow().clone();
    let (state, to_save) = match bytes {
        Some(raw) => {
            let bytes: Arc<[u8]> = Arc::from(raw);
            let size = worn.as_ref().map(|w| w.size).or(live.view).unwrap_or([640.0, 480.0]);
            let dark = worn.as_ref().is_some_and(|w| w.is_dark);
            let to_save = (!live.review_key.starts_with("att\0")).then(|| PictureToSave {
                review_key: live.review_key.clone(),
                mark_id: pending.mark_id,
                rect: PageRect::from_array(pending.rect),
                scroll: PagePoint::from_array(pending.scroll),
                size: PagePoint::from_array(size),
                dark,
                bytes: Arc::clone(&bytes),
            });
            let state = PictureState::Ready(Arc::new(BarePicture {
                bytes,
                rect: pending.rect,
                shape: pending.shape,
                scroll: pending.scroll,
                worn,
            }));
            (state, to_save)
        }
        None => (PictureState::Failed, None),
    };
    if let Some(tx) = marks.pictures.get(&pending.mark_id) {
        tx.update(|snap| snap.picture = state);
    }
    to_save
}

/// Registers newly captured screenshots in `Store` so `Keeper` writes them beside `state.json`.
pub(super) fn persist_captured(app: &mut App, captured: Vec<PictureToSave>) {
    for item in captured {
        app[&STORE].set_page_picture(
            &item.review_key,
            item.mark_id,
            item.rect,
            item.scroll,
            item.size,
            item.dark,
            item.bytes,
        );
    }
}

/// Restores saved drawn shapes and mark screenshots for comments loaded from `state.json` on `review_key`.
pub(super) fn hydrate_restored(app: &mut App, id: Target, review_key: &str) {
    let Some(review) = app[&STORE].review(review_key).cloned() else {
        return;
    };
    let light = app[&FILES].light().clone();
    let dark = app[&FILES].dark().clone();
    let mut to_load = Vec::new();
    for comment in review.all() {
        let Some(page) = comment.page() else { continue };
        let mark_id = page.mark_id;
        if let Some(drawing) = &page.drawing {
            app[&WEB]
                .marks
                .shapes
                .entry(mark_id)
                .or_insert_with(|| MarkShape::from_page_drawing(drawing));
        }
        if id == Target::Slot || app[&WEB].marks.pictures.contains_key(&mark_id) {
            continue;
        }
        let Some(pic) = &page.picture else { continue };
        let view = SavedPictureView::from_anchor(page, pic, &light, &dark);
        if let Some(bytes) = app[&STORE].page_picture_bytes(&pic.file) {
            app[&WEB].marks.pictures.insert(
                mark_id,
                Watch::new(PictureSnapshot {
                    about: page.about.clone(),
                    picture: PictureState::Ready(Arc::new(view.into_bare(bytes))),
                }),
            );
        } else if let Some(job) = app[&STORE].read_page_picture_job(&pic.file) {
            app[&WEB].marks.pictures.insert(
                mark_id,
                Watch::new(PictureSnapshot {
                    about: page.about.clone(),
                    picture: PictureState::Pending,
                }),
            );
            to_load.push((mark_id, LoadingPicture { job, view }));
        } else {
            app[&WEB].marks.pictures.insert(
                mark_id,
                Watch::new(PictureSnapshot {
                    about: page.about.clone(),
                    picture: PictureState::Failed,
                }),
            );
        }
    }
    for (mark_id, load) in to_load {
        app[&WEB].marks.loading_pictures.insert(mark_id, load);
    }
}

/// Finishes any background disk reads for restored mark pictures.
pub(super) fn poll_loading(app: &mut App) -> bool {
    let ready_ids: Vec<u64> = app[&WEB]
        .marks
        .loading_pictures
        .iter()
        .filter_map(|(&mark_id, load)| load.job.is_ready().then_some(mark_id))
        .collect();
    if ready_ids.is_empty() {
        return false;
    }
    let marks = &mut app[&WEB].marks;
    for mark_id in ready_ids {
        let Some(mut load) = marks.loading_pictures.remove(&mark_id) else {
            continue;
        };
        let state = match load.job.take().flatten() {
            Some(raw) => PictureState::Ready(Arc::new(load.view.into_bare(Arc::from(raw)))),
            None => PictureState::Failed,
        };
        if let Some(tx) = marks.pictures.get(&mark_id) {
            tx.update(|snap| snap.picture = state);
        }
    }
    true
}

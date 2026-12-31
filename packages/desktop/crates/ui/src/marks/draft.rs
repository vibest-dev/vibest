//! Live drag state for drawing a box, arrow, or freehand pen stroke over a page.

use std::collections::HashMap;

use rune::{Drag, Phase, Tx};
use vibest_kernel::{App, Slot};

use super::{DrawFn, HoverFn, MarkShape, PenSample, PickFn, Placement, Tool, VoidFn};

/// Pointer travel in viewport points after which a press turns into a drag (`pieces.md`).
pub(crate) const DRAG_THRESHOLD: f32 = 5.0;

/// Minimum width and height in viewport points for an area box to become a mark (`pieces.md`).
pub(crate) const MIN_BOX_SIDE: f32 = 8.0;

/// Minimum spacing between consecutive pen samples in viewport points.
const PEN_SAMPLE_STEP: f32 = 1.5;

#[derive(Default)]
pub(crate) struct Drafts {
    active: HashMap<String, ActiveDraft>,
}

/// Active drag drafts across open mark layers, keyed by each layer's root key.
pub(crate) static DRAFTS: Slot<Drafts> = Slot::new();

struct ActiveDraft {
    tool: Tool,
    start: [f32; 2],
    current: [f32; 2],
    samples: Vec<PenSample>,
    drawing: bool,
}

impl ActiveDraft {
    fn preview(&self) -> Option<MarkShape> {
        if !self.drawing {
            return None;
        }
        Some(match self.tool {
            Tool::Point => MarkShape::Box {
                rect: rect_between(self.start, self.current),
            },
            Tool::Arrow => MarkShape::Arrow {
                from: self.start,
                to: self.current,
            },
            Tool::Pen => MarkShape::Pen {
                samples: self.samples.clone(),
            },
        })
    }
}

/// Whether the user is actively dragging a drawn shape on the layer identified by `key`.
pub fn is_drawing(app: &App, key: &str) -> bool {
    app[&DRAFTS].active.get(key).is_some_and(|draft| draft.drawing)
}

/// Current live preview shape being drawn on `key`, if any.
pub fn active_preview(app: &App, key: &str) -> Option<MarkShape> {
    app[&DRAFTS].active.get(key).and_then(ActiveDraft::preview)
}

/// Drops any in-progress draft on `key` (for example when leaving marking mode or switching files).
pub fn clear_draft(app: &mut App, key: &str) {
    app[&DRAFTS].active.remove(key);
}

pub(crate) fn rect_between(a: [f32; 2], b: [f32; 2]) -> [f32; 4] {
    let min_x = a[0].min(b[0]);
    let min_y = a[1].min(b[1]);
    [min_x, min_y, (a[0] - b[0]).abs(), (a[1] - b[1]).abs()]
}

#[expect(clippy::too_many_arguments, reason = "drag state transition helper")]
pub(crate) fn handle_drag(
    app: &mut App,
    key: &str,
    tool: Tool,
    placement: Placement,
    drag: &Drag,
    on_pick: Option<&PickFn>,
    on_draw: Option<&DrawFn>,
    on_hover: Option<&HoverFn>,
    on_escape: Option<&VoidFn>,
    tx: &mut Tx,
) {
    let [vw, vh] = placement.viewport;
    let view_pt = [drag.x.clamp(0.0, vw), drag.y.clamp(0.0, vh)];
    let page_pt = placement.view_to_page(view_pt);

    match drag.phase {
        Phase::Down => {
            let start_view = [(drag.x - drag.dx).clamp(0.0, vw), (drag.y - drag.dy).clamp(0.0, vh)];
            let start = placement.view_to_page(start_view);
            let samples = if tool == Tool::Pen {
                vec![PenSample {
                    at: start,
                    time: drag.time,
                }]
            } else {
                Vec::new()
            };
            app[&DRAFTS].active.insert(
                key.to_owned(),
                ActiveDraft {
                    tool,
                    start,
                    current: start,
                    samples,
                    drawing: false,
                },
            );
            tx.live_only();
        }
        Phase::Move => {
            let started_now = {
                let Some(active) = app[&DRAFTS].active.get_mut(key) else {
                    tx.live_only();
                    return;
                };
                let start_view = placement.page_to_view(active.start);
                let far = (view_pt[0] - start_view[0]).hypot(view_pt[1] - start_view[1]);
                let started_now = !active.drawing && far > DRAG_THRESHOLD;
                if started_now {
                    active.drawing = true;
                }
                active.current = page_pt;
                if active.tool == Tool::Pen {
                    let far_enough = active.samples.last().is_none_or(|last| {
                        let prev = placement.page_to_view(last.at);
                        (prev[0] - view_pt[0]).hypot(prev[1] - view_pt[1]) >= PEN_SAMPLE_STEP
                    });
                    if far_enough {
                        active.samples.push(PenSample {
                            at: page_pt,
                            time: drag.time,
                        });
                    }
                }
                if !active.drawing {
                    tx.live_only();
                    return;
                }
                started_now
            };
            if started_now && let Some(cb) = on_hover {
                cb(app, None, tx);
            }
        }
        Phase::Up => {
            let finished = app[&DRAFTS].active.remove(key);
            if drag.cancelled() {
                let was_drawing = finished.as_ref().is_some_and(|draft| draft.drawing);
                if !was_drawing
                    && drag.escaped()
                    && let Some(cb) = on_escape
                {
                    cb(app, tx);
                }
                return;
            }
            let Some(mut active) = finished else {
                let start_view = [(drag.x - drag.dx).clamp(0.0, vw), (drag.y - drag.dy).clamp(0.0, vh)];
                if let Some(cb) = on_pick {
                    cb(app, placement.view_to_page(start_view), tx);
                }
                return;
            };
            if !active.drawing {
                if let Some(cb) = on_pick {
                    cb(app, active.start, tx);
                }
                return;
            }
            let shape = match active.tool {
                Tool::Point => {
                    let rect = rect_between(active.start, page_pt);
                    (rect[2] * placement.scale >= MIN_BOX_SIDE && rect[3] * placement.scale >= MIN_BOX_SIDE)
                        .then_some(MarkShape::Box { rect })
                }
                Tool::Arrow => {
                    let len = ((page_pt[0] - active.start[0]) * placement.scale)
                        .hypot((page_pt[1] - active.start[1]) * placement.scale);
                    (len >= DRAG_THRESHOLD).then_some(MarkShape::Arrow {
                        from: active.start,
                        to: page_pt,
                    })
                }
                Tool::Pen => {
                    let push_end = active.samples.last().is_none_or(|last| {
                        let prev = placement.page_to_view(last.at);
                        (prev[0] - view_pt[0]).hypot(prev[1] - view_pt[1]) >= 0.25
                    });
                    if push_end {
                        active.samples.push(PenSample {
                            at: page_pt,
                            time: drag.time,
                        });
                    }
                    let path_len: f32 = active
                        .samples
                        .windows(2)
                        .map(|pair| {
                            let a = placement.page_to_view(pair[0].at);
                            let b = placement.page_to_view(pair[1].at);
                            (b[0] - a[0]).hypot(b[1] - a[1])
                        })
                        .sum();
                    (active.samples.len() >= 2 && path_len >= DRAG_THRESHOLD).then_some(MarkShape::Pen {
                        samples: active.samples,
                    })
                }
            };
            if let Some(shape) = shape
                && let Some(cb) = on_draw
            {
                cb(app, shape, tx);
            }
        }
    }
}

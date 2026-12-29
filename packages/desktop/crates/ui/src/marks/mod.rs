//! Interactive marking overlay for any surface that scrolls and zooms (pages, pictures, PDFs).
//!
//! Draws numbered marks (`Point`, `Box`, `Arrow`, `Pen`) and live drag previews in Rune using DESIGN.md tokens,
//! culls marks outside the visible viewport, passes clicks and scrolling through when no tool is active (except on
//! the round number badges), computes comment card positions beside marks, and composites a mark into a PNG snapshot.

mod paint;
mod png;
pub(crate) mod story;
mod stroke;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::Arc;

use rune::{Cursor, Drag, El, Phase, PointerEvent, Transition, Tx, WheelEvent, el};
use rune_kit::Kit;
use vibest_kernel::{App, Slot};

use crate::style::{BORDER_FOCUS, SIZE_TILE, SPACING_1, SPACING_2};
use crate::theme::Palette;

pub use self::paint::state_colors as mark_colors;
use self::paint::{ARROW_HEAD_LEN, PEN_WIDTH, paint_badge, paint_outline, paint_shape, state_colors};
pub use self::png::{draw_into_png, draw_into_viewport_png};
pub use self::stroke::{build_outline, outline_bounds, point_hits_outline};

/// Minimum drag travel in viewport points to finish a `Box`, `Arrow`, or `Pen` mark.
const MIN_DRAG_POINTS: f32 = SPACING_1;

/// Minimum spacing between consecutive freehand pen samples in viewport points.
const PEN_SAMPLE_STEP: f32 = 0.5;

/// Hit tolerance around thin shapes (box borders, arrows, pen edges) in viewport points.
const SHAPE_HIT_TOLERANCE: f32 = SPACING_1 * 1.5;

/// The active marking tool.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Tool {
    Point,
    Box,
    Arrow,
    Pen,
}

/// The review state of a mark.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum MarkState {
    Written,
    Working,
    Answered,
    Changed,
}

/// One sampled point along a freehand stroke, in page coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PenSample {
    pub at: [f32; 2],
    /// Event timestamp in seconds on a steady clock, used for velocity-based stroke width.
    pub time: f64,
}

/// A mark's geometry in page coordinates.
#[derive(Clone, Debug, PartialEq)]
pub enum MarkShape {
    Point {
        at: [f32; 2],
    },
    /// Axis-aligned rectangle `[x, y, width, height]` with non-negative `width` and `height`.
    Box {
        rect: [f32; 4],
    },
    /// Directed segment from `from` to `to`, with the arrowhead at `to`.
    Arrow {
        from: [f32; 2],
        to: [f32; 2],
    },
    /// Freehand stroke sampled in page coordinates.
    Pen {
        samples: Vec<PenSample>,
    },
}

impl MarkShape {
    /// Tight axis-aligned bounding box `[x, y, width, height]` in page coordinates.
    pub fn bounds(&self) -> Option<[f32; 4]> {
        match self {
            Self::Point { at: [x, y] } => Some([*x, *y, 0.0, 0.0]),
            Self::Box { rect } => Some(normalize_rect(*rect)),
            Self::Arrow { from, to } => {
                let min_x = from[0].min(to[0]);
                let min_y = from[1].min(to[1]);
                let max_x = from[0].max(to[0]);
                let max_y = from[1].max(to[1]);
                Some([min_x, min_y, max_x - min_x, max_y - min_y])
            }
            Self::Pen { samples } => {
                let outline = build_outline(samples, PEN_WIDTH);
                outline_bounds(&outline)
            }
        }
    }

    /// Anchor point in page coordinates where the round number badge sits.
    pub fn anchor(&self) -> Option<[f32; 2]> {
        match self {
            Self::Point { at } => Some(*at),
            Self::Box { rect } => {
                let [x, y, w, _] = normalize_rect(*rect);
                Some([x + w, y])
            }
            Self::Arrow { from, .. } => Some(*from),
            Self::Pen { samples } => samples.first().map(|sample| sample.at),
        }
    }
}

/// One numbered mark rendered on the layer.
#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub number: usize,
    pub shape: MarkShape,
    pub state: MarkState,
}

/// Maps between page coordinates and the overlay viewport.
///
/// A page point `p` draws at viewport coordinates `[(p[0] - offset[0]) * scale, (p[1] - offset[1]) * scale]`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placement {
    /// Top-left page coordinate currently visible at viewport `(0, 0)`.
    pub offset: [f32; 2],
    /// Zoom factor from page coordinates to viewport points (`> 0`).
    pub scale: f32,
    /// Visible viewport size `[width, height]` in points.
    pub viewport: [f32; 2],
}

impl Placement {
    pub const fn new(offset: [f32; 2], scale: f32, viewport: [f32; 2]) -> Self {
        Self {
            offset,
            scale,
            viewport,
        }
    }

    /// Identity placement (`offset = [0, 0]`, `scale = 1.0`) when mark coordinates are already in viewport points.
    pub const fn viewport(viewport: [f32; 2]) -> Self {
        Self::new([0.0, 0.0], 1.0, viewport)
    }

    pub fn is_valid(self) -> bool {
        self.scale.is_finite()
            && self.scale > 0.0
            && self.offset[0].is_finite()
            && self.offset[1].is_finite()
            && self.viewport[0].is_finite()
            && self.viewport[1].is_finite()
            && self.viewport[0] > 0.0
            && self.viewport[1] > 0.0
    }

    pub fn page_to_view(self, point: [f32; 2]) -> [f32; 2] {
        [
            (point[0] - self.offset[0]) * self.scale,
            (point[1] - self.offset[1]) * self.scale,
        ]
    }

    pub fn view_to_page(self, point: [f32; 2]) -> [f32; 2] {
        if !self.scale.is_finite() || self.scale <= 0.0 {
            return self.offset;
        }
        [
            point[0] / self.scale + self.offset[0],
            point[1] / self.scale + self.offset[1],
        ]
    }

    pub fn rect_to_view(self, rect: [f32; 4]) -> [f32; 4] {
        let [x, y] = self.page_to_view([rect[0], rect[1]]);
        [x, y, rect[2] * self.scale, rect[3] * self.scale]
    }

    pub fn rect_to_page(self, rect: [f32; 4]) -> [f32; 4] {
        let [x, y] = self.view_to_page([rect[0], rect[1]]);
        if !self.scale.is_finite() || self.scale <= 0.0 {
            return [x, y, 0.0, 0.0];
        }
        [x, y, rect[2] / self.scale, rect[3] / self.scale]
    }
}

pub(crate) fn normalize_rect(rect: [f32; 4]) -> [f32; 4] {
    let (x, w) = if rect[2] < 0.0 {
        (rect[0] + rect[2], -rect[2])
    } else {
        (rect[0], rect[2])
    };
    let (y, h) = if rect[3] < 0.0 {
        (rect[1] + rect[3], -rect[3])
    } else {
        (rect[1], rect[3])
    };
    [x, y, w, h]
}

fn rect_between(a: [f32; 2], b: [f32; 2]) -> [f32; 4] {
    let min_x = a[0].min(b[0]);
    let min_y = a[1].min(b[1]);
    [min_x, min_y, (a[0] - b[0]).abs(), (a[1] - b[1]).abs()]
}

fn rects_intersect(a: [f32; 4], b: [f32; 4]) -> bool {
    a[0] <= b[0] + b[2] && a[0] + a[2] >= b[0] && a[1] <= b[1] + b[3] && a[1] + a[3] >= b[1]
}

fn pad_rect(rect: [f32; 4], pad: f32) -> [f32; 4] {
    [rect[0] - pad, rect[1] - pad, rect[2] + pad * 2.0, rect[3] + pad * 2.0]
}

/// Returns the round number badge's bounding rectangle `[x, y, SIZE_TILE, SIZE_TILE]` in viewport coordinates.
pub fn badge_rect(mark: &Mark, placement: Placement) -> Option<[f32; 4]> {
    if !placement.is_valid() {
        return None;
    }
    let anchor = mark.shape.anchor()?;
    let [vx, vy] = placement.page_to_view(anchor);
    let half = SIZE_TILE / 2.0;
    // Wholly inside while its place is.
    let [vw, vh] = placement.viewport;
    let is_inside = (0.0..=vw).contains(&vx) && (0.0..=vh).contains(&vy);
    let inside = |at: f32, room: f32| match is_inside {
        true => (at - half).min(room - SIZE_TILE).max(0.0),
        false => at - half,
    };
    Some([inside(vx, vw), inside(vy, vh), SIZE_TILE, SIZE_TILE])
}

/// Whether any part of `mark` (its shape or its badge) lies inside `placement.viewport`.
/// Marks for which this returns `false` are not mounted by [`Layer`].
pub fn is_visible(mark: &Mark, placement: Placement) -> bool {
    if !placement.is_valid() {
        return false;
    }
    let viewport = [0.0, 0.0, placement.viewport[0], placement.viewport[1]];
    if let Some(badge) = badge_rect(mark, placement)
        && rects_intersect(badge, viewport)
    {
        return true;
    }
    let Some(bounds) = mark.shape.bounds() else {
        return false;
    };
    let view_bounds = placement.rect_to_view(bounds);
    let margin = match mark.shape {
        MarkShape::Point { .. } => SIZE_TILE / 2.0,
        MarkShape::Box { .. } => BORDER_FOCUS,
        MarkShape::Arrow { .. } => ARROW_HEAD_LEN + BORDER_FOCUS,
        MarkShape::Pen { .. } => BORDER_FOCUS,
    };
    rects_intersect(pad_rect(view_bounds, margin), viewport)
}

/// Returns the topmost visible mark number whose round number badge contains `view_point`.
pub fn hit_badge(marks: &[Mark], placement: Placement, view_point: [f32; 2]) -> Option<usize> {
    if !placement.is_valid() {
        return None;
    }
    let radius = SIZE_TILE / 2.0;
    let radius_sq = radius * radius;
    marks.iter().rev().find_map(|mark| {
        if !is_visible(mark, placement) {
            return None;
        }
        let [x, y, w, h] = badge_rect(mark, placement)?;
        let dx = view_point[0] - (x + w / 2.0);
        let dy = view_point[1] - (y + h / 2.0);
        (dx * dx + dy * dy <= radius_sq).then_some(mark.number)
    })
}

/// Returns the topmost visible mark number hit at `view_point`, testing badges first and then shapes.
pub fn hit_mark(marks: &[Mark], placement: Placement, view_point: [f32; 2]) -> Option<usize> {
    if let Some(number) = hit_badge(marks, placement, view_point) {
        return Some(number);
    }
    if !placement.is_valid() {
        return None;
    }
    marks.iter().rev().find_map(|mark| {
        if !is_visible(mark, placement) {
            return None;
        }
        hit_shape(&mark.shape, placement, view_point).then_some(mark.number)
    })
}

fn hit_shape(shape: &MarkShape, placement: Placement, view_point: [f32; 2]) -> bool {
    match shape {
        MarkShape::Point { at } => {
            let [vx, vy] = placement.page_to_view(*at);
            let r = SIZE_TILE / 2.0;
            (view_point[0] - vx).hypot(view_point[1] - vy) <= r
        }
        MarkShape::Box { rect } => {
            let [x, y, w, h] = placement.rect_to_view(normalize_rect(*rect));
            let outer = pad_rect([x, y, w, h], SHAPE_HIT_TOLERANCE);
            view_point[0] >= outer[0]
                && view_point[0] <= outer[0] + outer[2]
                && view_point[1] >= outer[1]
                && view_point[1] <= outer[1] + outer[3]
        }
        MarkShape::Arrow { from, to } => {
            let a = placement.page_to_view(*from);
            let b = placement.page_to_view(*to);
            distance_to_segment(view_point, a, b) <= SHAPE_HIT_TOLERANCE
        }
        MarkShape::Pen { samples } => {
            let page_outline = build_outline(samples, PEN_WIDTH);
            if page_outline.is_empty() {
                return false;
            }
            let page_pt = placement.view_to_page(view_point);
            let page_tol = SHAPE_HIT_TOLERANCE / placement.scale;
            point_hits_outline(page_pt, &page_outline, page_tol)
        }
    }
}

fn distance_to_segment(p: [f32; 2], a: [f32; 2], b: [f32; 2]) -> f32 {
    let ab = [b[0] - a[0], b[1] - a[1]];
    let len_sq = ab[0] * ab[0] + ab[1] * ab[1];
    if len_sq < 1e-6 {
        return (p[0] - a[0]).hypot(p[1] - a[1]);
    }
    let t = (((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / len_sq).clamp(0.0, 1.0);
    let proj = [a[0] + ab[0] * t, a[1] + ab[1] * t];
    (p[0] - proj[0]).hypot(p[1] - proj[1])
}

/// Computes the top-left viewport coordinate `[x, y]` where a comment card of `card_size` should stand beside `mark`.
///
/// Prefers placing the card to the right of the mark (and its badge) with `SPACING_2` clearance; flips to the left
/// when the right side overflows the viewport; if neither side fits, places below or above, always clamped within the
/// viewport with `SPACING_2` margin.
pub fn card_place(mark: &Mark, placement: Placement, card_size: [f32; 2]) -> Option<[f32; 2]> {
    if !placement.is_valid() {
        return None;
    }
    let [vw, vh] = placement.viewport;
    let [cw, ch] = [card_size[0].max(0.0), card_size[1].max(0.0)];
    let pad = SPACING_2;

    let shape_view = mark.shape.bounds().map(|b| placement.rect_to_view(b));
    let badge_view = badge_rect(mark, placement);
    let [ax, ay, aw, ah] = match (shape_view, badge_view) {
        (Some(s), Some(b)) => union_rect(s, b),
        (Some(s), None) => s,
        (None, Some(b)) => b,
        (None, None) => return None,
    };

    let right_x = ax + aw + pad;
    let left_x = ax - pad - cw;
    let max_x = (vw - cw - pad).max(pad);
    let max_y = (vh - ch - pad).max(pad);

    let (x, y) = if right_x + cw <= vw - pad {
        (right_x, ay.clamp(pad, max_y))
    } else if left_x >= pad {
        (left_x, ay.clamp(pad, max_y))
    } else {
        let below_y = ay + ah + pad;
        let above_y = ay - pad - ch;
        let y = if below_y + ch <= vh - pad {
            below_y
        } else if above_y >= pad {
            above_y
        } else {
            ay.clamp(pad, max_y)
        };
        (ax.clamp(pad, max_x), y)
    };
    Some([x, y])
}

fn union_rect(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    let min_x = a[0].min(b[0]);
    let min_y = a[1].min(b[1]);
    let max_x = (a[0] + a[2]).max(b[0] + b[2]);
    let max_y = (a[1] + a[3]).max(b[1] + b[3]);
    [min_x, min_y, max_x - min_x, max_y - min_y]
}

/// Active in-progress drag gestures, keyed by [`Layer`]'s key.
#[derive(Default)]
pub(crate) struct Drafts {
    active: HashMap<String, ActiveDraft>,
}

#[derive(Clone, Debug)]
enum ActiveDraft {
    Point,
    Box { start: [f32; 2], current: [f32; 2] },
    Arrow { from: [f32; 2], to: [f32; 2] },
    Pen { samples: Vec<PenSample> },
}

impl ActiveDraft {
    fn preview_shape(&self) -> Option<MarkShape> {
        match self {
            Self::Point => None,
            Self::Box { start, current } => Some(MarkShape::Box {
                rect: rect_between(*start, *current),
            }),
            Self::Arrow { from, to } => Some(MarkShape::Arrow { from: *from, to: *to }),
            Self::Pen { samples } => (!samples.is_empty()).then(|| MarkShape::Pen {
                samples: samples.clone(),
            }),
        }
    }
}

pub(crate) static DRAFTS: Slot<Drafts> = Slot::new();

/// Returns the live shape currently being dragged on the layer named `key`, if any.
pub fn draft(app: &App, key: &str) -> Option<MarkShape> {
    app[&DRAFTS].active.get(key).and_then(ActiveDraft::preview_shape)
}

/// Clears any in-progress drag draft on the layer named `key`.
pub fn clear_draft(app: &mut App, key: &str) {
    app[&DRAFTS].active.remove(key);
}

type FinishFn = Arc<dyn Fn(&mut App, MarkShape, &mut Tx)>;
pub(super) type PressFn = Arc<dyn Fn(&mut App, usize, &mut Tx)>;
type EscapeFn = Arc<dyn Fn(&mut App, &mut Tx)>;
type HoverFn = Arc<dyn Fn(&mut App, Option<[f32; 2]>, &mut Tx)>;
type WheelFn = Arc<dyn Fn(&mut App, WheelEvent, &mut Tx) -> bool>;

/// Overlay element that renders visible marks and captures drawing gestures when a tool is chosen.
pub struct Layer<'a> {
    key: &'a str,
    marks: &'a [Mark],
    placement: Placement,
    tool: Option<Tool>,
    outline: Option<[f32; 4]>,
    selected: Option<usize>,
    on_finish: Option<FinishFn>,
    on_press: Option<PressFn>,
    on_escape: Option<EscapeFn>,
    on_hover: Option<HoverFn>,
    on_wheel: Option<WheelFn>,
}

impl<'a> Layer<'a> {
    pub fn new(key: &'a str, marks: &'a [Mark], placement: Placement) -> Self {
        Self {
            key,
            marks,
            placement,
            tool: None,
            outline: None,
            selected: None,
            on_finish: None,
            on_press: None,
            on_escape: None,
            on_hover: None,
            on_wheel: None,
        }
    }

    pub fn tool(mut self, tool: Option<Tool>) -> Self {
        self.tool = tool;
        self
    }

    /// Optional highlight rectangle `[x, y, width, height]` in page coordinates for the element under the pointer.
    pub fn outline(mut self, rect: Option<[f32; 4]>) -> Self {
        self.outline = rect;
        self
    }

    /// Highlights the round number badge of the selected mark with DESIGN.md's focus ring.
    pub fn selected(mut self, number: Option<usize>) -> Self {
        self.selected = number;
        self
    }

    /// Called with the finished mark shape in page coordinates.
    pub fn on_finish(mut self, f: impl Fn(&mut App, MarkShape, &mut Tx) + 'static) -> Self {
        self.on_finish = Some(Arc::new(f));
        self
    }

    /// Called with the pressed mark's number when its round badge is clicked.
    pub fn on_press(mut self, f: impl Fn(&mut App, usize, &mut Tx) + 'static) -> Self {
        self.on_press = Some(Arc::new(f));
        self
    }

    /// Called when Escape leaves the active tool (either idle or while cancelling a drag).
    pub fn on_escape(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_escape = Some(Arc::new(f));
        self
    }

    /// Called while a tool is active with the pointer position in page coordinates, or `None` on leave.
    pub fn on_hover(mut self, f: impl Fn(&mut App, Option<[f32; 2]>, &mut Tx) + 'static) -> Self {
        self.on_hover = Some(Arc::new(f));
        self
    }

    /// Called while a tool is active on wheel/trackpad scroll over the layer; return `true` if handled
    /// (for example forwarded to an inert hosted view) or `false` to let the scroll pass below.
    pub fn on_wheel(mut self, f: impl Fn(&mut App, WheelEvent, &mut Tx) -> bool + 'static) -> Self {
        self.on_wheel = Some(Arc::new(f));
        self
    }

    pub fn build(self, app: &App, k: &Kit) -> El {
        if !self.placement.is_valid() {
            return el().key(self.key);
        }
        let p = k.ext::<Palette>();
        let [vw, vh] = self.placement.viewport;
        let mut root = el()
            .key(self.key)
            .absolute(0.0, 0.0)
            .size(vw, vh)
            .clip_rounded(0.0)
            .occludes(false)
            .child_exit(Transition::none());

        if let Some(rect) = self.outline
            && let Some(outline_el) = paint_outline(rect, self.placement, &p, k.dark)
        {
            root = root.child(
                outline_el
                    .key(format!("{}-outline", self.key))
                    .transition(Transition::none()),
            );
        }

        let visible: Vec<&Mark> = self
            .marks
            .iter()
            .filter(|mark| is_visible(mark, self.placement))
            .collect();

        for mark in &visible {
            let (tone, _) = state_colors(mark.state, &p, k.dark);
            if let Some(shape_el) = paint_shape(&mark.shape, self.placement, tone, k.dark) {
                root = root.child(
                    shape_el
                        .key(format!("{}-shape-{}", self.key, mark.number))
                        .transition(Transition::none()),
                );
            }
        }

        if self.tool.is_some()
            && let Some(live) = draft(app, self.key)
            && let Some(draft_el) = paint_shape(&live, self.placement, p.link, k.dark)
        {
            root = root.child(
                draft_el
                    .key(format!("{}-draft", self.key))
                    .transition(Transition::none()),
            );
        }

        if let Some(tool) = self.tool {
            root = root.child(self.capture_surface(tool));
        }

        for mark in &visible {
            let is_selected = self.selected == Some(mark.number);
            if let Some(badge) = paint_badge(
                mark,
                self.placement,
                is_selected,
                k,
                &p,
                k.dark,
                true,
                false,
                self.key,
                self.on_press.clone(),
            ) {
                root = root.child(badge);
            }
        }

        root
    }

    fn capture_surface(&self, tool: Tool) -> El {
        let [vw, vh] = self.placement.viewport;
        let placement = self.placement;
        let key_drag = self.key.to_owned();
        let on_finish = self.on_finish.clone();
        let on_escape_drag = self.on_escape.clone();

        let mut surface = el()
            .key(format!("{}-capture", self.key))
            .absolute(0.0, 0.0)
            .size(vw, vh)
            .occludes(false)
            .transition(Transition::none())
            .hit()
            .cursor(Cursor::Crosshair)
            .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| {
                handle_drag(
                    app,
                    &key_drag,
                    tool,
                    placement,
                    drag,
                    on_finish.as_ref(),
                    on_escape_drag.as_ref(),
                    tx,
                );
            });

        // With wheel_passes_below Rune would not give this element the wheel at all.
        surface = match self.on_wheel.clone() {
            Some(on_wheel) => surface.on_wheel(move |app: &mut App, ev: WheelEvent, tx: &mut Tx| on_wheel(app, ev, tx)),
            None => surface.wheel_passes_below(),
        };

        let key_esc = self.key.to_owned();
        let on_escape = self.on_escape.clone();
        surface = surface.on_escape(move |app: &mut App, tx: &mut Tx| {
            app[&DRAFTS].active.remove(&key_esc);
            if let Some(cb) = &on_escape {
                cb(app, tx);
            }
        });

        if let Some(on_hover) = self.on_hover.clone() {
            let on_leave = on_hover.clone();
            surface = surface
                .on_pointer_move_local(move |app: &mut App, ev: PointerEvent, tx: &mut Tx| {
                    let pt = placement.view_to_page([ev.x.clamp(0.0, vw), ev.y.clamp(0.0, vh)]);
                    on_hover(app, Some(pt), tx);
                })
                .on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| {
                    if !inside {
                        on_leave(app, None, tx);
                    }
                });
        }

        surface
    }
}

#[expect(clippy::too_many_arguments, reason = "drag state transition helper")]
fn handle_drag(
    app: &mut App,
    key: &str,
    tool: Tool,
    placement: Placement,
    drag: &Drag,
    on_finish: Option<&FinishFn>,
    on_escape: Option<&EscapeFn>,
    tx: &mut Tx,
) {
    let [vw, vh] = placement.viewport;
    let clamped_view = [drag.x.clamp(0.0, vw), drag.y.clamp(0.0, vh)];
    let page_pt = placement.view_to_page(clamped_view);

    match drag.phase {
        Phase::Down => {
            let started = match tool {
                Tool::Point => ActiveDraft::Point,
                Tool::Box => ActiveDraft::Box {
                    start: page_pt,
                    current: page_pt,
                },
                Tool::Arrow => ActiveDraft::Arrow {
                    from: page_pt,
                    to: page_pt,
                },
                Tool::Pen => ActiveDraft::Pen {
                    samples: vec![PenSample {
                        at: page_pt,
                        time: drag.time,
                    }],
                },
            };
            app[&DRAFTS].active.insert(key.to_owned(), started);
        }
        Phase::Move => {
            let Some(active) = app[&DRAFTS].active.get_mut(key) else {
                return;
            };
            match active {
                ActiveDraft::Point => {}
                ActiveDraft::Box { current, .. } => *current = page_pt,
                ActiveDraft::Arrow { to, .. } => *to = page_pt,
                ActiveDraft::Pen { samples } => {
                    let far_enough = samples.last().is_none_or(|last| {
                        let a = placement.page_to_view(last.at);
                        (a[0] - clamped_view[0]).hypot(a[1] - clamped_view[1]) >= PEN_SAMPLE_STEP
                    });
                    if far_enough {
                        samples.push(PenSample {
                            at: page_pt,
                            time: drag.time,
                        });
                    }
                }
            }
        }
        Phase::Up => {
            let finished = app[&DRAFTS].active.remove(key);
            if drag.cancelled() {
                if drag.escaped()
                    && let Some(cb) = on_escape
                {
                    cb(app, tx);
                }
                return;
            }
            let Some(active) = finished else {
                return;
            };
            let shape = match active {
                ActiveDraft::Point => Some(MarkShape::Point { at: page_pt }),
                ActiveDraft::Box { start, .. } => {
                    let rect = rect_between(start, page_pt);
                    let diag = (rect[2] * placement.scale).hypot(rect[3] * placement.scale);
                    (diag >= MIN_DRAG_POINTS).then_some(MarkShape::Box { rect })
                }
                ActiveDraft::Arrow { from, .. } => {
                    let len =
                        ((page_pt[0] - from[0]) * placement.scale).hypot((page_pt[1] - from[1]) * placement.scale);
                    (len >= MIN_DRAG_POINTS).then_some(MarkShape::Arrow { from, to: page_pt })
                }
                ActiveDraft::Pen { mut samples } => {
                    let push_end = samples.last().is_none_or(|last| {
                        let a = placement.page_to_view(last.at);
                        (a[0] - clamped_view[0]).hypot(a[1] - clamped_view[1]) >= 0.25
                    });
                    if push_end {
                        samples.push(PenSample {
                            at: page_pt,
                            time: drag.time,
                        });
                    }
                    let path_len: f32 = samples
                        .windows(2)
                        .map(|pair| {
                            let a = placement.page_to_view(pair[0].at);
                            let b = placement.page_to_view(pair[1].at);
                            (b[0] - a[0]).hypot(b[1] - a[1])
                        })
                        .sum();
                    (samples.len() >= 2 && path_len >= MIN_DRAG_POINTS).then_some(MarkShape::Pen { samples })
                }
            };
            if let Some(shape) = shape
                && let Some(cb) = on_finish
            {
                cb(app, shape, tx);
            }
        }
    }
}

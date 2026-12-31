//! Geometry types and viewport placement helpers for marks over a live HTML page.

use rune::Image;
use vibest_state::comments::{FieldPlace, FieldSide, PageDrawing, PagePoint, PageRect, StrokePoint};

use super::paint::PEN_WIDTH;
use super::stroke::{build_outline, outline_bounds};
use crate::style::{SIZE_BAR, SIZE_TILE, SPACING_0_5, SPACING_1, SPACING_2, SPACING_3};

/// Clearance reserved at the bottom of the viewport for the floating bar (`SIZE_BAR + SPACING_3 + SPACING_2`).
pub const BAR_CLEARANCE: f32 = 60.0;

/// Total clearance reserved at the bottom of the viewport above any floating card/switcher and comment bar.
pub fn bottom_clearance(bottom_inset: f32) -> f32 {
    bottom_inset.max(SPACING_3) + SIZE_BAR + SPACING_2
}

/// Clearance above an outline reserved for the name tag when a field opens above the part.
const NAME_TAG_CLEARANCE: f32 = 32.0;

/// The active marking tool on a live HTML page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Tool {
    /// Click a part or drag an area box (`V`).
    #[default]
    Point,
    /// Drag an arrow pointing at a part (`A`).
    Arrow,
    /// Draw a freehand pen line around or across a part (`P`).
    Pen,
}

/// One sampled point along a freehand pen stroke, in page/viewport coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PenSample {
    pub at: [f32; 2],
    /// Event timestamp in seconds on a steady clock, used for velocity-based stroke width.
    pub time: f64,
}

/// How a mark is drawn on screen and into PNG snapshots.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum MarkShape {
    /// Element outline from a click (uses `Mark::rect`).
    #[default]
    Point,
    /// Dragged area rectangle `[x, y, width, height]`.
    Box { rect: [f32; 4] },
    /// Directed arrow from `from` (badge end) to `to` (arrowhead tip).
    Arrow { from: [f32; 2], to: [f32; 2] },
    /// Freehand pen stroke sampled along the drag.
    Pen { samples: Vec<PenSample> },
}

impl MarkShape {
    /// Converts a drawn shape (in element-relative coordinates) into its serializable state representation.
    pub fn to_page_drawing(&self) -> Option<PageDrawing> {
        match self {
            Self::Point => None,
            Self::Box { rect } => Some(PageDrawing::Box {
                rect: PageRect::from_array(*rect),
            }),
            Self::Arrow { from, to } => Some(PageDrawing::Arrow {
                from: PagePoint::from_array(*from),
                to: PagePoint::from_array(*to),
            }),
            Self::Pen { samples } => Some(PageDrawing::Pen {
                samples: samples
                    .iter()
                    .map(|sample| StrokePoint::new(sample.at, sample.time))
                    .collect(),
            }),
        }
    }

    /// Reconstructs a drawn shape from its persisted `PageDrawing`.
    pub fn from_page_drawing(drawing: &PageDrawing) -> Self {
        match drawing {
            PageDrawing::Box { rect } => Self::Box { rect: rect.array() },
            PageDrawing::Arrow { from, to } => Self::Arrow {
                from: from.array(),
                to: to.array(),
            },
            PageDrawing::Pen { samples } => Self::Pen {
                samples: samples
                    .iter()
                    .map(|sample| PenSample {
                        at: sample.at.array(),
                        time: sample.time,
                    })
                    .collect(),
            },
        }
    }

    /// Tight axis-aligned bounding box `[x, y, width, height]` for drawn shapes, or `None` for `Point`.
    pub fn bounds(&self) -> Option<[f32; 4]> {
        match self {
            Self::Point => None,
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
                outline_bounds(&outline).or_else(|| sample_bounds(samples))
            }
        }
    }

    /// Translates all geometry coordinates by `offset = [dx, dy]`.
    pub fn translated(&self, offset: [f32; 2]) -> Self {
        let [dx, dy] = offset;
        match self {
            Self::Point => Self::Point,
            Self::Box { rect } => Self::Box {
                rect: [rect[0] + dx, rect[1] + dy, rect[2], rect[3]],
            },
            Self::Arrow { from, to } => Self::Arrow {
                from: [from[0] + dx, from[1] + dy],
                to: [to[0] + dx, to[1] + dy],
            },
            Self::Pen { samples } => Self::Pen {
                samples: samples
                    .iter()
                    .map(|sample| PenSample {
                        at: [sample.at[0] + dx, sample.at[1] + dy],
                        time: sample.time,
                    })
                    .collect(),
            },
        }
    }
}

fn sample_bounds(samples: &[PenSample]) -> Option<[f32; 4]> {
    let first = samples.first()?;
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (first.at[0], first.at[1], first.at[0], first.at[1]);
    for sample in &samples[1..] {
        min_x = min_x.min(sample.at[0]);
        min_y = min_y.min(sample.at[1]);
        max_x = max_x.max(sample.at[0]);
        max_y = max_y.max(sample.at[1]);
    }
    Some([min_x, min_y, max_x - min_x, max_y - min_y])
}

/// Visual lifecycle stage of a rendered mark on a live HTML page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum MarkStage {
    /// Unsent mark: blue corner badge with sequential number.
    #[default]
    Kept,
    /// Sent and waiting in the agent's inbox: working indicator badge, quiet outline / half-opacity ink.
    Waiting,
    /// Claimed by the agent's active turn: working indicator badge, quiet outline / half-opacity ink.
    Working,
    /// The exact turn that took this message completed: green check badge, outline/ink hidden until hover or focus.
    Answered { changed: bool },
}

/// One numbered mark rendered on the layer, anchored to an HTML element's bounding rectangle.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Mark {
    /// Optional stable identity passed to badge press/hover callbacks (falls back to `number` when `0`).
    pub id: usize,
    pub number: usize,
    /// Optional key suffix distinguishing sent marks (`Some("sent-1")`) from unsent marks (`None` -> `"mark-1"`).
    pub key_id: Option<String>,
    /// Element bounding box `[x, y, width, height]` in page/viewport coordinates (or `[x, y, 0, 0]` when gone).
    pub rect: [f32; 4],
    /// Visual shape (`Point` element outline, or a drawn `Box`, `Arrow`, or `Pen` stroke).
    pub shape: MarkShape,
    /// Human-readable part name (`Heading “Review surface”`, `Box around heading`, `Arrow to button`, `Line at text`).
    pub name: String,
    /// Saved comment text shown when pointing at the badge.
    pub text: String,
    /// Secondary status line shown in the badge hover tooltip (empty defaults to `"Not sent yet"`).
    pub tip_detail: String,
    /// Lifecycle stage controlling badge appearance, outline visibility, and tooltip behaviour.
    pub stage: MarkStage,
    /// True while this mark's comment field is open (hides the badge, highlights outline/shape and tag).
    pub is_open: bool,
    /// True when the marked element was removed after reload (hides outline/shape; keeps badge at its saved point).
    pub is_gone: bool,
    /// True when the element has a wider parent ("The part around it"); only used for `MarkShape::Point`.
    pub can_widen: bool,
}

/// Brief green highlight drawn over a part when it changes or when revealed via Show / Chat.
#[derive(Clone, Debug, PartialEq)]
pub struct FlashOverlay {
    pub key: String,
    /// Bounding rectangle `[x, y, width, height]` in page/viewport coordinates.
    pub rect: [f32; 4],
}

/// Before snapshot laid directly over the live page at the exact scroll offset where the part was marked.
#[derive(Clone, Debug)]
pub struct BeforeOverlay {
    pub image: Image,
    /// Top-left viewport position `[x, y]` (`capture_scroll - current_scroll`).
    pub at: [f32; 2],
    /// Exact logical capture size `[width, height]` in points.
    pub size: [f32; 2],
}

impl Mark {
    /// Callback identifier for badge hover/press events (`id` when non-zero, else `number`).
    pub fn target_id(&self) -> usize {
        if self.id != 0 { self.id } else { self.number }
    }

    /// Key suffix for this mark's badge (`"mark-{n}"` for unsent marks, or custom `key_id` for sent marks).
    pub fn badge_key_suffix(&self) -> String {
        self.key_id.clone().unwrap_or_else(|| format!("mark-{}", self.number))
    }

    /// Bounding rectangle used for visibility culling and comment field anchoring.
    pub fn anchor_rect(&self) -> [f32; 4] {
        if self.is_gone {
            return [self.rect[0], self.rect[1], 0.0, 0.0];
        }
        match &self.shape {
            MarkShape::Point => outline_rect(self.rect),
            MarkShape::Box { rect } => normalize_rect(*rect),
            MarkShape::Arrow { .. } | MarkShape::Pen { .. } => {
                self.shape.bounds().unwrap_or_else(|| outline_rect(self.rect))
            }
        }
    }

    /// Anchor rectangle used to place the open name tag. Arrows place their tag at `from` (the start, where the number
    /// badge stands afterwards) so the tag never covers the arrowhead tip or the element it points at.
    pub fn tag_anchor(&self) -> [f32; 4] {
        match &self.shape {
            MarkShape::Arrow { from, .. } => [from[0], from[1], 0.0, 0.0],
            _ => self.anchor_rect(),
        }
    }

    /// Anchor point in page/viewport coordinates where the round number badge sits.
    pub fn badge_corner(&self) -> [f32; 2] {
        if self.is_gone {
            return [self.rect[0], self.rect[1]];
        }
        match &self.shape {
            MarkShape::Point => {
                let outline = outline_rect(self.rect);
                [outline[0], outline[1]]
            }
            MarkShape::Box { rect } => {
                let r = normalize_rect(*rect);
                [r[0], r[1]]
            }
            MarkShape::Arrow { from, .. } => *from,
            MarkShape::Pen { samples } => samples.first().map_or([self.rect[0], self.rect[1]], |s| s.at),
        }
    }
}

/// Element currently under the pointer or keyboard focus while marking.
#[derive(Clone, Debug, PartialEq)]
pub struct HoverTarget {
    pub rect: [f32; 4],
    pub name: String,
}

/// Direction of keyboard stepping on the marking layer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepKey {
    Next,
    Prev,
    Up,
    Keep,
}

/// Maps between page coordinates and the overlay viewport.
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

pub(crate) fn rects_intersect(a: [f32; 4], b: [f32; 4]) -> bool {
    a[0] <= b[0] + b[2] && a[0] + a[2] >= b[0] && a[1] <= b[1] + b[3] && a[1] + a[3] >= b[1]
}

pub(crate) fn rects_match(a: [f32; 4], b: [f32; 4]) -> bool {
    let a = normalize_rect(a);
    let b = normalize_rect(b);
    (a[0] - b[0]).abs() <= 1.0 && (a[1] - b[1]).abs() <= 1.0 && (a[2] - b[2]).abs() <= 1.0 && (a[3] - b[3]).abs() <= 1.0
}

/// Expands an element's bounding box by `SPACING_1` on all four sides to form its outline rectangle.
pub fn outline_rect(box_rect: [f32; 4]) -> [f32; 4] {
    let [x, y, w, h] = normalize_rect(box_rect);
    [x - SPACING_1, y - SPACING_1, w + 2.0 * SPACING_1, h + 2.0 * SPACING_1]
}

/// Computes the round number badge's viewport rectangle `[x, y, SIZE_TILE, SIZE_TILE]` for `mark`, checking visibility
/// against `mark.anchor_rect()` and centring on `mark.badge_corner()` (clamped `SPACING_1` inside the viewport).
pub fn badge_rect_for_mark(mark: &Mark, placement: Placement, occupied: &mut Vec<[f32; 2]>) -> Option<[f32; 4]> {
    badge_rect_with_corner(mark.anchor_rect(), mark.badge_corner(), placement, occupied)
}

/// Computes the round number badge's viewport rectangle `[x, y, SIZE_TILE, SIZE_TILE]`, centred on `outline`'s
/// upper-left corner, clamped `SPACING_1` inside the visible page (so tall parts starting above the viewport still
/// carry a number at their visible top), and offset side by side when another badge stands on the same spot.
pub fn badge_rect_at(outline: [f32; 4], placement: Placement, occupied: &mut Vec<[f32; 2]>) -> Option<[f32; 4]> {
    let norm = normalize_rect(outline);
    badge_rect_with_corner(norm, [norm[0], norm[1]], placement, occupied)
}

fn badge_rect_with_corner(
    anchor_bounds: [f32; 4],
    corner: [f32; 2],
    placement: Placement,
    occupied: &mut Vec<[f32; 2]>,
) -> Option<[f32; 4]> {
    if !placement.is_valid() {
        return None;
    }
    let view_outline = placement.rect_to_view(normalize_rect(anchor_bounds));
    let [vw, vh] = placement.viewport;
    let viewport = [0.0, 0.0, vw, vh];
    if !rects_intersect(view_outline, viewport) {
        return None;
    }
    let [ox, oy] = placement.page_to_view(corner);
    let half = SIZE_TILE / 2.0;
    let max_x = (vw - SIZE_TILE - SPACING_1).max(SPACING_1);
    let max_y = (vh - SIZE_TILE - SPACING_1).max(SPACING_1);
    let mut px = (ox - half).clamp(SPACING_1, max_x);
    let py = (oy - half).clamp(SPACING_1, max_y);
    let step = SIZE_TILE + SPACING_0_5;
    let near = SIZE_TILE - SPACING_0_5;
    while occupied
        .iter()
        .any(|&[ux, uy]| (ux - px).abs() < near && (uy - py).abs() < near)
    {
        px += step;
    }
    px = px.min(max_x);
    let rect = [px, py, SIZE_TILE, SIZE_TILE];
    occupied.push([px, py]);
    Some(rect)
}

/// Whether `box_rect`'s outline intersects the visible viewport.
pub fn is_visible(box_rect: [f32; 4], placement: Placement) -> bool {
    if !placement.is_valid() {
        return false;
    }
    let outline = placement.rect_to_view(outline_rect(box_rect));
    let viewport = [0.0, 0.0, placement.viewport[0], placement.viewport[1]];
    rects_intersect(outline, viewport)
}

/// Computes the top-left viewport position `[x, y]` of the element name tag on `outline`'s upper-left corner, or
/// inside the outline when there is no room above.
pub fn tag_place(outline: [f32; 4], placement: Placement, max_width: f32) -> Option<[f32; 2]> {
    if !placement.is_valid() {
        return None;
    }
    let [ox, oy, _, _] = placement.rect_to_view(normalize_rect(outline));
    let [vw, vh] = placement.viewport;
    let above = oy - SIZE_TILE - SPACING_1;
    let y = if above < SPACING_1 {
        (oy + SPACING_1).max(SPACING_1)
    } else {
        above
    };
    let y = y.clamp(SPACING_1, (vh - SIZE_TILE - SPACING_1).max(SPACING_1));
    let x = ox.clamp(
        SPACING_1,
        (vw - max_width.min(vw - 2.0 * SPACING_1) - SPACING_1).max(SPACING_1),
    );
    Some([x, y])
}

/// Computes the clamped viewport top-left `[x, y]` of a floating comment field of `field_size`, following `outline`
/// with the `place` offset chosen by `page.js` (or centred above the bar when `outline` is `None`, i.e. gone part),
/// keeping clear of `bottom_inset` (such as Attention's floating card) in addition to the comment bar.
pub fn field_place(
    outline: Option<[f32; 4]>,
    place: Option<FieldPlace>,
    placement: Placement,
    field_size: [f32; 2],
    bottom_inset: f32,
) -> Option<[f32; 2]> {
    if !placement.is_valid() {
        return None;
    }
    let [vw, vh] = placement.viewport;
    let [fw, fh] = [field_size[0].max(0.0), field_size[1].max(0.0)];
    let max_x = (vw - fw - SPACING_2).max(SPACING_2);
    let max_y = (vh - bottom_clearance(bottom_inset) - fh).max(SPACING_2);
    let Some(outline) = outline else {
        return Some([((vw - fw) / 2.0).clamp(SPACING_2, max_x), max_y]);
    };
    let [ox, oy, _, oh] = placement.rect_to_view(normalize_rect(outline));
    let place = place.unwrap_or(FieldPlace::new(FieldSide::Below, 0.0, oh + SPACING_2));
    let x = (ox + place.dx * placement.scale).clamp(SPACING_2, max_x);
    let raw_y = match place.side {
        FieldSide::Above => oy - NAME_TAG_CLEARANCE - fh,
        _ => oy + place.dy * placement.scale,
    };
    let y = raw_y.clamp(SPACING_2, max_y);
    Some([x, y])
}

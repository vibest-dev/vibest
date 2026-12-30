//! Interactive numbered point-mark overlay for live HTML pages.
//!
//! Draws the marking frame, active and kept element outlines (gliding in `FAST`), human-readable element name tags,
//! corner number badges (popping in with `MEDIUM`/`POP` and offsetting collisions side by side), and badge hover
//! tooltips in Rune using DESIGN.md tokens, and composites outline + corner badge into PNG snapshots.

mod bar;
mod field;
mod paint;
mod png;
pub(crate) mod story;
#[cfg(test)]
mod tests;

use std::sync::Arc;

use rune::{Color, Cursor, Drag, El, Key, KeyEvent, Mods, Phase, PointerEvent, Transition, Tx, WheelEvent, el};
use rune_kit::Kit;
use vibest_kernel::App;
use vibest_state::comments::{FieldPlace, FieldSide};

use self::paint::{paint_badge, paint_badge_tip, paint_frame, paint_outline, paint_tag};
use crate::motion::{FAST, glide};
use crate::style::{SIZE_TILE, SPACING_0_5, SPACING_1, SPACING_2};
use crate::theme::Palette;

pub use self::bar::{
    BarActions, BarState, BarView, ListItem, comment_button, comment_button_compact, floating_bar, preview_button,
};
pub use self::field::{
    FIELD_MIN_HEIGHT, FIELD_OPEN_HEIGHT, FieldActions, FieldAgent, FieldMode, FieldView, field, field_host, field_width,
};
pub use self::png::{draw_into_png, draw_into_viewport_png};

/// Clearance reserved at the bottom of the viewport for the floating bar (`SIZE_BAR + SPACING_3 + SPACING_2`).
pub const BAR_CLEARANCE: f32 = 60.0;

/// Clearance above an outline reserved for the name tag when a field opens above the part.
const NAME_TAG_CLEARANCE: f32 = 32.0;

/// One numbered mark rendered on the layer, anchored to an HTML element's bounding rectangle.
#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub number: usize,
    /// Element bounding box `[x, y, width, height]` in page/viewport coordinates.
    pub rect: [f32; 4],
    /// Human-readable part name (`Heading “Review surface”`, `Button “Save”`, `Picture`).
    pub name: String,
    /// Saved comment text shown when pointing at the badge.
    pub text: String,
    /// True while this mark's comment field is open (hides the badge, highlights outline and tag).
    pub is_open: bool,
    /// True when the element has a wider parent ("The part around it").
    pub can_widen: bool,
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

fn normalize_rect(rect: [f32; 4]) -> [f32; 4] {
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

fn rects_intersect(a: [f32; 4], b: [f32; 4]) -> bool {
    a[0] <= b[0] + b[2] && a[0] + a[2] >= b[0] && a[1] <= b[1] + b[3] && a[1] + a[3] >= b[1]
}

fn rects_match(a: [f32; 4], b: [f32; 4]) -> bool {
    let a = normalize_rect(a);
    let b = normalize_rect(b);
    (a[0] - b[0]).abs() <= 1.0 && (a[1] - b[1]).abs() <= 1.0 && (a[2] - b[2]).abs() <= 1.0 && (a[3] - b[3]).abs() <= 1.0
}

/// Expands an element's bounding box by `SPACING_1` on all four sides to form its outline rectangle.
pub fn outline_rect(box_rect: [f32; 4]) -> [f32; 4] {
    let [x, y, w, h] = normalize_rect(box_rect);
    [x - SPACING_1, y - SPACING_1, w + 2.0 * SPACING_1, h + 2.0 * SPACING_1]
}

/// Computes the round number badge's viewport rectangle `[x, y, SIZE_TILE, SIZE_TILE]`, centred on `outline`'s
/// upper-left corner, clamped `SPACING_1` inside the visible page (so tall parts starting above the viewport still
/// carry a number at their visible top), and offset side by side when another badge stands on the same spot.
pub fn badge_rect_at(outline: [f32; 4], placement: Placement, occupied: &mut Vec<[f32; 2]>) -> Option<[f32; 4]> {
    if !placement.is_valid() {
        return None;
    }
    let view_outline = placement.rect_to_view(normalize_rect(outline));
    let [vw, vh] = placement.viewport;
    let viewport = [0.0, 0.0, vw, vh];
    if !rects_intersect(view_outline, viewport) {
        return None;
    }
    let [ox, oy, _, _] = view_outline;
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
/// with the `place` offset chosen by `page.js` (or centred above the bar when `outline` is `None`, i.e. gone part).
pub fn field_place(
    outline: Option<[f32; 4]>,
    place: Option<FieldPlace>,
    placement: Placement,
    field_size: [f32; 2],
) -> Option<[f32; 2]> {
    if !placement.is_valid() {
        return None;
    }
    let [vw, vh] = placement.viewport;
    let [fw, fh] = [field_size[0].max(0.0), field_size[1].max(0.0)];
    let max_x = (vw - fw - SPACING_2).max(SPACING_2);
    let max_y = (vh - BAR_CLEARANCE - fh).max(SPACING_2);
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

type PickFn = Arc<dyn Fn(&mut App, [f32; 2], &mut Tx)>;
pub(crate) type PressFn = Arc<dyn Fn(&mut App, usize, &mut Tx)>;
pub(crate) type BadgeHoverFn = Arc<dyn Fn(&mut App, usize, bool, &mut Tx)>;
pub(crate) type VoidFn = Arc<dyn Fn(&mut App, &mut Tx)>;
type HoverFn = Arc<dyn Fn(&mut App, Option<[f32; 2]>, &mut Tx)>;
type WheelFn = Arc<dyn Fn(&mut App, WheelEvent, &mut Tx) -> bool>;
type StepFn = Arc<dyn Fn(&mut App, StepKey, &mut Tx)>;

/// Overlay element rendering the marking frame, part outlines, name tag, corner number badges, and badge hover tooltip.
pub struct Layer<'a> {
    key: &'a str,
    marks: &'a [Mark],
    placement: Placement,
    active: bool,
    round_bottom_right: bool,
    hover: Option<&'a HoverTarget>,
    hovered_badge: Option<usize>,
    /// Optional open comment whose element is gone (shown with its tag above the centred field).
    gone_open: Option<(usize, String, [f32; 2])>,
    on_pick: Option<PickFn>,
    on_press: Option<PressFn>,
    on_badge_hover: Option<BadgeHoverFn>,
    on_widen: Option<VoidFn>,
    on_remove: Option<VoidFn>,
    on_escape: Option<VoidFn>,
    on_hover: Option<HoverFn>,
    on_wheel: Option<WheelFn>,
    on_step: Option<StepFn>,
}

impl<'a> Layer<'a> {
    pub fn new(key: &'a str, marks: &'a [Mark], placement: Placement) -> Self {
        Self {
            key,
            marks,
            placement,
            active: false,
            round_bottom_right: true,
            hover: None,
            hovered_badge: None,
            gone_open: None,
            on_pick: None,
            on_press: None,
            on_badge_hover: None,
            on_widen: None,
            on_remove: None,
            on_escape: None,
            on_hover: None,
            on_wheel: None,
            on_step: None,
        }
    }

    /// Enables marking mode: draws the blue frame round the page and captures pointer clicks (arrow cursor).
    pub fn active(mut self, active: bool) -> Self {
        self.active = active;
        self
    }

    /// Whether the marking frame rounds its bottom-right corner (`false` when a list stands beside the page).
    pub fn round_bottom_right(mut self, round: bool) -> Self {
        self.round_bottom_right = round;
        self
    }

    /// Hovered or keyboard-focused part while marking (drawn with an active gliding outline and name tag).
    pub fn hover(mut self, hover: Option<&'a HoverTarget>) -> Self {
        self.hover = hover;
        self
    }

    /// Number of the kept badge currently hovered or focused (activates its outline and shows its tooltip).
    pub fn hovered_badge(mut self, number: Option<usize>) -> Self {
        self.hovered_badge = number;
        self
    }

    /// Tag metadata `(number, label, card_top_left)` when an open comment's part is gone after a page reload.
    pub fn gone_open(mut self, info: Option<(usize, String, [f32; 2])>) -> Self {
        self.gone_open = info;
        self
    }

    /// Called with the starting point of a click/press in page coordinates ("a press that moves counts where it began").
    pub fn on_pick(mut self, f: impl Fn(&mut App, [f32; 2], &mut Tx) + 'static) -> Self {
        self.on_pick = Some(Arc::new(f));
        self
    }

    /// Called when a kept number badge is clicked.
    pub fn on_press(mut self, f: impl Fn(&mut App, usize, &mut Tx) + 'static) -> Self {
        self.on_press = Some(Arc::new(f));
        self
    }

    /// Called when a badge gains/loses hover or keyboard focus.
    pub fn on_badge_hover(mut self, f: impl Fn(&mut App, usize, bool, &mut Tx) + 'static) -> Self {
        self.on_badge_hover = Some(Arc::new(f));
        self
    }

    /// Called when `"The part around it"` (`↑`) on the open tag is pressed.
    pub fn on_widen(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_widen = Some(Arc::new(f));
        self
    }

    /// Called when `"Remove"` (`×`) on the open tag is pressed.
    pub fn on_remove(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_remove = Some(Arc::new(f));
        self
    }

    /// Called when Escape is pressed on the marking layer.
    pub fn on_escape(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_escape = Some(Arc::new(f));
        self
    }

    /// Called while marking is active with the pointer position in page coordinates, or `None` on leave.
    pub fn on_hover(mut self, f: impl Fn(&mut App, Option<[f32; 2]>, &mut Tx) + 'static) -> Self {
        self.on_hover = Some(Arc::new(f));
        self
    }

    /// Called while marking is active on wheel/trackpad scroll over the layer.
    pub fn on_wheel(mut self, f: impl Fn(&mut App, WheelEvent, &mut Tx) -> bool + 'static) -> Self {
        self.on_wheel = Some(Arc::new(f));
        self
    }

    /// Called when arrow keys or Enter step through parts on the marking layer without a mouse.
    pub fn on_step(mut self, f: impl Fn(&mut App, StepKey, &mut Tx) + 'static) -> Self {
        self.on_step = Some(Arc::new(f));
        self
    }

    pub fn build(self, k: &Kit) -> El {
        if !self.placement.is_valid() {
            return el().key(self.key);
        }
        let p = k.ext::<Palette>();
        let [vw, vh] = self.placement.viewport;
        let mut root = el()
            .key(self.key)
            .absolute(0.0, 0.0)
            .size(vw, vh)
            .clip_soft(0.0)
            .occludes(false)
            .child_exit(Transition::none())
            .child(
                // Programmatic focus target when marking is off (after Send or Esc), keeping keyboard focus on the
                // layer instead of the native page without intercepting pointer clicks or entering the Tab ring.
                el().key(format!("{}-rest", self.key))
                    .absolute(0.0, 0.0)
                    .size(1.0, 1.0)
                    .focusable(true)
                    .tab_index(-1)
                    .focus_ring(0.0, 0.0, Color::TRANSPARENT)
                    .occludes(false)
                    .transition(Transition::none()),
            );
        if let Some(on_escape) = self.on_escape.clone() {
            root = root.on_escape(move |app: &mut App, tx: &mut Tx| on_escape(app, tx));
        }

        if self.active {
            root = root.child(paint_frame(self.key, [vw, vh], self.round_bottom_right, &p));
        }

        // Kept and open outlines beneath the capture surface.
        let mut open_mark: Option<&Mark> = None;
        for mark in self.marks {
            if mark.is_open {
                open_mark = Some(mark);
                if let Some(outline) = paint_outline(mark.rect, self.placement, true, true, &p, k.dark) {
                    root = root.child(outline.key(format!("{}-open-outline", self.key)));
                }
            } else if is_visible(mark.rect, self.placement) {
                let active = self.hovered_badge == Some(mark.number);
                if let Some(outline) = paint_outline(mark.rect, self.placement, active, false, &p, k.dark) {
                    root = root.child(
                        outline
                            .key(format!("{}-outline-{}", self.key, mark.number))
                            .transition(Transition::none()),
                    );
                }
            }
        }

        // Hover outline glides from part to part in FAST while marking and no field is open.
        let hover_on_kept = self.hover.is_some_and(|hover| {
            self.marks
                .iter()
                .any(|mark| !mark.is_open && rects_match(mark.rect, hover.rect))
        });
        if self.active
            && open_mark.is_none()
            && self.gone_open.is_none()
            && let Some(hover) = self.hover
            && let Some(outline) = paint_outline(hover.rect, self.placement, true, true, &p, k.dark)
        {
            root = root.child(
                outline
                    .key(format!("{}-hover", self.key))
                    .transition(Transition::opacity())
                    .transition_motion(glide(FAST), glide(FAST)),
            );
        }

        if self.active {
            root = root.child(self.capture_surface());
        }

        // Name tag: open mark (with number, widen, remove), gone open mark, or hover target (never over a kept mark).
        if let Some(mark) = open_mark {
            if let Some(tag) = paint_tag(
                self.key,
                outline_rect(mark.rect),
                self.placement,
                &mark.name,
                Some(mark.number),
                mark.can_widen,
                self.on_widen.clone(),
                self.on_remove.clone(),
                &p,
            ) {
                root = root.child(tag);
            }
        } else if let Some((number, name, [cx, cy])) = &self.gone_open {
            let anchor = [
                cx / self.placement.scale + self.placement.offset[0],
                cy / self.placement.scale + self.placement.offset[1],
                0.0,
                0.0,
            ];
            if let Some(tag) = paint_tag(
                self.key,
                anchor,
                self.placement,
                name,
                Some(*number),
                false,
                None,
                self.on_remove.clone(),
                &p,
            ) {
                root = root.child(tag);
            }
        } else if self.active
            && !hover_on_kept
            && let Some(hover) = self.hover
            && let Some(tag) = paint_tag(
                self.key,
                outline_rect(hover.rect),
                self.placement,
                &hover.name,
                None,
                false,
                None,
                None,
                &p,
            )
        {
            root = root.child(tag);
        }

        // Corner number badges (hidden while their field is open), with collision offset and hover tooltip.
        let mut occupied = Vec::new();
        let mut tip_target: Option<(&Mark, [f32; 4])> = None;
        for mark in self.marks {
            if mark.is_open {
                continue;
            }
            if let Some((badge, rect)) = paint_badge(
                mark,
                self.placement,
                &mut occupied,
                &p,
                true,
                self.key,
                self.on_press.clone(),
                self.on_badge_hover.clone(),
            ) {
                if self.hovered_badge == Some(mark.number) && !mark.text.is_empty() {
                    tip_target = Some((mark, rect));
                }
                root = root.child(badge);
            }
        }

        if let Some((mark, rect)) = tip_target {
            root = root.child(paint_badge_tip(self.key, mark, rect, [vw, vh], k, &p));
        }

        root
    }

    fn capture_surface(&self) -> El {
        let [vw, vh] = self.placement.viewport;
        let placement = self.placement;
        let on_pick = self.on_pick.clone();
        let on_escape_drag = self.on_escape.clone();

        let mut surface = el()
            .key(format!("{}-capture", self.key))
            .role("region")
            .label("Mark a part of the page")
            .focusable(true)
            .absolute(0.0, 0.0)
            .size(vw, vh)
            .occludes(false)
            .transition(Transition::none())
            .hit()
            .cursor(Cursor::Default)
            .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| {
                if drag.phase != Phase::Up {
                    return;
                }
                if drag.cancelled() {
                    if drag.escaped()
                        && let Some(cb) = &on_escape_drag
                    {
                        cb(app, tx);
                    }
                    return;
                }
                // A press that moves counts where it began.
                let start_x = (drag.x - drag.dx).clamp(0.0, vw);
                let start_y = (drag.y - drag.dy).clamp(0.0, vh);
                let page_pt = placement.view_to_page([start_x, start_y]);
                if let Some(cb) = &on_pick {
                    cb(app, page_pt, tx);
                }
            });

        surface = match self.on_wheel.clone() {
            Some(on_wheel) => surface.on_wheel(move |app: &mut App, ev: WheelEvent, tx: &mut Tx| on_wheel(app, ev, tx)),
            None => surface.wheel_passes_below(),
        };

        if let Some(on_step) = self.on_step.clone() {
            surface = surface.on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
                if event.mods != Mods::NONE {
                    return false;
                }
                let step = match event.key {
                    Key::Down | Key::Right => StepKey::Next,
                    Key::Left => StepKey::Prev,
                    Key::Up => StepKey::Up,
                    Key::Enter => StepKey::Keep,
                    _ => return false,
                };
                on_step(app, step, tx);
                true
            });
        }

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

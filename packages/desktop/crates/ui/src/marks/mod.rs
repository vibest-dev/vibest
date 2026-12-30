//! Interactive numbered point-mark overlay for surfaces that scroll and zoom (live HTML pages).
//!
//! Draws numbered point badges and optional hovered-element outlines in Rune using DESIGN.md tokens, culls marks
//! outside the visible viewport, passes clicks and scrolling through when inactive (except on the round number badges),
//! computes comment card positions beside marks, and composites a mark into a PNG snapshot.

mod png;
pub(crate) mod story;
#[cfg(test)]
mod tests;

use std::sync::Arc;

use rune::{Cursor, Drag, El, Phase, PointerEvent, Transition, Tx, WheelEvent, el, text};
use rune_kit::Kit;
use vibest_kernel::App;

use crate::look::tint;
use crate::style::{BADGE_TYPOGRAPHY, BORDER_FOCUS, BORDER_LINE, RADIUS_XS, SIZE_TILE, SPACING_2, shadow_row};
use crate::theme::Palette;

pub use self::png::{draw_into_png, draw_into_viewport_png};

/// One numbered point mark rendered on the layer, in page coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mark {
    pub number: usize,
    pub at: [f32; 2],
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

/// Returns the round number badge's bounding rectangle `[x, y, SIZE_TILE, SIZE_TILE]` in viewport coordinates.
pub fn badge_rect(mark: &Mark, placement: Placement) -> Option<[f32; 4]> {
    if !placement.is_valid() {
        return None;
    }
    let [vx, vy] = placement.page_to_view(mark.at);
    let half = SIZE_TILE / 2.0;
    let [vw, vh] = placement.viewport;
    let is_inside = (0.0..=vw).contains(&vx) && (0.0..=vh).contains(&vy);
    let inside = |at: f32, room: f32| match is_inside {
        true => (at - half).min(room - SIZE_TILE).max(0.0),
        false => at - half,
    };
    Some([inside(vx, vw), inside(vy, vh), SIZE_TILE, SIZE_TILE])
}

/// Whether `mark`'s badge lies inside `placement.viewport`. Offscreen marks are not mounted by [`Layer`].
pub fn is_visible(mark: &Mark, placement: Placement) -> bool {
    if !placement.is_valid() {
        return false;
    }
    let viewport = [0.0, 0.0, placement.viewport[0], placement.viewport[1]];
    badge_rect(mark, placement).is_some_and(|badge| rects_intersect(badge, viewport))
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

/// Computes the top-left viewport coordinate `[x, y]` where a comment card of `card_size` should stand beside `mark`.
///
/// Prefers placing the card to the right of the badge with `SPACING_2` clearance; flips to the left when the right
/// side overflows the viewport; if neither side fits, places below or above, always clamped within the viewport with
/// `SPACING_2` margin.
pub fn card_place(mark: &Mark, placement: Placement, card_size: [f32; 2]) -> Option<[f32; 2]> {
    if !placement.is_valid() {
        return None;
    }
    let [vw, vh] = placement.viewport;
    let [cw, ch] = [card_size[0].max(0.0), card_size[1].max(0.0)];
    let pad = SPACING_2;
    let [ax, ay, aw, ah] = badge_rect(mark, placement)?;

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

/// Paints the optional element outline (used both on hover and in exported mark screenshots).
pub(crate) fn paint_outline(rect: [f32; 4], placement: Placement, p: &Palette, dark: bool) -> Option<El> {
    if !placement.is_valid() {
        return None;
    }
    let [x, y, w, h] = placement.rect_to_view(normalize_rect(rect));
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    Some(
        el().absolute(x, y)
            .size(w, h)
            .radius(RADIUS_XS)
            .border(BORDER_FOCUS, p.link)
            .fill(p.link.alpha(tint(dark)))
            .occludes(false),
    )
}

/// Paints the round numbered badge for a point mark.
pub(crate) fn paint_badge(
    mark: &Mark,
    placement: Placement,
    selected: bool,
    p: &Palette,
    interactive: bool,
    key_prefix: &str,
    on_press: Option<PressFn>,
) -> Option<El> {
    let [x, y, w, h] = badge_rect(mark, placement)?;
    let s = shadow_row();
    let mut badge = el()
        .key(format!("{key_prefix}-mark-{}", mark.number))
        .absolute(x, y)
        .size(w, h)
        .radius(SIZE_TILE / 2.0)
        .fill(p.link)
        .border(BORDER_LINE, p.background)
        .shadow(s.y, s.blur, s.color)
        .transition(Transition::none())
        .center()
        .child(
            text(mark.number.to_string())
                .font(BADGE_TYPOGRAPHY)
                .color(p.link_foreground),
        );
    if selected {
        badge = badge.outline(BORDER_FOCUS, 0.0, p.ring);
    }
    if interactive {
        let label = format!("Mark {}", mark.number);
        badge = badge
            .role("button")
            .label(label.clone())
            .help(label)
            .focusable(true)
            .focus_ring(BORDER_FOCUS, 0.0, p.ring)
            .hit()
            .cursor(Cursor::Pointer);
        if let Some(cb) = on_press {
            let number = mark.number;
            badge = badge.on_press(move |app: &mut App, tx: &mut Tx| cb(app, number, tx));
        }
    }
    Some(badge)
}

type PickFn = Arc<dyn Fn(&mut App, [f32; 2], &mut Tx)>;
pub(crate) type PressFn = Arc<dyn Fn(&mut App, usize, &mut Tx)>;
type EscapeFn = Arc<dyn Fn(&mut App, &mut Tx)>;
type HoverFn = Arc<dyn Fn(&mut App, Option<[f32; 2]>, &mut Tx)>;
type WheelFn = Arc<dyn Fn(&mut App, WheelEvent, &mut Tx) -> bool>;

/// Overlay element that renders visible numbered point marks and captures clicks when pointing mode is active.
pub struct Layer<'a> {
    key: &'a str,
    marks: &'a [Mark],
    placement: Placement,
    active: bool,
    outline: Option<[f32; 4]>,
    selected: Option<usize>,
    on_pick: Option<PickFn>,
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
            active: false,
            outline: None,
            selected: None,
            on_pick: None,
            on_press: None,
            on_escape: None,
            on_hover: None,
            on_wheel: None,
        }
    }

    /// Enables pointing mode so clicks pick elements and hover highlights what is under the pointer.
    pub fn active(mut self, active: bool) -> Self {
        self.active = active;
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

    /// Called with the clicked point in page coordinates when pointing mode is active.
    pub fn on_pick(mut self, f: impl Fn(&mut App, [f32; 2], &mut Tx) + 'static) -> Self {
        self.on_pick = Some(Arc::new(f));
        self
    }

    /// Called with the pressed mark's number when its round badge is clicked.
    pub fn on_press(mut self, f: impl Fn(&mut App, usize, &mut Tx) + 'static) -> Self {
        self.on_press = Some(Arc::new(f));
        self
    }

    /// Called when Escape leaves pointing mode.
    pub fn on_escape(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_escape = Some(Arc::new(f));
        self
    }

    /// Called while pointing mode is active with the pointer position in page coordinates, or `None` on leave.
    pub fn on_hover(mut self, f: impl Fn(&mut App, Option<[f32; 2]>, &mut Tx) + 'static) -> Self {
        self.on_hover = Some(Arc::new(f));
        self
    }

    /// Called while pointing mode is active on wheel/trackpad scroll over the layer; return `true` if handled
    /// (for example forwarded to an inert hosted view) or `false` to let the scroll pass below.
    pub fn on_wheel(mut self, f: impl Fn(&mut App, WheelEvent, &mut Tx) -> bool + 'static) -> Self {
        self.on_wheel = Some(Arc::new(f));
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

        if self.active {
            root = root.child(self.capture_surface());
        }

        for mark in self.marks.iter().filter(|mark| is_visible(mark, self.placement)) {
            let is_selected = self.selected == Some(mark.number);
            if let Some(badge) = paint_badge(
                mark,
                self.placement,
                is_selected,
                &p,
                true,
                self.key,
                self.on_press.clone(),
            ) {
                root = root.child(badge);
            }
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
            .absolute(0.0, 0.0)
            .size(vw, vh)
            .occludes(false)
            .transition(Transition::none())
            .hit()
            .cursor(Cursor::Crosshair)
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
                let page_pt = placement.view_to_page([drag.x.clamp(0.0, vw), drag.y.clamp(0.0, vh)]);
                if let Some(cb) = &on_pick {
                    cb(app, page_pt, tx);
                }
            });

        surface = match self.on_wheel.clone() {
            Some(on_wheel) => surface.on_wheel(move |app: &mut App, ev: WheelEvent, tx: &mut Tx| on_wheel(app, ev, tx)),
            None => surface.wheel_passes_below(),
        };

        let on_escape = self.on_escape.clone();
        surface = surface.on_escape(move |app: &mut App, tx: &mut Tx| {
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

//! Painting mark shapes, hover outlines, and numbered state badges.
//!
//! Mark geometry and arrowhead proportions are adapted from Sheet (`apps/native/crates/sheet-render/src/annotations.rs`
//! and `apps/native/apps/sheet/src/comments.rs`, <https://github.com/DeepanshuMishraa/sheet>).
//!
//! MIT License
//!
//! Copyright (c) 2026 Deepanshu Mishra
//!
//! Permission is hereby granted, free of charge, to any person obtaining a copy
//! of this software and associated documentation files (the "Software"), to deal
//! in the Software without restriction, including without limitation the rights
//! to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//! copies of the Software, and to permit persons to whom the Software is
//! furnished to do so, subject to the following conditions:
//!
//! The above copyright notice and this permission notice shall be included in all
//! copies or substantial portions of the Software.
//!
//! THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//! IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//! FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//! AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//! LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//! OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//! SOFTWARE.

use rune::{Color, Cursor, El, LineCap, Shape, Transition, Tx, el, icon, text};
use rune_kit::{Kit, Loader};
use vibest_kernel::App;

use super::stroke::{build_outline, outline_bounds};
use super::{Mark, MarkShape, MarkState, Placement, PressFn, badge_rect, normalize_rect};
use crate::icons;
use crate::look::tint;
use crate::style::{
    BADGE_TYPOGRAPHY, BORDER_FOCUS, BORDER_LINE, RADIUS_XS, SIZE_ICON_XS, SIZE_TILE, SPACING_1, SPACING_3, shadow_row,
};
use crate::theme::Palette;

/// Base width of a freehand pen stroke in page coordinates, taken from DESIGN.md.
pub(crate) const PEN_WIDTH: f32 = SPACING_1;

/// Arrowhead wing sweep angle in radians (~30°), matching Sheet's `annotations.rs`.
pub(crate) const ARROW_WING_ANGLE: f32 = 0.52;

/// Maximum arrowhead wing length in viewport points, taken from DESIGN.md.
pub(crate) const ARROW_HEAD_LEN: f32 = SPACING_3;

/// Returns `(fill, foreground)` from DESIGN.md's palette tokens for a mark state.
pub fn state_colors(state: MarkState, p: &Palette, dark: bool) -> (Color, Color) {
    let badge_ink = if dark { p.primary_foreground } else { p.link_foreground };
    match state {
        MarkState::Written => (p.link, p.link_foreground),
        MarkState::Working => (p.working, badge_ink),
        MarkState::Answered => (p.done, badge_ink),
        MarkState::Changed => (p.blocked, badge_ink),
    }
}

/// Paints the optional hover outline for the element under the pointer.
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

/// Paints a mark's geometry (`Box`, `Arrow`, or `Pen`) in viewport coordinates.
/// `Point` renders only through its numbered badge.
pub(crate) fn paint_shape(shape: &MarkShape, placement: Placement, tone: Color, dark: bool) -> Option<El> {
    if !placement.is_valid() {
        return None;
    }
    match shape {
        MarkShape::Point { .. } => None,
        MarkShape::Box { rect } => {
            let [x, y, w, h] = placement.rect_to_view(normalize_rect(*rect));
            if w <= 0.0 && h <= 0.0 {
                return None;
            }
            Some(
                el().absolute(x, y)
                    .size(w.max(BORDER_FOCUS), h.max(BORDER_FOCUS))
                    .radius(RADIUS_XS)
                    .border(BORDER_FOCUS, tone)
                    .fill(tone.alpha(tint(dark)))
                    .occludes(false),
            )
        }
        MarkShape::Arrow { from, to } => paint_arrow(*from, *to, placement, tone),
        MarkShape::Pen { samples } => paint_pen(samples, placement, tone),
    }
}

fn paint_arrow(from: [f32; 2], to: [f32; 2], placement: Placement, tone: Color) -> Option<El> {
    let a = placement.page_to_view(from);
    let b = placement.page_to_view(to);
    let len = (b[0] - a[0]).hypot(b[1] - a[1]);
    if !len.is_finite() || len < 1e-3 {
        return None;
    }
    let theta = (b[1] - a[1]).atan2(b[0] - a[0]);
    let head = ARROW_HEAD_LEN.min(len * 0.45);
    let wing = |angle: f32| [b[0] - head * angle.cos(), b[1] - head * angle.sin()];
    let left_wing = wing(theta - ARROW_WING_ANGLE);
    let right_wing = wing(theta + ARROW_WING_ANGLE);

    let pts = [a, b, left_wing, right_wing];
    let (mut min_x, mut min_y) = (f32::INFINITY, f32::INFINITY);
    let (mut max_x, mut max_y) = (f32::NEG_INFINITY, f32::NEG_INFINITY);
    for [px, py] in pts {
        min_x = min_x.min(px);
        min_y = min_y.min(py);
        max_x = max_x.max(px);
        max_y = max_y.max(py);
    }
    let pad = BORDER_FOCUS * 1.5;
    let x = min_x - pad;
    let y = min_y - pad;
    let w = (max_x - min_x + pad * 2.0).max(BORDER_FOCUS);
    let h = (max_y - min_y + pad * 2.0).max(BORDER_FOCUS);
    let rel = |[px, py]: [f32; 2]| [px - x, py - y];
    let shape = Shape::new()
        .view_box(w, h)
        .segment(rel(a), rel(b), BORDER_FOCUS, LineCap::Round, tone)
        .stroke_with(
            vec![rel(left_wing), rel(b), rel(right_wing)],
            false,
            BORDER_FOCUS,
            LineCap::Round,
            tone,
        );
    Some(el().absolute(x, y).size(w, h).shape(shape).occludes(false))
}

fn paint_pen(samples: &[super::PenSample], placement: Placement, tone: Color) -> Option<El> {
    let page_outline = build_outline(samples, PEN_WIDTH);
    if page_outline.len() < 3 {
        return None;
    }
    let view_outline: Vec<[f32; 2]> = page_outline.into_iter().map(|pt| placement.page_to_view(pt)).collect();
    let [min_x, min_y, bw, bh] = outline_bounds(&view_outline)?;
    let pad = BORDER_LINE;
    let x = min_x - pad;
    let y = min_y - pad;
    let w = (bw + pad * 2.0).max(BORDER_FOCUS);
    let h = (bh + pad * 2.0).max(BORDER_FOCUS);
    let rel: Vec<[f32; 2]> = view_outline.into_iter().map(|[px, py]| [px - x, py - y]).collect();
    let shape = Shape::new().view_box(w, h).fill(rel, tone);
    Some(el().absolute(x, y).size(w, h).shape(shape).occludes(false))
}

pub(crate) fn badge_label(mark: &Mark) -> String {
    match mark.state {
        MarkState::Written => format!("Mark {}", mark.number),
        MarkState::Working => format!("Mark {} · Working", mark.number),
        MarkState::Answered => format!("Mark {} · Answered", mark.number),
        MarkState::Changed => format!("Mark {} · Changed", mark.number),
    }
}

/// Paints the small round coss-ui badge for a mark: its number, a spinner while working, or a check when answered.
#[expect(
    clippy::too_many_arguments,
    reason = "shared between live layer and static PNG paint"
)]
pub(crate) fn paint_badge(
    mark: &Mark,
    placement: Placement,
    selected: bool,
    k: &Kit,
    p: &Palette,
    dark: bool,
    interactive: bool,
    static_spinner: bool,
    key_prefix: &str,
    on_press: Option<PressFn>,
) -> Option<El> {
    let [x, y, w, h] = badge_rect(mark, placement)?;
    let (fill, fg) = state_colors(mark.state, p, dark);
    let face = match mark.state {
        MarkState::Written | MarkState::Changed => text(mark.number.to_string()).font(BADGE_TYPOGRAPHY).color(fg),
        MarkState::Working => Loader::new()
            .size(SIZE_ICON_XS)
            .color(fg)
            .essential(!static_spinner)
            .paused(static_spinner)
            .build(k),
        MarkState::Answered => icon(&icons::CHECK, SIZE_ICON_XS).color(fg),
    };
    let s = shadow_row();
    let mut badge = el()
        .key(format!("{key_prefix}-mark-{}", mark.number))
        .absolute(x, y)
        .size(w, h)
        .radius(SIZE_TILE / 2.0)
        .fill(fill)
        .border(BORDER_LINE, p.background)
        .shadow(s.y, s.blur, s.color)
        .transition(Transition::none())
        .center()
        .child(face);
    if selected {
        badge = badge.outline(BORDER_FOCUS, 0.0, p.ring);
    }
    if interactive {
        let label = badge_label(mark);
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

//! Painting helpers for the live-page marks overlay: marking frame, active/quiet part outlines, drawn shapes
//! (`Box`, `Arrow`, `Pen`), corner number badges with pop-in motion, element name tags (hover and open-field modes),
//! and badge hover tooltips.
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

use rune::{
    Beat, Cursor, El, LineCap, LoopSpec, Sequence, Shape, SurfaceFit, Transition, Tx, col, el, icon, row, text,
};
use rune_kit::Kit;
use vibest_kernel::App;

use super::stroke::{build_outline, outline_bounds};
use super::{
    BadgeHoverFn, BeforeOverlay, FlashOverlay, Mark, MarkShape, MarkStage, PenSample, Placement, PressFn, VoidFn,
    badge_rect_for_mark, normalize_rect, outline_rect, tag_place,
};
use crate::icons;
use crate::look::tint;
use crate::motion::{FAST, GLIDE, MEDIUM, POP, glide};
use crate::parts::{working_mark_in, written};
use crate::style::{
    BADGE_ICON, BADGE_TYPOGRAPHY, BORDER_FOCUS, BORDER_LINE, INLINE_GAP_TIGHT, OPACITY_DISABLED, PANE_ROUNDED,
    RADIUS_MD, RADIUS_SM, RADIUS_XS, SIZE_ICON_SM, SIZE_POPOVER, SIZE_TILE, SPACING_0_5, SPACING_1, SPACING_1_5,
    SPACING_2, SPACING_3, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM, shadow_float, shadow_row,
};
use crate::theme::Palette;

/// Base width of a freehand pen stroke in page coordinates, taken from DESIGN.md.
pub(crate) const PEN_WIDTH: f32 = SPACING_1;

/// Arrowhead wing sweep angle in radians (~30°), matching Sheet's `annotations.rs`.
const ARROW_WING_ANGLE: f32 = 0.52;

/// Maximum arrowhead wing length in viewport points, taken from DESIGN.md.
const ARROW_HEAD_LEN: f32 = SPACING_3;

/// Background halo alpha behind drawn arrows and pen strokes for contrast on any page surface.
const INK_HALO_ALPHA: f32 = 0.85;

const BADGE_POP: &[Beat] = &[
    Beat::new(0.0).scale(0.3).opacity(0.0),
    Beat::new(MEDIUM as f64).easing(POP),
];
const FLASH_BEATS: &[Beat] = &[
    Beat::new(0.0).opacity(0.0).scale(1.02),
    Beat::new(0.21).opacity(1.0).scale(1.0).easing(GLIDE),
    Beat::new(0.84).opacity(1.0),
    Beat::new(1.4).opacity(0.0),
];
const TAG_BTN: f32 = 18.0;
const WORKING_INK_OPACITY: f32 = 0.5;

/// Lays the saved "Before" screenshot directly over the page at its original scroll offset without stretching.
pub(crate) fn paint_before(key_prefix: &str, before: &BeforeOverlay) -> Option<El> {
    if before.size[0] <= 0.0 || before.size[1] <= 0.0 {
        return None;
    }
    Some(
        el().key(format!("{key_prefix}-before"))
            .absolute(before.at[0], before.at[1])
            .size(before.size[0], before.size[1])
            .pixels_fit(before.image.pixels(), SurfaceFit::Fill)
            .occludes(false)
            .transition(Transition::opacity())
            .transition_motion(glide(FAST), glide(FAST)),
    )
}

/// Paints a brief 1.4-second green highlight over a changed or revealed part.
pub(crate) fn paint_flash(flash: &FlashOverlay, placement: Placement, p: &Palette, dark: bool) -> Option<El> {
    if !placement.is_valid() {
        return None;
    }
    let [x, y, w, h] = placement.rect_to_view(normalize_rect(flash.rect));
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    Some(
        el().key(flash.key.clone())
            .absolute(x, y)
            .size(w, h)
            .radius(RADIUS_SM)
            .border(BORDER_FOCUS, p.done)
            .fill(p.done.alpha(tint(dark)))
            .looping(LoopSpec::sequence(Sequence::new(FLASH_BEATS)))
            .occludes(false),
    )
}

/// Full-viewport frame drawn round the visible page while marking is active.
pub(crate) fn paint_frame(key_prefix: &str, viewport: [f32; 2], round_bottom_right: bool, p: &Palette) -> El {
    let bottom_right = if round_bottom_right { PANE_ROUNDED } else { 0.0 };
    el().key(format!("{key_prefix}-frame"))
        .absolute(0.0, 0.0)
        .size(viewport[0], viewport[1])
        .corners([0.0, 0.0, bottom_right, PANE_ROUNDED])
        .border(BORDER_FOCUS, p.link)
        .occludes(false)
        .transition(Transition::opacity())
        .transition_motion(glide(FAST), glide(FAST))
}

/// Paints a part's outline (`box` expanded by `SPACING_1`, `RADIUS_SM`).
///
/// Active outlines (under the pointer, open field, or hovered badge) draw `BORDER_FOCUS` in `link` with a tinted fill
/// and glide from part to part in `FAST`. Kept outlines draw a quiet `BORDER_LINE` in `link` at `OPACITY_DISABLED`.
pub(crate) fn paint_outline(
    box_rect: [f32; 4],
    placement: Placement,
    active: bool,
    glide_motion: bool,
    p: &Palette,
    dark: bool,
) -> Option<El> {
    if !placement.is_valid() {
        return None;
    }
    let [x, y, w, h] = placement.rect_to_view(outline_rect(box_rect));
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    let mut out = el().absolute(x, y).size(w, h).radius(RADIUS_SM).occludes(false);
    out = if active {
        out.border(BORDER_FOCUS, p.link).fill(p.link.alpha(tint(dark)))
    } else {
        out.border(BORDER_LINE, p.link.alpha(OPACITY_DISABLED))
    };
    if glide_motion {
        out = out.frame_motion(glide(FAST));
    }
    Some(out)
}

/// Paints a drawn mark's geometry (`Box`, `Arrow`, or `Pen`) in viewport coordinates (`Point` uses `paint_outline`).
pub(crate) fn paint_shape(
    shape: &MarkShape,
    placement: Placement,
    active: bool,
    quiet_ink: bool,
    p: &Palette,
    dark: bool,
) -> Option<El> {
    if !placement.is_valid() {
        return None;
    }
    match shape {
        MarkShape::Point => None,
        MarkShape::Box { rect } => {
            let [x, y, w, h] = placement.rect_to_view(normalize_rect(*rect));
            if w <= 0.0 && h <= 0.0 {
                return None;
            }
            let out = el()
                .absolute(x, y)
                .size(w.max(BORDER_FOCUS), h.max(BORDER_FOCUS))
                .radius(RADIUS_XS)
                .occludes(false);
            Some(if active {
                out.border(BORDER_FOCUS, p.link).fill(p.link.alpha(tint(dark)))
            } else {
                out.border(BORDER_LINE, p.link.alpha(OPACITY_DISABLED))
            })
        }
        MarkShape::Arrow { from, to } => paint_arrow(*from, *to, placement, p).map(|el| {
            if quiet_ink && !active {
                el.opacity(WORKING_INK_OPACITY)
            } else {
                el
            }
        }),
        MarkShape::Pen { samples } => paint_pen(samples, placement, p).map(|el| {
            if quiet_ink && !active {
                el.opacity(WORKING_INK_OPACITY)
            } else {
                el
            }
        }),
    }
}

fn paint_arrow(from: [f32; 2], to: [f32; 2], placement: Placement, p: &Palette) -> Option<El> {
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
    let stroke_w = BORDER_FOCUS + 0.5;
    let halo_w = BORDER_FOCUS * 2.75;
    let pad = halo_w * 0.75;
    let x = min_x - pad;
    let y = min_y - pad;
    let w = (max_x - min_x + pad * 2.0).max(halo_w);
    let h = (max_y - min_y + pad * 2.0).max(halo_w);
    let rel = |[px, py]: [f32; 2]| [px - x, py - y];
    let head_pts = vec![rel(left_wing), rel(b), rel(right_wing)];
    let halo = p.background.alpha(INK_HALO_ALPHA);
    let shape = Shape::new()
        .view_box(w, h)
        .segment(rel(a), rel(b), halo_w, LineCap::Round, halo)
        .stroke_with(head_pts.clone(), false, halo_w, LineCap::Round, halo)
        .segment(rel(a), rel(b), stroke_w, LineCap::Round, p.link)
        .stroke_with(head_pts, false, stroke_w, LineCap::Round, p.link);
    Some(el().absolute(x, y).size(w, h).shape(shape).occludes(false))
}

fn paint_pen(samples: &[PenSample], placement: Placement, p: &Palette) -> Option<El> {
    let page_outline = build_outline(samples, PEN_WIDTH);
    if page_outline.len() < 3 {
        return None;
    }
    let halo_outline = build_outline(samples, PEN_WIDTH + BORDER_FOCUS * 1.5);
    let view_outline: Vec<[f32; 2]> = page_outline.into_iter().map(|pt| placement.page_to_view(pt)).collect();
    let view_halo: Vec<[f32; 2]> = halo_outline.into_iter().map(|pt| placement.page_to_view(pt)).collect();
    let bounds_src = if view_halo.len() >= 3 {
        &view_halo
    } else {
        &view_outline
    };
    let [min_x, min_y, bw, bh] = outline_bounds(bounds_src)?;
    let pad = BORDER_LINE;
    let x = min_x - pad;
    let y = min_y - pad;
    let w = (bw + pad * 2.0).max(BORDER_FOCUS);
    let h = (bh + pad * 2.0).max(BORDER_FOCUS);
    let mut shape = Shape::new().view_box(w, h);
    if view_halo.len() >= 3 {
        let rel_halo: Vec<[f32; 2]> = view_halo.into_iter().map(|[px, py]| [px - x, py - y]).collect();
        shape = shape.fill(rel_halo, p.background.alpha(INK_HALO_ALPHA));
    }
    let rel: Vec<[f32; 2]> = view_outline.into_iter().map(|[px, py]| [px - x, py - y]).collect();
    shape = shape.fill(rel, p.link);
    Some(el().absolute(x, y).size(w, h).shape(shape).occludes(false))
}

/// Paints the round corner badge for `mark`, centred on its outline's upper-left corner (or drawn shape anchor).
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_badge(
    mark: &Mark,
    placement: Placement,
    occupied: &mut Vec<[f32; 2]>,
    p: &Palette,
    dark: bool,
    interactive: bool,
    key_prefix: &str,
    on_press: Option<PressFn>,
    on_hover: Option<BadgeHoverFn>,
) -> Option<(El, [f32; 4])> {
    let rect = badge_rect_for_mark(mark, placement, occupied)?;
    let [x, y, w, h] = rect;
    let s = shadow_row();
    let (fill, face) = match mark.stage {
        MarkStage::Kept => (
            p.link,
            text(mark.number.to_string())
                .font(BADGE_TYPOGRAPHY)
                .color(p.link_foreground),
        ),
        MarkStage::Waiting | MarkStage::Working => (
            if dark {
                p.working.mix(p.background, 0.35)
            } else {
                p.working
            },
            working_mark_in(p.link_foreground),
        ),
        MarkStage::Answered { .. } => (
            if dark { p.done.mix(p.background, 0.40) } else { p.done },
            icon(&icons::CHECK, BADGE_ICON).color(p.link_foreground),
        ),
    };
    let mut badge = el()
        .key(format!("{key_prefix}-{}", mark.badge_key_suffix()))
        .absolute(x, y)
        .size(w, h)
        .radius(SIZE_TILE / 2.0)
        .fill(fill)
        .border(BORDER_FOCUS, p.background)
        .shadow(s.y, s.blur, s.color)
        .center()
        .child(face);
    if interactive {
        let state_note = match mark.stage {
            MarkStage::Kept => None,
            MarkStage::Waiting | MarkStage::Working => {
                (!mark.tip_detail.is_empty()).then_some(mark.tip_detail.as_str())
            }
            MarkStage::Answered { changed: true } => Some("Changed"),
            MarkStage::Answered { changed: false } => Some("Not changed"),
        };
        let label = match (state_note, mark.text.is_empty()) {
            (Some(note), true) => format!("Comment {} ({note})", mark.number),
            (Some(note), false) => format!("Comment {} ({note}): {}", mark.number, mark.text),
            (None, true) => format!("Comment {}", mark.number),
            (None, false) => format!("Comment {}: {}", mark.number, mark.text),
        };
        let target_id = mark.target_id();
        badge = badge
            .looping(LoopSpec::sequence(Sequence::new(BADGE_POP)))
            .hover_scale(1.1)
            .hover_motion(glide(FAST), glide(FAST))
            .role("button")
            .label(label)
            .focusable(true)
            .focus_ring(BORDER_FOCUS, 0.0, p.ring)
            .hit()
            .cursor(Cursor::Pointer);
        if let Some(cb) = on_press {
            badge = badge.on_press(move |app: &mut App, tx: &mut Tx| cb(app, target_id, tx));
        }
        if let Some(cb) = on_hover {
            let on_focus = cb.clone();
            badge = badge
                .on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| cb(app, target_id, inside, tx))
                .on_focus_change(move |app: &mut App, focused: bool, tx: &mut Tx| {
                    on_focus(app, target_id, focused, tx)
                });
        }
    } else {
        badge = badge.transition(Transition::none());
    }
    Some((badge, rect))
}

/// Paints the element name tag on the outline's upper-left corner (or inside when there is no room above).
///
/// When `open_number` is `Some(n)`, shows `n`, the name, optional `"The part around it"` (`↑`), and `"Remove"` (`×`).
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_tag(
    key_prefix: &str,
    anchor_outline: [f32; 4],
    placement: Placement,
    name: &str,
    open_number: Option<usize>,
    can_widen: bool,
    on_widen: Option<VoidFn>,
    on_remove: Option<VoidFn>,
    p: &Palette,
) -> Option<El> {
    if !placement.is_valid() || name.is_empty() {
        return None;
    }
    let [vw, _] = placement.viewport;
    let max_w = SIZE_POPOVER.min((vw - 2.0 * SPACING_1).max(120.0));
    let est_w = tag_width(name, open_number, can_widen).min(max_w);
    let [x, y] = tag_place(anchor_outline, placement, est_w)?;

    let mut bar = row()
        .key(format!("{key_prefix}-tag"))
        .absolute(x, y)
        .h(SIZE_TILE)
        .max_w(max_w)
        .pl(SPACING_2)
        .pr(if open_number.is_some() { SPACING_0_5 } else { SPACING_2 })
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(RADIUS_SM)
        .fill(p.link)
        .child_exit(Transition::none())
        .transition(Transition::opacity())
        .transition_motion(glide(FAST), glide(FAST));

    if let Some(number) = open_number {
        bar = bar.child(
            text(number.to_string())
                .font(TEXT_XS)
                .color(p.link_foreground.alpha(0.8))
                .key(format!("{key_prefix}-tag-number")),
        );
    }

    bar = bar.child(
        text(name)
            .font(TEXT_XS_MEDIUM)
            .color(p.link_foreground)
            .truncate()
            .shrink()
            .min_w(0.0)
            .key(format!("{key_prefix}-tag-name")),
    );

    if open_number.is_some() {
        if can_widen {
            let mut widen_btn = el()
                .key(format!("{key_prefix}-tag-widen"))
                .size(TAG_BTN, TAG_BTN)
                .radius(RADIUS_XS)
                .center()
                .role("button")
                .label("The part around it")
                .help("The part around it")
                .help_above()
                .focusable(true)
                .focus_ring(BORDER_FOCUS, 0.0, p.ring)
                .hover_fill(p.link_foreground.alpha(0.2))
                .cursor(Cursor::Pointer)
                .child(icon(&icons::ARROW_UP, SIZE_ICON_SM).color(p.link_foreground));
            if let Some(cb) = on_widen {
                widen_btn = widen_btn.on_press(move |app: &mut App, tx: &mut Tx| cb(app, tx));
            }
            bar = bar.child(widen_btn);
        }
        let mut remove_btn = el()
            .key(format!("{key_prefix}-tag-remove"))
            .size(TAG_BTN, TAG_BTN)
            .radius(RADIUS_XS)
            .center()
            .role("button")
            .label("Remove")
            .help("Remove")
            .help_above()
            .focusable(true)
            .focus_ring(BORDER_FOCUS, 0.0, p.ring)
            .hover_fill(p.link_foreground.alpha(0.2))
            .cursor(Cursor::Pointer)
            .child(icon(&icons::X, SIZE_ICON_SM).color(p.link_foreground));
        if let Some(cb) = on_remove {
            remove_btn = remove_btn.on_press(move |app: &mut App, tx: &mut Tx| cb(app, tx));
        }
        bar = bar.child(remove_btn);
    } else {
        bar = bar.occludes(false);
    }

    Some(bar)
}

/// Paints the floating hover tooltip for a badge: the comment text plus its status (`"Not sent yet"`,
/// `"Waits for …"`, `"… is working on it"`, `"Changed"`, or `"Not changed"`).
pub(crate) fn paint_badge_tip(
    tip_key: &str,
    mark: &Mark,
    badge_rect: [f32; 4],
    viewport: [f32; 2],
    bottom_clear: f32,
    tip_h: Option<f32>,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let detail = if mark.tip_detail.is_empty() {
        match mark.stage {
            MarkStage::Kept => "Not sent yet",
            MarkStage::Waiting | MarkStage::Working => "Working",
            MarkStage::Answered { changed: true } => "Changed",
            MarkStage::Answered { changed: false } => "Not changed",
        }
    } else {
        mark.tip_detail.as_str()
    };
    let [vw, vh] = viewport;
    let max_w = SIZE_POPOVER.min((vw - 2.0 * SPACING_2).max(160.0));
    let est_w = (written(&mark.text, TEXT_SM).max(written(detail, TEXT_XS)) + 2.0 * SPACING_2 + SPACING_1).min(max_w);
    let est_h = tip_h.unwrap_or(54.0);
    let x = (badge_rect[0] - SPACING_1).clamp(SPACING_2, (vw - est_w - SPACING_2).max(SPACING_2));
    let avail_bottom = (vh - bottom_clear).max(SPACING_2);
    let max_y = (avail_bottom - est_h).max(SPACING_2);
    let below_y = badge_rect[1] + badge_rect[3] + SPACING_2;
    let raw_y = if below_y + est_h > avail_bottom {
        badge_rect[1] - est_h - SPACING_2
    } else {
        below_y
    };
    let y = raw_y.clamp(SPACING_2, max_y);
    let tip = col()
        .key(tip_key)
        .absolute(x, y)
        .max_w(max_w)
        .px(SPACING_2)
        .py(SPACING_1_5)
        .radius(RADIUS_MD)
        .fill(p.popover)
        .border(BORDER_LINE, p.border)
        .occludes(false)
        .transition(Transition::opacity())
        .transition_motion(glide(FAST), glide(FAST))
        .child(
            text(mark.text.as_str())
                .font(TEXT_SM)
                .color(p.foreground)
                .wrap()
                .w_full(),
        )
        .child(text(detail).font(TEXT_XS).color(p.muted_foreground));
    k.elevate(tip, &shadow_float())
}

fn tag_width(name: &str, open_number: Option<usize>, can_widen: bool) -> f32 {
    let text_w = written(name, TEXT_XS_MEDIUM);
    let Some(number) = open_number else {
        return 2.0 * SPACING_2 + text_w;
    };
    let num_w = written(&number.to_string(), TEXT_XS);
    let buttons = TAG_BTN + if can_widen { INLINE_GAP_TIGHT + TAG_BTN } else { 0.0 };
    SPACING_2 + num_w + INLINE_GAP_TIGHT + text_w + INLINE_GAP_TIGHT + buttons + SPACING_0_5
}

//! Painting helpers for the live-page marks overlay: marking frame, active/quiet part outlines, corner number
//! badges with pop-in motion, element name tags (hover and open-field modes), and badge hover tooltips.

use rune::{Beat, Cursor, El, LoopSpec, Sequence, Transition, Tx, col, el, icon, row, text};
use rune_kit::Kit;
use vibest_kernel::App;

use super::{BadgeHoverFn, Mark, Placement, PressFn, VoidFn, badge_rect_at, outline_rect, tag_place};
use crate::icons;
use crate::look::tint;
use crate::motion::{FAST, MEDIUM, POP, glide};
use crate::parts::written;
use crate::style::{
    BADGE_TYPOGRAPHY, BORDER_FOCUS, BORDER_LINE, INLINE_GAP_TIGHT, OPACITY_DISABLED, PANE_ROUNDED, RADIUS_MD,
    RADIUS_SM, RADIUS_XS, SIZE_ICON_SM, SIZE_POPOVER, SIZE_TILE, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2,
    TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM, shadow_float, shadow_row,
};
use crate::theme::Palette;

const BADGE_POP: &[Beat] = &[
    Beat::new(0.0).scale(0.3).opacity(0.0),
    Beat::new(MEDIUM as f64).easing(POP),
];
const TAG_BTN: f32 = 18.0;
const BAR_CLEAR: f32 = 60.0;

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

/// Paints the round corner number badge for `mark`, centred on its outline's upper-left corner.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_badge(
    mark: &Mark,
    placement: Placement,
    occupied: &mut Vec<[f32; 2]>,
    p: &Palette,
    interactive: bool,
    key_prefix: &str,
    on_press: Option<PressFn>,
    on_hover: Option<BadgeHoverFn>,
) -> Option<(El, [f32; 4])> {
    let rect = badge_rect_at(outline_rect(mark.rect), placement, occupied)?;
    let [x, y, w, h] = rect;
    let s = shadow_row();
    let mut badge = el()
        .key(format!("{key_prefix}-mark-{}", mark.number))
        .absolute(x, y)
        .size(w, h)
        .radius(SIZE_TILE / 2.0)
        .fill(p.link)
        .border(BORDER_FOCUS, p.background)
        .shadow(s.y, s.blur, s.color)
        .center()
        .child(
            text(mark.number.to_string())
                .font(BADGE_TYPOGRAPHY)
                .color(p.link_foreground),
        );
    if interactive {
        let label = if mark.text.is_empty() {
            format!("Comment {}", mark.number)
        } else {
            format!("Comment {}: {}", mark.number, mark.text)
        };
        let number = mark.number;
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
            badge = badge.on_press(move |app: &mut App, tx: &mut Tx| cb(app, number, tx));
        }
        if let Some(cb) = on_hover {
            let on_focus = cb.clone();
            badge = badge
                .on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| cb(app, number, inside, tx))
                .on_focus_change(move |app: &mut App, focused: bool, tx: &mut Tx| on_focus(app, number, focused, tx));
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

/// Paints the floating hover tooltip for a kept number badge: the comment text plus `"Not sent yet"`.
pub(crate) fn paint_badge_tip(
    key_prefix: &str,
    mark: &Mark,
    badge_rect: [f32; 4],
    viewport: [f32; 2],
    k: &Kit,
    p: &Palette,
) -> El {
    let [vw, vh] = viewport;
    let max_w = SIZE_POPOVER.min((vw - 2.0 * SPACING_2).max(160.0));
    let est_w =
        (written(&mark.text, TEXT_SM).max(written("Not sent yet", TEXT_XS)) + 2.0 * SPACING_2 + SPACING_1).min(max_w);
    let est_h = 54.0;
    let x = (badge_rect[0] - SPACING_1).clamp(SPACING_2, (vw - est_w - SPACING_2).max(SPACING_2));
    let below_y = badge_rect[1] + badge_rect[3] + SPACING_2;
    let y = if below_y + est_h > vh - BAR_CLEAR {
        (badge_rect[1] - est_h - SPACING_2).max(SPACING_2)
    } else {
        below_y
    };
    let tip = col()
        .key(format!("{key_prefix}-tip"))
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
        .child(text("Not sent yet").font(TEXT_XS).color(p.muted_foreground));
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

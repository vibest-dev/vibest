//! Story for visually inspecting and scripting the marks layer in light and dark themes (`--scene marks-layer`).

use rune::{Cx, El, ScrollPos, ScrollSpec, Transition, Tx, col, el, row, text};
use rune_kit::KitCx as _;
use vibest_kernel::{App, Slot};
use vibest_state::comments::{FieldPlace, FieldSide};

use super::{HoverTarget, Layer, Mark, Placement, StepKey, field_place, is_visible, outline_rect};
use crate::parts::{card, pane, pill};
use crate::style::{
    BORDER_LINE, INLINE_GAP, PANEL_CARD_PADDING, PANEL_CARD_ROUNDED, SIZE_POPOVER, SPACING_2, SPACING_4, SPACING_6,
    TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM, shadow_float,
};
use crate::theme::Palette;

const VIEW_W: f32 = 720.0;
const VIEW_H: f32 = 520.0;
const CARD_H: f32 = 74.0;

struct SamplePart {
    rect: [f32; 4],
    name: &'static str,
    wider: Option<usize>,
}

const PARTS: &[SamplePart] = &[
    SamplePart {
        rect: [24.0, 24.0, 672.0, 74.0],
        name: "Heading “Review surface”",
        wider: None,
    },
    SamplePart {
        rect: [24.0, 122.0, 310.0, 118.0],
        name: "Card “Starter tier”",
        wider: Some(4),
    },
    SamplePart {
        rect: [350.0, 122.0, 322.0, 118.0],
        name: "Card “Team tier”",
        wider: Some(4),
    },
    SamplePart {
        rect: [24.0, 264.0, 260.0, 100.0],
        name: "Text “Hovered target”",
        wider: None,
    },
    SamplePart {
        rect: [24.0, 122.0, 648.0, 118.0],
        name: "Area “Starter tier Team tier”",
        wider: None,
    },
];

fn part_at(pt: [f32; 2]) -> Option<usize> {
    let mut best: Option<(usize, f32)> = None;
    for (i, part) in PARTS.iter().enumerate() {
        let [x, y, w, h] = part.rect;
        if pt[0] >= x && pt[0] <= x + w && pt[1] >= y && pt[1] <= y + h {
            let area = w * h;
            if best.is_none_or(|(_, best_area)| area < best_area) {
                best = Some((i, area));
            }
        }
    }
    best.map(|(i, _)| i)
}

#[derive(Default)]
pub(crate) struct Demo {
    marks: Vec<Mark>,
    active: bool,
    hover_idx: Option<usize>,
    hovered_badge: Option<usize>,
    open_number: Option<usize>,
    scroll: [f32; 2],
    page_clicks: usize,
    next_number: usize,
}

pub(crate) static DEMO: Slot<Demo> = Slot::new();

pub(crate) fn setup(app: &mut App) {
    app[&DEMO] = Demo {
        marks: vec![
            Mark {
                number: 1,
                rect: PARTS[1].rect,
                name: PARTS[1].name.into(),
                text: "Say how many seats this includes.".into(),
                is_open: false,
                can_widen: true,
            },
            Mark {
                number: 2,
                rect: PARTS[2].rect,
                name: PARTS[2].name.into(),
                text: "Clarify monthly vs annual billing.".into(),
                is_open: false,
                can_widen: true,
            },
            // Offscreen mark verifying culling when outside the visible viewport.
            Mark {
                number: 3,
                rect: [24.0, 1028.0, 672.0, 220.0],
                name: "Card “Below the fold”".into(),
                text: "Check contrast here too.".into(),
                is_open: false,
                can_widen: false,
            },
        ],
        active: false,
        hover_idx: Some(3),
        hovered_badge: None,
        open_number: None,
        scroll: [0.0, 0.0],
        page_clicks: 0,
        next_number: 4,
    };
    crate::stories::show(app, show_page);
}

pub(crate) fn show_page(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let demo = &app[&DEMO];
    let placement = Placement::new(demo.scroll, 1.0, [VIEW_W, VIEW_H]);

    let comment_toggle = pill("Comment", demo.active)
        .on_press(|app: &mut App, _: &mut Tx| {
            let demo = &mut app[&DEMO];
            demo.active = !demo.active;
            if !demo.active {
                close_open(demo);
            }
        })
        .build(&k)
        .key("marks-tool-point");
    let open_text = demo
        .open_number
        .map_or_else(|| "none".to_owned(), |number| number.to_string());
    let mode_text = if demo.active { "Marking" } else { "Off" };
    let status = text(format!(
        "Mode: {mode_text} · Marks: {} · Open: {} · Page clicks: {} · Scroll: {}",
        demo.marks.len(),
        open_text,
        demo.page_clicks,
        demo.scroll[1].round() as i32
    ))
    .font(TEXT_XS)
    .color(p.muted_foreground)
    .key("marks-status");

    let toolbar = row().gap(INLINE_GAP).center_y().child(comment_toggle).child(status);

    let mock_page = col()
        .key("marks-page-scroll")
        .size(VIEW_W, VIEW_H)
        .scroll(ScrollSpec { stick_bottom: false })
        .on_scroll_offset_state(|app: &mut App, at: ScrollPos, _| {
            app[&DEMO].scroll = at.offset;
        })
        .child(mock_surface(&k, &p));

    let hover = demo.hover_idx.and_then(|idx| PARTS.get(idx)).map(|part| HoverTarget {
        rect: part.rect,
        name: part.name.into(),
    });

    let overlay = Layer::new("marks-demo", &demo.marks, placement)
        .active(demo.active)
        .hover(hover.as_ref())
        .hovered_badge(demo.hovered_badge)
        .on_pick(|app, at, _| {
            let demo = &mut app[&DEMO];
            close_open(demo);
            let Some(idx) = part_at(at) else { return };
            let part = &PARTS[idx];
            let number = demo.next_number;
            demo.next_number += 1;
            demo.marks.push(Mark {
                number,
                rect: part.rect,
                name: part.name.into(),
                text: "Looks good here.".into(),
                is_open: true,
                can_widen: part.wider.is_some(),
            });
            demo.open_number = Some(number);
        })
        .on_press(|app, number, _| {
            let demo = &mut app[&DEMO];
            open_mark(demo, number);
        })
        .on_badge_hover(|app, number, inside, _| {
            let demo = &mut app[&DEMO];
            if inside {
                demo.hovered_badge = Some(number);
            } else if demo.hovered_badge == Some(number) {
                demo.hovered_badge = None;
            }
        })
        .on_widen(|app, _| {
            let demo = &mut app[&DEMO];
            if let Some(open) = demo.open_number
                && let Some(mark) = demo.marks.iter_mut().find(|m| m.number == open)
                && let Some(part) = PARTS.iter().find(|p| p.rect == mark.rect)
                && let Some(wider) = part.wider.and_then(|i| PARTS.get(i))
            {
                mark.rect = wider.rect;
                mark.name = wider.name.into();
                mark.can_widen = wider.wider.is_some();
            }
        })
        .on_remove(|app, _| {
            let demo = &mut app[&DEMO];
            if let Some(open) = demo.open_number.take() {
                demo.marks.retain(|m| m.number != open);
            }
        })
        .on_hover(|app, at, _| {
            app[&DEMO].hover_idx = at.and_then(part_at);
        })
        .on_step(|app, step, _| {
            let demo = &mut app[&DEMO];
            match step {
                StepKey::Next => {
                    demo.hover_idx = Some(demo.hover_idx.map_or(0, |i| (i + 1).min(3)));
                }
                StepKey::Prev => {
                    demo.hover_idx = Some(demo.hover_idx.map_or(0, |i| i.saturating_sub(1)));
                }
                StepKey::Up => {
                    if let Some(idx) = demo.hover_idx
                        && let Some(up) = PARTS.get(idx).and_then(|p| p.wider)
                    {
                        demo.hover_idx = Some(up);
                    }
                }
                StepKey::Keep => {
                    if let Some(idx) = demo.hover_idx
                        && let Some(part) = PARTS.get(idx)
                    {
                        close_open(demo);
                        let number = demo.next_number;
                        demo.next_number += 1;
                        demo.marks.push(Mark {
                            number,
                            rect: part.rect,
                            name: part.name.into(),
                            text: String::new(),
                            is_open: true,
                            can_widen: part.wider.is_some(),
                        });
                        demo.open_number = Some(number);
                    }
                }
            }
        })
        .on_escape(|app, _| {
            let demo = &mut app[&DEMO];
            if demo.open_number.is_some() {
                close_open(demo);
            } else {
                demo.active = false;
            }
        })
        .build(&k);

    let comment_card = demo.open_number.and_then(|number| {
        let mark = demo.marks.iter().find(|mark| mark.number == number)?;
        if !is_visible(mark.rect, placement) {
            return None;
        }
        let outline = outline_rect(mark.rect);
        let place = FieldPlace::new(FieldSide::Below, 0.0, outline[3] + SPACING_2);
        let [cx, cy] = field_place(Some(outline), Some(place), placement, [SIZE_POPOVER, CARD_H])?;
        let box_el = col()
            .key("marks-comment-card")
            .absolute(cx, cy)
            .size(SIZE_POPOVER, CARD_H)
            .padding(PANEL_CARD_PADDING)
            .gap(SPACING_2)
            .radius(PANEL_CARD_ROUNDED)
            .fill(p.popover)
            .border(BORDER_LINE, p.border)
            .transition(Transition::none())
            .child(
                text(format!("Comment #{}", mark.number))
                    .font(TEXT_XS_MEDIUM)
                    .color(p.foreground),
            )
            .child(
                text(mark.name.as_str())
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .truncate()
                    .w_full(),
            );
        Some(k.elevate(box_el, &shadow_float()))
    });

    let stage = el()
        .key("marks-stage")
        .size(VIEW_W, VIEW_H)
        .child(mock_page)
        .child(overlay)
        .children(comment_card);

    col()
        .w_full()
        .h_full()
        .padding(SPACING_6)
        .gap(SPACING_4)
        .items_start()
        .child(toolbar)
        .child(pane(&k, stage).size(VIEW_W, VIEW_H))
}

fn close_open(demo: &mut Demo) {
    if let Some(open) = demo.open_number.take()
        && let Some(mark) = demo.marks.iter_mut().find(|m| m.number == open)
    {
        mark.is_open = false;
    }
}

fn open_mark(demo: &mut Demo, number: usize) {
    close_open(demo);
    if let Some(mark) = demo.marks.iter_mut().find(|m| m.number == number) {
        mark.is_open = true;
        demo.open_number = Some(number);
        demo.hovered_badge = None;
        demo.active = true;
    }
}

fn mock_surface(k: &rune_kit::Kit, p: &Palette) -> El {
    let header_card = card(p).w_full().gap(SPACING_2).child(
        row()
            .w_full()
            .center_y()
            .child(
                col()
                    .grow(1.0)
                    .gap(SPACING_2)
                    .child(text("Review surface").font(TEXT_BASE_SEMIBOLD).color(p.foreground))
                    .child(
                        text("Sample page underneath the marks layer; clicks and wheel pass through when off.")
                            .font(TEXT_SM)
                            .color(p.muted_foreground),
                    ),
            )
            .child(
                pill("Click page", false)
                    .on_press(|app: &mut App, _: &mut Tx| {
                        app[&DEMO].page_clicks += 1;
                    })
                    .build(k)
                    .key("marks-page-action"),
            ),
    );

    let mid_row = row()
        .w_full()
        .gap(SPACING_4)
        .child(
            card(p)
                .size(310.0, 118.0)
                .gap(SPACING_2)
                .child(text("Starter tier").font(TEXT_SM_MEDIUM).color(p.foreground))
                .child(
                    text("Single seat with local preview and unlimited notes.")
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
        )
        .child(
            card(p)
                .size(322.0, 118.0)
                .gap(SPACING_2)
                .child(text("Team tier").font(TEXT_SM_MEDIUM).color(p.foreground))
                .child(
                    text("Shared workspace with live review and agent handoff.")
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
        );

    let lower_row = card(p)
        .size(260.0, 100.0)
        .gap(SPACING_2)
        .child(text("Hovered target").font(TEXT_SM_MEDIUM).color(p.foreground))
        .child(
            text("Shows the active gliding outline and name tag.")
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .wrap()
                .w_full(),
        );

    let below_fold = card(p)
        .w_full()
        .h(220.0)
        .gap(SPACING_2)
        .child(text("Below the fold").font(TEXT_SM_MEDIUM).color(p.foreground))
        .child(
            text("Scroll down to move marks with the page and reveal offscreen marks.")
                .font(TEXT_XS)
                .color(p.muted_foreground),
        );

    col()
        .w(VIEW_W)
        .h(1600.0)
        .padding(SPACING_6)
        .gap(SPACING_6)
        .child(header_card)
        .child(mid_row)
        .child(lower_row)
        .child(el().h(640.0))
        .child(below_fold)
}

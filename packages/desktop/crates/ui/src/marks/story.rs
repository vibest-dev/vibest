//! Story for visually inspecting and scripting the marks layer in light and dark themes (`--scene marks-layer`):
//! colliding badges, badge hover tooltip, hover outline and tag, click-through when marking is off, and scrolling.

use rune::{Cx, El, Key, KeyEvent, Mods, ScrollPos, ScrollSpec, Tx, col, el, row, text};
use rune_kit::KitCx as _;
use vibest_kernel::{App, Slot};

use super::{HoverTarget, Layer, Mark, MarkShape, PenSample, Placement, Tool, active_preview, comment_button};
use crate::parts::{card, pane, pill};
use crate::style::{INLINE_GAP, SPACING_2, SPACING_4, SPACING_6, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS};
use crate::theme::Palette;

const VIEW_W: f32 = 720.0;
const VIEW_H: f32 = 520.0;

struct SamplePart {
    rect: [f32; 4],
    name: &'static str,
}

const PARTS: &[SamplePart] = &[
    SamplePart {
        rect: [24.0, 122.0, 310.0, 118.0],
        name: "Card “Starter tier”",
    },
    SamplePart {
        rect: [350.0, 122.0, 322.0, 118.0],
        name: "Card “Team tier”",
    },
    SamplePart {
        rect: [24.0, 264.0, 260.0, 100.0],
        name: "Text “Hovered target”",
    },
];

fn part_at(pt: [f32; 2]) -> Option<usize> {
    PARTS.iter().position(|part| {
        let [x, y, w, h] = part.rect;
        pt[0] >= x && pt[0] <= x + w && pt[1] >= y && pt[1] <= y + h
    })
}

#[derive(Default)]
pub(crate) struct Demo {
    marks: Vec<Mark>,
    active: bool,
    tool: Tool,
    hover_idx: Option<usize>,
    hovered_badge: Option<usize>,
    scroll: [f32; 2],
    page_clicks: usize,
}

pub(crate) static DEMO: Slot<Demo> = Slot::new();

pub(crate) fn setup(app: &mut App) {
    app[&DEMO] = Demo {
        marks: vec![
            Mark {
                number: 1,
                rect: PARTS[0].rect,
                shape: MarkShape::Point,
                name: PARTS[0].name.into(),
                text: "Say how many seats this includes.".into(),
                is_open: false,
                can_widen: false,
            },
            Mark {
                number: 2,
                rect: PARTS[1].rect,
                shape: MarkShape::Box {
                    rect: [358.0, 130.0, 180.0, 74.0],
                },
                name: "Box around card".into(),
                text: "Clarify monthly vs annual billing.".into(),
                is_open: false,
                can_widen: false,
            },
            // Second badge on the same corner as #1 to verify side-by-side collision offset.
            Mark {
                number: 3,
                rect: PARTS[0].rect,
                shape: MarkShape::Point,
                name: PARTS[0].name.into(),
                text: "Match the icon weight with Team tier.".into(),
                is_open: false,
                can_widen: false,
            },
            // Offscreen mark verifying culling when outside the visible viewport.
            Mark {
                number: 4,
                rect: [24.0, 1028.0, 672.0, 220.0],
                shape: MarkShape::Arrow {
                    from: [48.0, 1054.0],
                    to: [240.0, 1110.0],
                },
                name: "Arrow to card".into(),
                text: "Check contrast here too.".into(),
                is_open: false,
                can_widen: false,
            },
            Mark {
                number: 5,
                rect: PARTS[1].rect,
                shape: MarkShape::Pen {
                    samples: vec![
                        PenSample {
                            at: [554.0, 146.0],
                            time: 0.0,
                        },
                        PenSample {
                            at: [592.0, 138.0],
                            time: 0.02,
                        },
                        PenSample {
                            at: [634.0, 168.0],
                            time: 0.04,
                        },
                        PenSample {
                            at: [604.0, 202.0],
                            time: 0.06,
                        },
                    ],
                },
                name: "Line at card".into(),
                text: "Tighten this area.".into(),
                is_open: false,
                can_widen: false,
            },
        ],
        active: false,
        tool: Tool::Point,
        hover_idx: Some(2),
        hovered_badge: None,
        scroll: [0.0, 0.0],
        page_clicks: 0,
    };
    crate::stories::show(app, show_page);
}

pub(crate) fn show_page(app: &App, cx: &mut Cx<App>, _over: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let demo = &app[&DEMO];
    let placement = Placement::new(demo.scroll, 1.0, [VIEW_W, VIEW_H]);

    let comment_toggle = comment_button("marks-tool-point", demo.active, toggle_marking, &k);
    let mode_text = if demo.active { "Marking" } else { "Off" };
    let status = text(format!(
        "Mode: {mode_text} · Marks: {} · Page clicks: {} · Scroll: {}",
        demo.marks.len(),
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
        .tool(demo.tool)
        .preview(active_preview(app, "marks-demo"))
        .hover(hover.as_ref())
        .hovered_badge(demo.hovered_badge)
        .on_draw(|app, shape, _| {
            let demo = &mut app[&DEMO];
            let number = demo.marks.len() + 1;
            let rect = shape.bounds().unwrap_or([24.0, 122.0, 120.0, 60.0]);
            let name = match &shape {
                MarkShape::Box { .. } => "Box around area",
                MarkShape::Arrow { .. } => "Arrow to area",
                MarkShape::Pen { .. } => "Line at area",
                MarkShape::Point => "Area",
            };
            demo.marks.push(Mark {
                number,
                rect,
                shape,
                name: name.into(),
                text: format!("Drawn note {number}"),
                is_open: false,
                can_widen: false,
            });
        })
        .on_badge_hover(|app, number, inside, _| {
            let demo = &mut app[&DEMO];
            if inside {
                demo.hovered_badge = Some(number);
            } else if demo.hovered_badge == Some(number) {
                demo.hovered_badge = None;
            }
        })
        .on_hover(|app, at, _| {
            app[&DEMO].hover_idx = at.and_then(part_at);
        })
        .on_escape(stop_marking)
        .build(&k);

    let stage = el()
        .key("marks-stage")
        .size(VIEW_W, VIEW_H)
        .on_escape(stop_marking)
        .child(mock_page)
        .child(overlay);

    col()
        .w_full()
        .h_full()
        .padding(SPACING_6)
        .gap(SPACING_4)
        .items_start()
        .on_key(|app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            if event.mods == Mods::NONE
                && let Key::Text(ch) = &event.key
                && ch.eq_ignore_ascii_case("c")
            {
                toggle_marking(app, tx);
                return true;
            }
            false
        })
        .child(toolbar)
        .child(pane(&k, stage).size(VIEW_W, VIEW_H))
}

fn toggle_marking(app: &mut App, tx: &mut Tx) {
    let next = !app[&DEMO].active;
    app[&DEMO].active = next;
    let target = if next { "marks-demo-capture" } else { "marks-demo-rest" };
    tx.focus_when_shown(target, false);
}

fn stop_marking(app: &mut App, tx: &mut Tx) {
    if app[&DEMO].active {
        app[&DEMO].active = false;
        tx.focus_when_shown("marks-demo-rest", false);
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

//! Story for visually inspecting and scripting the marks layer in light and dark themes (`--scene marks-layer`).

use rune::{Cx, El, ScrollPos, ScrollSpec, Transition, Tx, col, el, row, text};
use rune_kit::KitCx as _;
use vibest_kernel::{App, Slot};

use super::{Layer, Mark, MarkShape, MarkState, PenSample, Placement, Tool, card_place, is_visible};
use crate::parts::{card, pane, pill};
use crate::style::{
    BORDER_LINE, INLINE_GAP, PANEL_CARD_PADDING, PANEL_CARD_ROUNDED, SPACING_2, SPACING_4, SPACING_6,
    TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM, shadow_float,
};
use crate::theme::Palette;

const VIEW_W: f32 = 720.0;
const VIEW_H: f32 = 520.0;
const CARD_W: f32 = 220.0;
const CARD_H: f32 = 76.0;

#[derive(Default)]
pub(crate) struct Demo {
    marks: Vec<Mark>,
    tool: Option<Tool>,
    outline: Option<[f32; 4]>,
    selected: Option<usize>,
    scroll: [f32; 2],
    page_clicks: usize,
    next_number: usize,
}

pub(crate) static DEMO: Slot<Demo> = Slot::new();

pub(crate) fn setup(app: &mut App) {
    app[&DEMO] = Demo {
        marks: initial_marks(),
        tool: None,
        outline: Some([36.0, 286.0, 240.0, 84.0]),
        selected: Some(1),
        scroll: [0.0, 0.0],
        page_clicks: 0,
        next_number: 6,
    };
    crate::stories::show(app, show_page);
}

fn initial_marks() -> Vec<Mark> {
    vec![
        Mark {
            number: 1,
            shape: MarkShape::Point { at: [92.0, 176.0] },
            state: MarkState::Written,
        },
        Mark {
            number: 2,
            shape: MarkShape::Box {
                rect: [370.0, 148.0, 290.0, 110.0],
            },
            state: MarkState::Working,
        },
        Mark {
            number: 3,
            shape: MarkShape::Arrow {
                from: [310.0, 390.0],
                to: [430.0, 320.0],
            },
            state: MarkState::Answered,
        },
        Mark {
            number: 4,
            shape: MarkShape::Pen {
                samples: vec![
                    PenSample {
                        at: [472.0, 354.0],
                        time: 0.00,
                    },
                    PenSample {
                        at: [506.0, 336.0],
                        time: 0.02,
                    },
                    PenSample {
                        at: [548.0, 344.0],
                        time: 0.04,
                    },
                    PenSample {
                        at: [586.0, 378.0],
                        time: 0.06,
                    },
                    PenSample {
                        at: [622.0, 412.0],
                        time: 0.08,
                    },
                    PenSample {
                        at: [656.0, 404.0],
                        time: 0.10,
                    },
                ],
            },
            state: MarkState::Changed,
        },
        // Offscreen mark verifying culling when outside the visible viewport.
        Mark {
            number: 5,
            shape: MarkShape::Box {
                rect: [60.0, 1280.0, 220.0, 90.0],
            },
            state: MarkState::Written,
        },
    ]
}

fn tool_label(tool: Option<Tool>) -> &'static str {
    match tool {
        None => "None",
        Some(Tool::Point) => "Point",
        Some(Tool::Box) => "Box",
        Some(Tool::Arrow) => "Arrow",
        Some(Tool::Pen) => "Pen",
    }
}

fn state_word(state: MarkState) -> &'static str {
    match state {
        MarkState::Written => "Written",
        MarkState::Working => "Working",
        MarkState::Answered => "Answered",
        MarkState::Changed => "Changed",
    }
}

pub(crate) fn show_page(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let demo = &app[&DEMO];
    let placement = Placement::new(demo.scroll, 1.0, [VIEW_W, VIEW_H]);

    let tools = [
        ("marks-tool-none", "Off", None),
        ("marks-tool-point", "Point", Some(Tool::Point)),
        ("marks-tool-box", "Box", Some(Tool::Box)),
        ("marks-tool-arrow", "Arrow", Some(Tool::Arrow)),
        ("marks-tool-pen", "Pen", Some(Tool::Pen)),
    ];
    let toolbar_buttons = tools.into_iter().map(|(key, label, tool)| {
        pill(label, demo.tool == tool)
            .on_press(move |app: &mut App, _: &mut Tx| {
                super::clear_draft(app, "marks-demo");
                app[&DEMO].tool = tool;
            })
            .build(&k)
            .key(key)
    });
    let selected_text = demo
        .selected
        .map_or_else(|| "none".to_owned(), |number| number.to_string());
    let status = text(format!(
        "Tool: {} · Marks: {} · Selected: {} · Page clicks: {} · Scroll: {}",
        tool_label(demo.tool),
        demo.marks.len(),
        selected_text,
        demo.page_clicks,
        demo.scroll[1].round() as i32
    ))
    .font(TEXT_XS)
    .color(p.muted_foreground)
    .key("marks-status");

    let toolbar = row().gap(INLINE_GAP).center_y().children(toolbar_buttons).child(status);

    let mock_page = col()
        .key("marks-page-scroll")
        .size(VIEW_W, VIEW_H)
        .scroll(ScrollSpec { stick_bottom: false })
        .on_scroll_offset_state(|app: &mut App, at: ScrollPos, _| {
            app[&DEMO].scroll = at.offset;
        })
        .child(mock_surface(&k, &p));

    let overlay = Layer::new("marks-demo", &demo.marks, placement)
        .tool(demo.tool)
        .outline(demo.outline)
        .selected(demo.selected)
        .on_finish(|app, shape, _| {
            let demo = &mut app[&DEMO];
            let number = demo.next_number;
            demo.next_number += 1;
            demo.marks.push(Mark {
                number,
                shape,
                state: MarkState::Written,
            });
            demo.selected = Some(number);
        })
        .on_press(|app, number, _| {
            app[&DEMO].selected = Some(number);
        })
        .on_escape(|app, _| {
            app[&DEMO].tool = None;
        })
        .build(app, &k);

    let comment_card = demo.selected.and_then(|number| {
        let mark = demo.marks.iter().find(|mark| mark.number == number)?;
        if !is_visible(mark, placement) {
            return None;
        }
        let [cx, cy] = card_place(mark, placement, [CARD_W, CARD_H])?;
        let shadows = shadow_float();
        Some(
            col()
                .key("marks-comment-card")
                .absolute(cx, cy)
                .size(CARD_W, CARD_H)
                .padding(PANEL_CARD_PADDING)
                .gap(SPACING_2)
                .radius(PANEL_CARD_ROUNDED)
                .fill(p.popover)
                .border(BORDER_LINE, p.border)
                .shadow(shadows[0].y, shadows[0].blur, shadows[0].color)
                .transition(Transition::none())
                .child(
                    text(format!("Comment #{} · {}", mark.number, state_word(mark.state)))
                        .font(TEXT_XS_MEDIUM)
                        .color(p.foreground),
                )
                .child(
                    text("Positioned beside the mark by card_place.")
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
        )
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

    let lower_row = row()
        .w_full()
        .gap(SPACING_4)
        .child(
            card(p)
                .size(260.0, 100.0)
                .gap(SPACING_2)
                .child(text("Hovered target").font(TEXT_SM_MEDIUM).color(p.foreground))
                .child(
                    text("Shows the optional element outline.")
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
        )
        .child(
            card(p)
                .size(372.0, 100.0)
                .gap(SPACING_2)
                .child(text("Annotations").font(TEXT_SM_MEDIUM).color(p.foreground))
                .child(
                    text("Arrow and freehand stroke with state badges.")
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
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

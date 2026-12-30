//! Story for visually inspecting and scripting the marks layer and floating comment field in light and dark themes
//! (`--scene marks-layer`).

use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, Mods, ScrollPos, ScrollSpec, TextEdit, Tx, col, el, row, text};
use rune_kit::{KitCx as _, MenuState};
use vibest_kernel::{App, Slot};
use vibest_state::comments::{FieldPlace, FieldSide};
use vibest_state::identity::RowId;

use super::{
    BarActions, BarState, BarView, FIELD_MIN_HEIGHT, FIELD_OPEN_HEIGHT, FieldActions, FieldAgent, FieldView,
    HoverTarget, Layer, ListItem, Mark, Placement, StepKey, comment_button, field, field_host, field_place,
    field_width, floating_bar, is_visible, outline_rect,
};
use crate::comments::{AgentOption, WORDS, agents_menu};
use crate::parts::{card, pane, pill};
use crate::style::{INLINE_GAP, SPACING_2, SPACING_4, SPACING_6, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS};
use crate::theme::Palette;

const VIEW_W: f32 = 720.0;
const VIEW_H: f32 = 520.0;
const AGENTS_MENU: &str = "marks-story-agents";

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
    list_open: bool,
    narrow_stack: Vec<([f32; 4], String, bool)>,
    words: TextEdit,
    agents: MenuState,
    chosen_agent: usize,
    exit_sent: bool,
    sent_count: usize,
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
            // Second badge on the same corner as #1 to verify side-by-side collision offset.
            Mark {
                number: 3,
                rect: PARTS[1].rect,
                name: PARTS[1].name.into(),
                text: "Match the icon weight with Team tier.".into(),
                is_open: false,
                can_widen: true,
            },
            // Offscreen mark verifying culling when outside the visible viewport.
            Mark {
                number: 4,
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
        list_open: false,
        narrow_stack: vec![],
        words: TextEdit::default(),
        agents: MenuState::default(),
        chosen_agent: 0,
        exit_sent: false,
        sent_count: 0,
        scroll: [0.0, 0.0],
        page_clicks: 0,
        next_number: 5,
    };
    crate::stories::show(app, show_page);
}

fn demo_agents(chosen: usize) -> Vec<AgentOption> {
    vec![
        AgentOption {
            key: RowId::session("here", "ses_landing"),
            widget: "landing".into(),
            name: "Landing page".into(),
            harness: "claude".into(),
            hint: None,
            is_chosen: chosen == 0,
        },
        AgentOption {
            key: RowId::session("here", "ses_retry"),
            widget: "retry".into(),
            name: "Fix the retry test".into(),
            harness: "pi".into(),
            hint: None,
            is_chosen: chosen == 1,
        },
    ]
}

pub(crate) fn show_page(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let demo = &app[&DEMO];
    let placement = Placement::new(demo.scroll, 1.0, [VIEW_W, VIEW_H]);

    let comment_toggle = comment_button("marks-tool-point", demo.active, toggle_marking, &k);
    let open_text = demo
        .open_number
        .map_or_else(|| "none".to_owned(), |number| number.to_string());
    let mode_text = if demo.active { "Marking" } else { "Off" };
    let status = text(format!(
        "Mode: {mode_text} · Marks: {} · Open: {} · Sent: {} · Page clicks: {} · Scroll: {}",
        demo.marks.len(),
        open_text,
        demo.sent_count,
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
        .on_pick(|app, at, tx| {
            app[&DEMO].list_open = false;
            settle_open(app, false);
            let Some(idx) = part_at(at) else { return };
            open_new_part(app, idx, tx);
        })
        .on_press(open_mark)
        .on_badge_hover(|app, number, inside, _| {
            let demo = &mut app[&DEMO];
            if inside {
                demo.hovered_badge = Some(number);
            } else if demo.hovered_badge == Some(number) {
                demo.hovered_badge = None;
            }
        })
        .on_widen(widen_open)
        .on_remove(remove_open)
        .on_hover(|app, at, _| {
            app[&DEMO].hover_idx = at.and_then(part_at);
        })
        .on_step(|app, step, tx| match step {
            StepKey::Next => {
                let demo = &mut app[&DEMO];
                demo.hover_idx = Some(demo.hover_idx.map_or(0, |i| (i + 1).min(3)));
            }
            StepKey::Prev => {
                let demo = &mut app[&DEMO];
                demo.hover_idx = Some(demo.hover_idx.map_or(0, |i| i.saturating_sub(1)));
            }
            StepKey::Up => {
                let demo = &mut app[&DEMO];
                if let Some(idx) = demo.hover_idx
                    && let Some(up) = PARTS.get(idx).and_then(|p| p.wider)
                {
                    demo.hover_idx = Some(up);
                }
            }
            StepKey::Keep => {
                if let Some(idx) = app[&DEMO].hover_idx {
                    settle_open(app, false);
                    open_new_part(app, idx, tx);
                }
            }
        })
        .on_escape(escape_layer)
        .build(&k);

    let field_el = demo.open_number.and_then(|number| {
        let mark = demo.marks.iter().find(|mark| mark.number == number)?;
        if !is_visible(mark.rect, placement) {
            return None;
        }
        let outline = outline_rect(mark.rect);
        let fw = field_width([VIEW_W, VIEW_H]);
        let field_key = format!("marks-demo-field-{number}");
        let has_words = !demo.words.text_with_preedit().trim().is_empty();
        let est_h = cx
            .layout_size(&field_key)
            .map_or(if has_words { FIELD_OPEN_HEIGHT } else { FIELD_MIN_HEIGHT }, |s| s[1]);
        let side = if outline[0] + outline[2] + SPACING_2 + fw <= VIEW_W - SPACING_2 {
            FieldPlace::new(FieldSide::Right, outline[2] + SPACING_2, 0.0)
        } else {
            FieldPlace::new(FieldSide::Below, 0.0, outline[3] + SPACING_2)
        };
        let at = field_place(Some(outline), Some(side), placement, [fw, est_h])?;
        let kept_other = demo
            .marks
            .iter()
            .filter(|m| m.number != number && !m.text.trim().is_empty())
            .count();
        let send_count = kept_other + usize::from(has_words);
        let options = demo_agents(demo.chosen_agent);
        let chosen = &options[demo.chosen_agent];
        let agent = FieldAgent::Chosen {
            harness: chosen.harness.clone(),
            name: chosen.name.clone(),
            machine: None,
        };
        let actions = FieldActions {
            edit_words: Rc::new(|app: &mut App| &mut app[&DEMO].words),
            on_add: Rc::new(|app: &mut App, tx: &mut Tx| {
                settle_open(app, false);
                tx.focus_when_shown("marks-demo-capture", false);
            }),
            on_send: Rc::new(|app: &mut App, tx: &mut Tx| {
                settle_open(app, true);
                let demo = &mut app[&DEMO];
                demo.sent_count += demo.marks.len();
                demo.marks.clear();
                demo.active = false;
                tx.focus_when_shown("marks-demo-rest", false);
            }),
            on_escape: Rc::new(escape_layer),
            on_widen: Rc::new(widen_open),
            on_narrow: Rc::new(narrow_open),
            on_toggle_agents: Rc::new(|app: &mut App| {
                let open = !app[&DEMO].agents.is_open();
                app[&DEMO].agents = MenuState::with_open(open);
            }),
        };
        Some(field(
            &FieldView {
                key: &field_key,
                words_key: WORDS,
                menu_key: AGENTS_MENU,
                part_name: &mark.name,
                words: &demo.words,
                agent,
                agents_open: demo.agents.is_open(),
                is_sending: false,
                send_count,
                at,
                width: fw,
                side: side.side,
            },
            &actions,
            &k,
        ))
    });

    if demo.agents.is_open() {
        agents_menu(
            AGENTS_MENU,
            &demo.agents,
            |app: &mut App| &mut app[&DEMO].agents,
            demo_agents(demo.chosen_agent),
            |app: &mut App, key| {
                app[&DEMO].chosen_agent = usize::from(key.session_ids() == Some(("here", "ses_retry")));
            },
            cx,
            over,
        );
    }

    let kept_items: Vec<ListItem> = demo
        .marks
        .iter()
        .filter(|m| !m.text.trim().is_empty())
        .enumerate()
        .map(|(i, m)| ListItem {
            id: m.number as u64,
            number: i + 1,
            text: m.text.clone(),
            part_name: m.name.clone(),
        })
        .collect();
    let bar_state = if demo.active {
        if kept_items.is_empty() {
            BarState::MarkingEmpty
        } else {
            BarState::MarkingWithKept {
                count: kept_items.len(),
                list_open: demo.list_open,
                can_send: true,
                agents_open: false,
            }
        }
    } else if !kept_items.is_empty() {
        BarState::Kept {
            count: kept_items.len(),
            list_open: demo.list_open,
            can_send: true,
            agents_open: false,
        }
    } else if demo.sent_count > 0 {
        BarState::Sent {
            agent_name: "Landing page",
        }
    } else {
        BarState::Hidden
    };
    let bar_el = floating_bar(
        &BarView {
            key: "marks-demo-bar",
            viewport: [VIEW_W, VIEW_H],
            state: bar_state,
            menu_key: None,
            items: &kept_items,
        },
        &BarActions {
            on_toggle_list: Rc::new(|app, _| {
                settle_open(app, false);
                app[&DEMO].list_open = !app[&DEMO].list_open;
            }),
            on_send: Rc::new(|app, tx| {
                settle_open(app, true);
                let demo = &mut app[&DEMO];
                demo.list_open = false;
                demo.sent_count += demo.marks.len();
                demo.marks.clear();
                demo.active = false;
                tx.focus_when_shown("marks-demo-rest", false);
            }),
            on_toggle_agents: Rc::new(|_| {}),
            on_stop_marking: Rc::new(|app, tx| {
                settle_open(app, false);
                app[&DEMO].list_open = false;
                app[&DEMO].active = false;
                tx.focus_when_shown("marks-demo-rest", false);
            }),
            on_open_item: Rc::new(|app, id, tx| {
                app[&DEMO].list_open = false;
                open_mark(app, id as usize, tx);
            }),
            on_remove_item: Rc::new(|app, id, _| {
                app[&DEMO].marks.retain(|m| m.number as u64 != id);
                if app[&DEMO].marks.iter().all(|m| m.text.trim().is_empty()) {
                    app[&DEMO].list_open = false;
                }
            }),
        },
        &k,
    );

    let stage = el()
        .key("marks-stage")
        .size(VIEW_W, VIEW_H)
        .on_escape(escape_layer)
        .child(mock_page)
        .child(overlay)
        .child(bar_el)
        .child(field_host(
            "marks-demo-field-host",
            [VIEW_W, VIEW_H],
            demo.exit_sent,
            field_el,
        ));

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
    app[&DEMO].list_open = false;
    let next = !app[&DEMO].active;
    if !next {
        settle_open(app, false);
        app[&DEMO].active = false;
        tx.focus_when_shown("marks-demo-rest", false);
    } else {
        app[&DEMO].active = true;
        tx.focus_when_shown("marks-demo-capture", false);
    }
}

fn settle_open(app: &mut App, sent: bool) {
    let demo = &mut app[&DEMO];
    demo.exit_sent = sent;
    demo.agents = MenuState::default();
    demo.narrow_stack.clear();
    let Some(open) = demo.open_number.take() else {
        return;
    };
    let trimmed = demo.words.text.trim().to_owned();
    demo.words.replace_text("");
    if trimmed.is_empty() {
        demo.marks.retain(|m| m.number != open);
    } else if let Some(mark) = demo.marks.iter_mut().find(|m| m.number == open) {
        mark.text = trimmed;
        mark.is_open = false;
    }
}

fn open_new_part(app: &mut App, idx: usize, tx: &mut Tx) {
    let part = &PARTS[idx];
    let demo = &mut app[&DEMO];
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
    demo.narrow_stack.clear();
    demo.words.replace_text("");
    demo.hovered_badge = None;
    tx.focus_when_shown(WORDS, false);
}

fn open_mark(app: &mut App, number: usize, tx: &mut Tx) {
    settle_open(app, false);
    let demo = &mut app[&DEMO];
    if let Some(mark) = demo.marks.iter_mut().find(|m| m.number == number) {
        mark.is_open = true;
        demo.open_number = Some(number);
        demo.narrow_stack.clear();
        demo.words.replace_text(&mark.text);
        demo.hovered_badge = None;
        demo.active = true;
        tx.focus_when_shown(WORDS, false);
    }
}

fn widen_open(app: &mut App, tx: &mut Tx) {
    let demo = &mut app[&DEMO];
    if let Some(open) = demo.open_number
        && let Some(mark) = demo.marks.iter_mut().find(|m| m.number == open)
        && let Some(part) = PARTS.iter().find(|p| p.rect == mark.rect)
        && let Some(wider) = part.wider.and_then(|i| PARTS.get(i))
    {
        demo.narrow_stack.push((mark.rect, mark.name.clone(), mark.can_widen));
        mark.rect = wider.rect;
        mark.name = wider.name.into();
        mark.can_widen = wider.wider.is_some();
        tx.focus_when_shown(WORDS, false);
    }
}

fn narrow_open(app: &mut App, tx: &mut Tx) {
    let demo = &mut app[&DEMO];
    if let Some(open) = demo.open_number
        && let Some((rect, name, can_widen)) = demo.narrow_stack.pop()
        && let Some(mark) = demo.marks.iter_mut().find(|m| m.number == open)
    {
        mark.rect = rect;
        mark.name = name;
        mark.can_widen = can_widen;
        tx.focus_when_shown(WORDS, false);
    }
}

fn remove_open(app: &mut App, tx: &mut Tx) {
    let demo = &mut app[&DEMO];
    demo.exit_sent = false;
    demo.agents = MenuState::default();
    demo.narrow_stack.clear();
    demo.words.replace_text("");
    if let Some(open) = demo.open_number.take() {
        demo.marks.retain(|m| m.number != open);
    }
    tx.focus_when_shown("marks-demo-capture", false);
}

fn escape_layer(app: &mut App, tx: &mut Tx) {
    if app[&DEMO].agents.is_open() {
        app[&DEMO].agents = MenuState::default();
        tx.focus_when_shown(WORDS, false);
        return;
    }
    if app[&DEMO].list_open {
        app[&DEMO].list_open = false;
        tx.focus_when_shown(
            if app[&DEMO].active {
                "marks-demo-capture"
            } else {
                "marks-demo-rest"
            },
            false,
        );
        return;
    }
    if app[&DEMO].open_number.is_some() {
        settle_open(app, false);
        tx.focus_when_shown("marks-demo-capture", false);
        return;
    }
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

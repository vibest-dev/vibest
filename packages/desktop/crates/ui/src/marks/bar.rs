//! Floating bottom bar, comment list popover, and live-page header buttons (Comment / Preview) for HTML pages.

use std::rc::Rc;

use rune::{Cursor, El, ScrollSpec, Transition, Tx, col, el, icon, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, Menu};
use vibest_kernel::App;

use super::{Tool, bottom_clearance};
use crate::icons;
use crate::motion::{BASE, FAST, MEDIUM, glide};
use crate::parts::{faded, icon_button, inline_icon_button, solid, working_mark};
use crate::style::{
    BADGE_TYPOGRAPHY, BORDER_FOCUS, BORDER_LINE, RADIUS_LG, RADIUS_MD, RADIUS_XL, SIZE_BAR, SIZE_ICON, SIZE_ICON_SM,
    SIZE_POPOVER, SIZE_TILE_SM, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, SPACING_3, SPACING_4, TEXT_SM,
    TEXT_SM_MEDIUM, TEXT_XS, shadow_float,
};
use crate::theme::Palette;

const MIN_BAR_WIDTH: f32 = 120.0;
const SHORT_HINT_VIEWPORT: f32 = 312.0;
const BARE_COUNT_VIEWPORT: f32 = 348.0;
const COMPACT_BAR_VIEWPORT: f32 = 380.0;
const MIN_LIST_WIDTH: f32 = 160.0;
const MIN_LIST_HEIGHT: f32 = 60.0;
const DRAWING_BAR_OPACITY: f32 = 0.2;

type Action = Rc<dyn Fn(&mut App)>;
type ActionTx = Rc<dyn Fn(&mut App, &mut Tx)>;
type BoolActionTx = Rc<dyn Fn(&mut App, bool, &mut Tx)>;
type ToolActionTx = Rc<dyn Fn(&mut App, Tool, &mut Tx)>;
type ItemActionTx = Rc<dyn Fn(&mut App, u64, &mut Tx)>;

/// Visual state of the floating bar over a live HTML page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BarState<'a> {
    /// No bar shown (not marking, nothing kept, not sending, no recent sent notice).
    Hidden,
    /// Marking is active and no unsent comments are kept yet.
    MarkingEmpty { tool: Tool },
    /// Marking is active and at least one unsent comment is kept.
    MarkingWithKept {
        tool: Tool,
        count: usize,
        list_open: bool,
        can_send: bool,
        agents_open: bool,
    },
    /// Marking is off and at least one unsent comment is kept.
    Kept {
        count: usize,
        list_open: bool,
        can_send: bool,
        agents_open: bool,
    },
    /// Comments are currently being sent to an agent.
    Sending,
    /// Comments finished sending on a session without confirmed turn tracking; shown for 4 seconds.
    Sent { agent_name: &'a str },
    /// Comments were accepted; `waits` until a turn of the agent is known to have them.
    Working {
        agent_name: &'a str,
        count: usize,
        waits: bool,
    },
    /// The exact turn that took the comments completed.
    Answered {
        changed: usize,
        has_before: bool,
        before_on: bool,
    },
}

/// One unsent comment row shown inside the floating comment list above the bar.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ListItem {
    pub id: u64,
    pub number: usize,
    pub text: String,
    pub part_name: String,
}

/// Callbacks wiring the floating bar and its comment list into the host view.
#[derive(Clone)]
pub struct BarActions {
    pub on_tool: ToolActionTx,
    pub on_toggle_list: ActionTx,
    pub on_send: ActionTx,
    pub on_toggle_agents: Action,
    pub on_stop_marking: ActionTx,
    pub on_open_item: ItemActionTx,
    pub on_remove_item: ItemActionTx,
    pub on_before: Option<ActionTx>,
    pub on_show: Option<ActionTx>,
    pub on_close_answered: Option<ActionTx>,
    pub on_bar_hover: Option<BoolActionTx>,
    pub on_bar_focus: Option<BoolActionTx>,
}

/// Inputs for rendering the floating bar and comment list over a live HTML page.
pub struct BarView<'a> {
    /// Element key prefix for the bar and its controls (e.g. `"page-bar"`).
    pub key: &'a str,
    /// Visible page viewport `[width, height]` in points.
    pub viewport: [f32; 2],
    /// Extra bottom clearance for floating chrome below the bar (such as Attention's floating question card).
    pub bottom_inset: f32,
    /// Current state of the floating bar.
    pub state: BarState<'a>,
    /// True while actively dragging a shape (pales the bar to a fifth and makes it pass-through).
    pub is_drawing: bool,
    /// When `Some(menu_key)` (agent is unchosen), wraps the Send button as the recipient menu trigger.
    pub menu_key: Option<&'a str>,
    /// Unsent comment rows displayed when the list is open.
    pub items: &'a [ListItem],
}

/// Ghost **Comment** button in a live HTML page header: message icon, fill `selected` while marking, tooltip
/// `"Mark a part of the page"`, shortcut `C`.
pub fn comment_button(key: &str, is_marking: bool, on_press: impl Fn(&mut App, &mut Tx) + 'static, k: &Kit) -> El {
    comment_button_sized(key, is_marking, None, on_press, k)
}

/// Compact `xs` **Comment** button for Attention's agent line so it matches the 24 pt height of the close button.
pub fn comment_button_compact(
    key: &str,
    is_marking: bool,
    on_press: impl Fn(&mut App, &mut Tx) + 'static,
    k: &Kit,
) -> El {
    comment_button_sized(key, is_marking, Some(ControlSize::Small), on_press, k)
}

fn comment_button_sized(
    key: &str,
    is_marking: bool,
    size: Option<ControlSize>,
    on_press: impl Fn(&mut App, &mut Tx) + 'static,
    k: &Kit,
) -> El {
    let selected = k.ext::<Palette>().selected;
    let mut btn = Button::new("Comment")
        .variant(ButtonVariant::Ghost)
        .icon(&icons::MESSAGE_SQUARE)
        .pressed(is_marking)
        .help("Mark a part of the page")
        .shortcut("C")
        .skin_with(move |skin| {
            let mut skin = faded(skin);
            if is_marking {
                skin.fill = selected;
            }
            skin
        })
        .on_press(on_press);
    if let Some(size) = size {
        btn = btn.control_size(size);
    }
    btn.build(k).key(key)
}

/// Ghost **Preview** button in the Source header of an HTML file: eye icon, leads back to the live page.
pub fn preview_button(key: &str, on_press: impl Fn(&mut App, &mut Tx) + 'static, k: &Kit) -> El {
    Button::new("Preview")
        .variant(ButtonVariant::Ghost)
        .icon(&icons::EYE)
        .help("Preview page")
        .skin_with(faded)
        .on_press(on_press)
        .build(k)
        .key(key)
}

/// Renders the centred floating bar (`SPACING_3` from bottom) and its optional comment list (`SPACING_2` above the
/// bar) inside a pass-through viewport overlay.
pub fn floating_bar(view: &BarView<'_>, actions: &BarActions, k: &Kit) -> El {
    let [vw, vh] = view.viewport;
    if vw <= 0.0 || vh <= 0.0 {
        return el().key(format!("{}-host", view.key));
    }
    let p = k.ext::<Palette>();

    let list_open = matches!(
        view.state,
        BarState::MarkingWithKept { list_open: true, .. } | BarState::Kept { list_open: true, .. }
    );
    let list_el = (list_open && !view.items.is_empty()).then(|| build_list(view, actions, k, &p));
    let bar_el = build_bar(view, actions, k, &p);

    let bar_bottom = view.bottom_inset.max(SPACING_3);
    let clearance = bottom_clearance(view.bottom_inset);

    let list_exit = Transition::opacity().combined(Transition::offset(0.0, SPACING_1_5));
    let list_dock = col()
        .key(format!("{}-list-dock", view.key))
        .absolute(0.0, SPACING_2)
        .size(vw, (vh - clearance - SPACING_2).max(0.0))
        .justify_end()
        .items_center()
        .occludes(false)
        .child_exit(list_exit)
        .child_exit_motion(glide(FAST))
        .children(list_el);

    let bar_exit = Transition::opacity().combined(Transition::offset(0.0, SPACING_3));
    let bar_dock = row()
        .key(format!("{}-dock", view.key))
        .absolute(0.0, (vh - SIZE_BAR - bar_bottom).max(SPACING_2))
        .size(vw, SIZE_BAR)
        .justify_center()
        .center_y()
        .occludes(false)
        .child_exit(bar_exit)
        .child_exit_motion(glide(FAST))
        .children(bar_el);

    el().key(format!("{}-host", view.key))
        .absolute(0.0, 0.0)
        .size(vw, vh)
        .occludes(false)
        .child(list_dock)
        .child(bar_dock)
}

fn build_bar(view: &BarView<'_>, actions: &BarActions, k: &Kit, p: &Palette) -> Option<El> {
    if matches!(view.state, BarState::Hidden) {
        return None;
    }
    let [vw, _] = view.viewport;
    let short_hint = vw < SHORT_HINT_VIEWPORT;
    let bare_count = vw < BARE_COUNT_VIEWPORT;
    let compact = vw < COMPACT_BAR_VIEWPORT;
    let tight_gap = match view.state {
        BarState::MarkingEmpty { .. } => short_hint,
        BarState::MarkingWithKept { .. } => bare_count,
        _ => false,
    };
    let max_w = (vw - 2.0 * SPACING_2).max(MIN_BAR_WIDTH);
    let enter = Transition::opacity().combined(Transition::offset(0.0, SPACING_4));
    let exit = Transition::opacity().combined(Transition::offset(0.0, SPACING_3));

    let mut bar = row()
        .key(view.key)
        .role("toolbar")
        .label("Comments on this page")
        .h(SIZE_BAR)
        .max_w(max_w)
        .px(if compact { SPACING_1 } else { SPACING_1_5 })
        .gap(if tight_gap { SPACING_0_5 } else { SPACING_1 })
        .center_y()
        .radius(RADIUS_XL)
        .clip_rounded(RADIUS_XL)
        .fill(p.popover)
        .border(BORDER_LINE, p.border)
        .child_exit(Transition::none())
        .frame_motion(glide(MEDIUM))
        .transition(Transition::asymmetric(enter, exit))
        .transition_motion(glide(MEDIUM), glide(FAST));

    match view.state {
        BarState::Hidden => return None,
        BarState::MarkingEmpty { tool } => {
            bar = add_tool_buttons(bar, view.key, tool, actions, k);
            if !compact {
                bar = bar.child(divider(p));
            }
            bar = bar.child(
                text(tool_hint(tool, short_hint))
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .truncate()
                    .shrink()
                    .min_w(0.0)
                    .px(if short_hint { SPACING_1 } else { SPACING_1_5 })
                    .key(format!("{}-hint", view.key)),
            );
            if !compact {
                bar = bar.child(divider(p));
            }
            bar = bar.child(stop_button(view.key, actions, k));
        }
        BarState::MarkingWithKept {
            tool,
            count,
            list_open,
            can_send,
            agents_open,
        } => {
            bar = add_tool_buttons(bar, view.key, tool, actions, k);
            if !compact {
                bar = bar.child(divider(p));
            }
            bar = bar
                .child(count_button(
                    view.key, count, list_open, bare_count, compact, actions, k,
                ))
                .child(send_button(view, can_send, agents_open, bare_count, actions, k));
            if !compact {
                bar = bar.child(divider(p));
            }
            bar = bar.child(stop_button(view.key, actions, k));
        }
        BarState::Kept {
            count,
            list_open,
            can_send,
            agents_open,
        } => {
            bar = bar
                .child(count_button(view.key, count, list_open, false, compact, actions, k))
                .child(send_button(view, can_send, agents_open, false, actions, k));
        }
        BarState::Sending => {
            bar = bar.child(
                row()
                    .key(format!("{}-sending", view.key))
                    .px(SPACING_2)
                    .gap(SPACING_2)
                    .center_y()
                    .child(working_mark(p))
                    .child(text("Sending…").font(TEXT_SM).color(p.foreground)),
            );
        }
        BarState::Sent { agent_name } => {
            bar = bar.child(
                row()
                    .key(format!("{}-sent", view.key))
                    .px(SPACING_2)
                    .gap(SPACING_2)
                    .center_y()
                    .shrink()
                    .min_w(0.0)
                    .child(icon(&icons::CHECK, SIZE_ICON).color(p.done))
                    .child(
                        text(format!("Sent to {agent_name}"))
                            .font(TEXT_SM)
                            .color(p.foreground)
                            .truncate()
                            .shrink()
                            .min_w(0.0),
                    ),
            );
        }
        BarState::Working {
            agent_name,
            count,
            waits,
        } => {
            let count_label = if bare_count {
                count.to_string()
            } else {
                plural_comments(count)
            };
            bar = bar.child(
                row()
                    .key(format!("{}-working", view.key))
                    .px(SPACING_2)
                    .gap(SPACING_2)
                    .center_y()
                    .shrink()
                    .min_w(0.0)
                    .child(working_mark(p))
                    .child(
                        text(if waits {
                            format!("Waits for {agent_name}")
                        } else {
                            format!("{agent_name} is working")
                        })
                        .font(TEXT_SM)
                        .color(p.foreground)
                        .truncate()
                        .shrink()
                        .min_w(0.0),
                    )
                    .child(text(format!("· {count_label}")).font(TEXT_XS).color(p.muted_foreground)),
            );
        }
        BarState::Answered {
            changed,
            has_before,
            before_on,
        } => {
            let summary = if changed > 0 {
                format!("· {changed} changed")
            } else {
                "· nothing changed".into()
            };
            bar = bar.child(
                row()
                    .key(format!("{}-answered", view.key))
                    .px(SPACING_2)
                    .gap(SPACING_2)
                    .center_y()
                    .shrink()
                    .min_w(0.0)
                    .child(icon(&icons::CHECK, SIZE_ICON).color(p.done))
                    .child(text("Answered").font(TEXT_SM).color(p.foreground))
                    .child(
                        text(summary)
                            .font(TEXT_XS)
                            .color(p.muted_foreground)
                            .truncate()
                            .shrink()
                            .min_w(0.0),
                    ),
            );
            if has_before && (changed > 0 || before_on) {
                bar = bar.child(before_button(view.key, before_on, compact, actions, k, p));
            }
            if changed > 0 {
                bar = bar.child(show_button(view.key, compact, actions, k));
            }
            bar = bar.child(close_answered_button(view.key, actions, k));
            if let Some(on_hover) = actions.on_bar_hover.clone() {
                bar = bar.on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| on_hover(app, inside, tx));
            }
        }
    }

    let mut lifted = k.elevate(bar, &shadow_float());
    if view.is_drawing {
        lifted = lifted.opacity(DRAWING_BAR_OPACITY).inert();
    }
    Some(lifted)
}

fn before_button(key_prefix: &str, before_on: bool, tight: bool, actions: &BarActions, k: &Kit, p: &Palette) -> El {
    let selected = p.selected;
    let tip = if before_on { "Back to now" } else { "How it was" };
    let on_before = actions.on_before.clone();
    let mut builder = Button::new("Before")
        .variant(ButtonVariant::Ghost)
        .pressed(before_on)
        .help(tip)
        .skin_with(move |skin| {
            let mut skin = faded(skin);
            if before_on {
                skin.fill = selected;
            }
            skin
        });
    if let Some(cb) = on_before {
        builder = builder.on_press(move |app: &mut App, tx: &mut Tx| cb(app, tx));
    }
    let mut btn = builder.build(k).help_above().key(format!("{key_prefix}-before"));
    if tight {
        btn = btn.px(SPACING_1_5);
    }
    if let Some(on_focus) = actions.on_bar_focus.clone() {
        btn = btn.on_focus_change(move |app: &mut App, focused: bool, tx: &mut Tx| on_focus(app, focused, tx));
    }
    btn
}

fn show_button(key_prefix: &str, tight: bool, actions: &BarActions, k: &Kit) -> El {
    let mut builder = Button::new("Show").variant(ButtonVariant::Ghost).skin_with(faded);
    if let Some(cb) = actions.on_show.clone() {
        builder = builder.on_press(move |app: &mut App, tx: &mut Tx| cb(app, tx));
    }
    let mut btn = builder.build(k).key(format!("{key_prefix}-show"));
    if tight {
        btn = btn.px(SPACING_1_5);
    }
    if let Some(on_focus) = actions.on_bar_focus.clone() {
        btn = btn.on_focus_change(move |app: &mut App, focused: bool, tx: &mut Tx| on_focus(app, focused, tx));
    }
    btn
}

fn close_answered_button(key_prefix: &str, actions: &BarActions, k: &Kit) -> El {
    let mut builder = icon_button(&icons::X, "Close", false);
    if let Some(cb) = actions.on_close_answered.clone() {
        builder = builder.on_press(move |app: &mut App, tx: &mut Tx| cb(app, tx));
    }
    let mut btn = builder.build(k).help_above().key(format!("{key_prefix}-close"));
    if let Some(on_focus) = actions.on_bar_focus.clone() {
        btn = btn.on_focus_change(move |app: &mut App, focused: bool, tx: &mut Tx| on_focus(app, focused, tx));
    }
    btn
}

fn tool_hint(tool: Tool, short: bool) -> &'static str {
    match (tool, short) {
        (Tool::Point, false) => "Click a part, or drag",
        (Tool::Arrow, false) => "Drag to where it points",
        (Tool::Pen, false) => "Circle it or cross it out",
        (Tool::Point, true) => "Click or drag",
        (Tool::Arrow, true) => "Drag arrow",
        (Tool::Pen, true) => "Draw a line",
    }
}

fn add_tool_buttons(mut bar: El, key_prefix: &str, active: Tool, actions: &BarActions, k: &Kit) -> El {
    for tool in [Tool::Point, Tool::Arrow, Tool::Pen] {
        bar = bar.child(tool_button(key_prefix, tool, active == tool, actions, k));
    }
    bar
}

fn tool_button(key_prefix: &str, tool: Tool, active: bool, actions: &BarActions, k: &Kit) -> El {
    let (suffix, glyph, label, shortcut) = match tool {
        Tool::Point => ("point", &icons::MARK_POINT, "Click a part or drag an area", "V"),
        Tool::Arrow => ("arrow", &icons::MARK_ARROW, "Arrow", "A"),
        Tool::Pen => ("pen", &icons::MARK_PEN, "Pen", "P"),
    };
    let on_tool = actions.on_tool.clone();
    icon_button(glyph, label, active)
        .shortcut(shortcut)
        .on_press(move |app: &mut App, tx: &mut Tx| (on_tool)(app, tool, tx))
        .build(k)
        .help_above()
        .key(format!("{key_prefix}-tool-{suffix}"))
}

fn divider(p: &Palette) -> El {
    el().w(BORDER_LINE).h(SIZE_ICON).mx(SPACING_1).fill(p.border)
}

fn stop_button(key_prefix: &str, actions: &BarActions, k: &Kit) -> El {
    let on_stop = actions.on_stop_marking.clone();
    icon_button(&icons::X, "Stop marking", false)
        .shortcut("Esc")
        .on_press(move |app: &mut App, tx: &mut Tx| (on_stop)(app, tx))
        .build(k)
        .help_above()
        .key(format!("{key_prefix}-stop"))
}

fn count_button(
    key_prefix: &str,
    count: usize,
    list_open: bool,
    bare: bool,
    tight: bool,
    actions: &BarActions,
    k: &Kit,
) -> El {
    let full = plural_comments(count);
    let shown = if bare { count.to_string() } else { full.clone() };
    let on_toggle = actions.on_toggle_list.clone();
    let mut builder = Button::new(full.clone())
        .variant(ButtonVariant::Ghost)
        .expanded(list_open)
        .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
        .label_with(move |_, ink| {
            text(shown)
                .font(TEXT_SM_MEDIUM)
                .color(ink)
                .truncate()
                .shrink()
                .min_w(0.0)
        })
        .skin_with(faded)
        .on_press(move |app: &mut App, tx: &mut Tx| (on_toggle)(app, tx));
    if bare {
        builder = builder.help(full);
    }
    let mut btn = builder.build(k).key(format!("{key_prefix}-count")).shrink().min_w(0.0);
    if bare {
        btn = btn.px(SPACING_1).help_above();
    } else if tight {
        btn = btn.px(SPACING_1_5);
    }
    btn
}

fn send_button(
    view: &BarView<'_>,
    can_send: bool,
    agents_open: bool,
    tight: bool,
    actions: &BarActions,
    k: &Kit,
) -> El {
    let pad = |btn: El| if tight { btn.px(SPACING_1_5) } else { btn };
    if let Some(menu_key) = view.menu_key {
        let on_toggle = actions.on_toggle_agents.clone();
        let trigger = pad(solid(Button::new("Send"))
            .disabled(!can_send)
            .build(k)
            .key(format!("{}-send", view.key)));
        return Menu::new(menu_key)
            .trigger(trigger)
            .open(agents_open)
            .on_toggle(move |app: &mut App| (on_toggle)(app))
            .build_trigger(k);
    }
    let on_send = actions.on_send.clone();
    pad(solid(Button::new("Send"))
        .disabled(!can_send)
        .on_press(move |app: &mut App, tx: &mut Tx| (on_send)(app, tx))
        .build(k)
        .key(format!("{}-send", view.key)))
}

fn build_list(view: &BarView<'_>, actions: &BarActions, k: &Kit, p: &Palette) -> El {
    let [vw, vh] = view.viewport;
    let width = SIZE_POPOVER.min((vw - 2.0 * SPACING_2).max(MIN_LIST_WIDTH));
    let clearance = bottom_clearance(view.bottom_inset);
    let max_h = (vh * 0.5).min((vh - clearance - SPACING_2).max(MIN_LIST_HEIGHT));
    let enter = Transition::opacity()
        .combined(Transition::scale(0.96))
        .combined(Transition::offset(0.0, SPACING_1_5));
    let exit = Transition::opacity().combined(Transition::offset(0.0, SPACING_1_5));

    let rows = view.items.iter().map(|item| {
        let id = item.id;
        let on_open = actions.on_open_item.clone();
        let on_remove = actions.on_remove_item.clone();
        let badge = el()
            .size(SIZE_TILE_SM, SIZE_TILE_SM)
            .mt(SPACING_0_5)
            .radius(SIZE_TILE_SM / 2.0)
            .fill(p.link)
            .center()
            .child(
                text(item.number.to_string())
                    .font(BADGE_TYPOGRAPHY)
                    .color(p.link_foreground),
            );
        let words = col()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .child(
                text(item.text.as_str())
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap()
                    .w_full(),
            )
            .child(
                text(item.part_name.as_str())
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .truncate()
                    .w_full()
                    .key(format!("{}-part-{id}", view.key)),
            );
        let open_row = row()
            .key(format!("{}-open-{id}", view.key))
            .role("button")
            .label(format!("Comment {}: {}, {}", item.number, item.text, item.part_name))
            .focusable(true)
            .focus_ring(BORDER_FOCUS, -BORDER_FOCUS, p.ring)
            .cursor(Cursor::Pointer)
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .items_start()
            .gap(SPACING_2)
            .px(SPACING_2)
            .py(SPACING_1)
            .radius(RADIUS_MD)
            .hover_fill(p.accent)
            .on_press(move |app: &mut App, tx: &mut Tx| (on_open)(app, id, tx))
            .child(badge)
            .child(words);
        let remove = inline_icon_button(&icons::X, "Remove", false)
            .on_press(move |app: &mut App, tx: &mut Tx| (on_remove)(app, id, tx))
            .build(k)
            .key(format!("{}-remove-{id}", view.key))
            .mt(SPACING_1);
        row()
            .key(format!("{}-item-{id}", view.key))
            .w_full()
            .items_start()
            .gap(SPACING_0_5)
            .child(open_row)
            .child(remove)
    });

    let inner = col().w_full().scroll(ScrollSpec { stick_bottom: false }).children(rows);

    let list = col()
        .key(format!("{}-list", view.key))
        .role("region")
        .label("Comments on this page")
        .w(width)
        .max_h(max_h)
        .padding(SPACING_1)
        .radius(RADIUS_LG)
        .fill(p.popover)
        .border(BORDER_LINE, p.border)
        .transition(Transition::asymmetric(enter, exit))
        .transition_motion(glide(BASE), glide(FAST))
        .child(inner);

    k.elevate(list, &shadow_float())
}

fn plural_comments(count: usize) -> String {
    match count {
        1 => "1 comment".into(),
        n => format!("{n} comments"),
    }
}

//! Floating live-page comment field: one-line auto-growing input (`TEXT_SM_PROSE`, 1..=6 lines), fold-out footer
//! (`agent`, `Add ⌘↩`, solid `Send` / `Send N ↩`), keyboard shortcuts (Enter, ⌘Enter/Ctrl+Enter, Shift+Enter, Esc,
//! empty-field ↑/↓ widen/narrow, full IME pass-through), and entrance/close/send motion.

use std::rc::Rc;

use rune::{El, Key, KeyEvent, Mods, TextEdit, Transition, Tx, col, el, icon, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, Menu, TextArea, TextAreaMetrics};
use vibest_kernel::App;
use vibest_state::comments::FieldSide;

use crate::apps::{row_of, tile};
use crate::icons;
use crate::motion::{BASE, FAST, glide};
use crate::parts::{faded, solid, written};
use crate::style::{
    BORDER_LINE, BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, OPACITY_DISABLED, RADIUS_XL, SIZE_ICON, SIZE_ICON_SM,
    SIZE_POPOVER, SPACING_1, SPACING_1_5, SPACING_2, TEXT_SM_MEDIUM, TEXT_SM_PROSE, TEXT_XS, TEXT_XS_MEDIUM,
    shadow_float,
};
use crate::theme::Palette;

/// Height of the 1-line empty field (padding `SPACING_1_5` × 2 + 1-line `TEXT_SM_PROSE` TextArea).
pub const FIELD_MIN_HEIGHT: f32 = 46.0;
/// Height of the 1-line field with its fold-out footer open (`FIELD_MIN_HEIGHT + SPACING_1 + BUTTON_XS_HEIGHT`).
pub const FIELD_OPEN_HEIGHT: f32 = 74.0;

const FOOT_HEIGHT: f32 = SPACING_1 + BUTTON_XS_HEIGHT;
const MAX_AGENT_WIDTH: f32 = 128.0;
const MIN_AGENT_NAME_WIDTH: f32 = 36.0;
const MIN_FIELD_WIDTH: f32 = 160.0;
const FIELD_ROWS: (usize, usize) = (1, 6);

#[cfg(target_os = "macos")]
const ADD_SHORTCUT: &str = "⌘↩";
#[cfg(not(target_os = "macos"))]
const ADD_SHORTCUT: &str = "Ctrl ↩";

/// Whether the floating page comment field sends comments on its own (Files) or keeps them for an Attention answer.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum FieldMode {
    #[default]
    Send,
    KeepOnly,
}

/// Recipient state shown on the left of the floating field's footer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FieldAgent {
    /// Resolved or explicitly chosen agent session.
    Chosen {
        harness: String,
        name: String,
        machine: Option<String>,
    },
    /// Live sessions exist, but none was resolved or chosen yet (`"Choose an agent"`).
    Unchosen,
    /// No live agent session exists for this document (`"No agent to send to"`).
    None,
}

type EditWords = Rc<dyn Fn(&mut App) -> &mut TextEdit>;
type ActionTx = Rc<dyn Fn(&mut App, &mut Tx)>;
type Action = Rc<dyn Fn(&mut App)>;

/// Callbacks wiring the floating comment field into its host view.
#[derive(Clone)]
pub struct FieldActions {
    pub edit_words: EditWords,
    pub on_add: ActionTx,
    pub on_send: ActionTx,
    pub on_escape: ActionTx,
    pub on_widen: ActionTx,
    pub on_narrow: ActionTx,
    pub on_toggle_agents: Action,
}

/// Inputs for rendering the floating comment field over a live HTML page.
pub struct FieldView<'a> {
    /// Unique element key for this field instance (changes when moving to another marked part).
    pub key: &'a str,
    /// Key for the `TextArea` inside the field (so `focus_when_shown` lands on the text input).
    pub words_key: &'a str,
    /// Key for the recipient agent `Menu` trigger.
    pub menu_key: &'a str,
    /// Human-readable part name for the dialog's accessible label (`"Comment on {part_name}"`).
    pub part_name: &'a str,
    /// Current text buffer bound to the field.
    pub words: &'a TextEdit,
    /// Send comments directly (`Send`) or keep them on the page for an Attention answer (`KeepOnly`).
    pub mode: FieldMode,
    /// Recipient state on the left of the footer.
    pub agent: FieldAgent,
    /// Whether the recipient agent menu is open.
    pub agents_open: bool,
    /// Whether another message for this file is currently being sent (disables Send until it finishes).
    pub is_sending: bool,
    /// Total unsent comments including the current field (`1` -> `"Send"`, `N > 1` -> `"Send N"`).
    pub send_count: usize,
    /// Viewport top-left `[x, y]` of the floating field.
    pub at: [f32; 2],
    /// Width of the floating field in viewport points.
    pub width: f32,
    /// Side of the marked part chosen by `page.js` (determines the enter slide direction).
    pub side: FieldSide,
}

/// Width of the floating field: `SIZE_POPOVER` (320), or narrower on pages under 336 pt wide.
pub fn field_width(viewport: [f32; 2]) -> f32 {
    SIZE_POPOVER.min((viewport[0] - 2.0 * SPACING_2).max(MIN_FIELD_WIDTH))
}

/// Pass-through viewport container that owns the floating field's exit transition:
/// closed fades in `FAST`, sent lifts by `SPACING_2` and fades in `FAST`.
pub fn field_host(key: &str, viewport: [f32; 2], exit_sent: bool, field: Option<El>) -> El {
    let exit = if exit_sent {
        Transition::opacity().combined(Transition::offset(0.0, -SPACING_2))
    } else {
        Transition::opacity().combined(Transition::scale(0.94))
    };
    el().key(key)
        .absolute(0.0, 0.0)
        .size(viewport[0], viewport[1])
        .occludes(false)
        .child_exit(exit)
        .child_exit_motion(glide(FAST))
        .children(field)
}

/// Builds the floating comment field element.
pub fn field(view: &FieldView<'_>, actions: &FieldActions, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let has_words = !view.words.text_with_preedit().trim().is_empty();

    let mut area_kit = k.clone();
    area_kit.metrics.text_area = Some(TextAreaMetrics {
        style: TEXT_SM_PROSE,
        padding: SPACING_1_5,
    });

    let edit_words = actions.edit_words.clone();
    let edit_check = actions.edit_words.clone();
    let on_escape_key = actions.on_escape.clone();
    let on_escape_card = actions.on_escape.clone();
    let on_widen = actions.on_widen.clone();
    let on_narrow = actions.on_narrow.clone();
    let on_add_key = actions.on_add.clone();
    let on_send_key = actions.on_send.clone();
    let is_sending = view.is_sending;
    let keep_only = view.mode == FieldMode::KeepOnly;

    let area = TextArea::new(view.words)
        .label("Comment")
        .placeholder("What should change?")
        .auto_grow(FIELD_ROWS.0, FIELD_ROWS.1)
        .plain()
        .width(None)
        .on_edit(move |app: &mut App| (edit_words)(app))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            let (composing, empty, blank) = {
                let edit = (edit_check)(app);
                (
                    edit.preedit().is_some(),
                    edit.text.is_empty(),
                    edit.text.trim().is_empty(),
                )
            };
            if composing {
                return false;
            }
            match event.key {
                Key::Escape if !event.mods.cmd && !event.mods.ctrl && !event.mods.alt => {
                    (on_escape_key)(app, tx);
                    true
                }
                Key::Up if event.mods == Mods::NONE && empty => {
                    (on_widen)(app, tx);
                    true
                }
                Key::Down if event.mods == Mods::NONE && empty => {
                    (on_narrow)(app, tx);
                    true
                }
                Key::Enter => {
                    if event.mods.shift {
                        return false;
                    }
                    if event.mods.cmd || event.mods.ctrl {
                        if !blank {
                            (on_add_key)(app, tx);
                        }
                        return true;
                    }
                    if event.mods == Mods::NONE {
                        if !blank {
                            if keep_only {
                                (on_add_key)(app, tx);
                            } else if !is_sending {
                                (on_send_key)(app, tx);
                            }
                        }
                        return true;
                    }
                    false
                }
                _ => false,
            }
        })
        .build(&area_kit)
        .key(view.words_key)
        .w_full();

    let foot_row = if keep_only {
        let on_add_btn = actions.on_add.clone();
        let add_btn = solid(Button::new("Add"))
            .control_size(ControlSize::Small)
            .help("Keep it and mark the next part")
            .trailing(
                text("↩")
                    .font(TEXT_XS_MEDIUM)
                    .color(p.primary_foreground.alpha(OPACITY_DISABLED))
                    .a11y_hidden(),
            )
            .on_press(move |app: &mut App, tx: &mut Tx| (on_add_btn)(app, tx))
            .build(k)
            .help_above()
            .key("page-field-add");
        row()
            .w_full()
            .h(BUTTON_XS_HEIGHT)
            .mt(SPACING_1)
            .gap(SPACING_1)
            .center_y()
            .justify_end()
            .child(add_btn)
    } else {
        let send_label = if view.send_count > 1 {
            format!("Send {}", view.send_count)
        } else {
            "Send".into()
        };
        let agent_el = build_agent_control(view, actions, &send_label, k, &p);

        let on_add_btn = actions.on_add.clone();
        let add_btn = Button::new("Add")
            .variant(ButtonVariant::Ghost)
            .control_size(ControlSize::Small)
            .help("Keep it and mark the next part")
            .trailing(
                text(ADD_SHORTCUT)
                    .font(TEXT_XS_MEDIUM)
                    .color(p.muted_foreground)
                    .a11y_hidden(),
            )
            .skin_with(faded)
            .on_press(move |app: &mut App, tx: &mut Tx| (on_add_btn)(app, tx))
            .build(k)
            .help_above()
            .key("page-field-add");

        let send_disabled = view.is_sending || matches!(view.agent, FieldAgent::None);
        let on_send_btn = actions.on_send.clone();
        let send_btn = solid(Button::new(send_label))
            .control_size(ControlSize::Small)
            .disabled(send_disabled)
            .trailing(
                text("↩")
                    .font(TEXT_XS_MEDIUM)
                    .color(p.primary_foreground.alpha(OPACITY_DISABLED))
                    .a11y_hidden(),
            )
            .on_press(move |app: &mut App, tx: &mut Tx| (on_send_btn)(app, tx))
            .build(k)
            .key("page-field-send");

        row()
            .w_full()
            .h(BUTTON_XS_HEIGHT)
            .mt(SPACING_1)
            .gap(SPACING_1)
            .center_y()
            .child(agent_el)
            .child(el().grow(1.0))
            .child(add_btn)
            .child(send_btn)
    };

    let mut foot_wrap = col()
        .key("page-field-foot")
        .w_full()
        .clip_soft(0.0)
        .frame_motion(glide(BASE))
        .opacity_motion(glide(FAST))
        .child(foot_row);
    foot_wrap = if has_words {
        foot_wrap.h(FOOT_HEIGHT).layer_opacity(1.0)
    } else {
        foot_wrap.h(0.0).layer_opacity(0.0).inert()
    };

    let enter_dy = if view.side == FieldSide::Above {
        SPACING_1_5
    } else {
        -SPACING_1_5
    };
    let enter = Transition::opacity()
        .combined(Transition::scale(0.96))
        .combined(Transition::offset(0.0, enter_dy));
    let close = Transition::opacity().combined(Transition::scale(0.94));

    let card = col()
        .key(view.key)
        .role("dialog")
        .label(format!("Comment on {}", view.part_name))
        .absolute(view.at[0], view.at[1])
        .w(view.width)
        .padding(SPACING_1_5)
        .radius(RADIUS_XL)
        .fill(p.popover)
        .border(BORDER_LINE, p.border)
        .preserve_focus_on_press(false)
        .transition(Transition::asymmetric(enter, close))
        .transition_motion(glide(BASE), glide(FAST))
        .child(area)
        .child(foot_wrap);
    let card = match view.mode {
        FieldMode::Send => card.on_escape(move |app: &mut App, tx: &mut Tx| (on_escape_card)(app, tx)),
        FieldMode::KeepOnly => card,
    };

    k.elevate(card, &shadow_float())
}

fn build_agent_control(view: &FieldView<'_>, actions: &FieldActions, send_label: &str, k: &Kit, p: &Palette) -> El {
    let toggle_agents = actions.on_toggle_agents.clone();
    let inner_w = view.width - 2.0 * SPACING_1_5;
    let add_shortcut_min = if cfg!(target_os = "macos") { 20.0 } else { 32.0 };
    let add_w = 2.0 * BUTTON_XS_PADDING
        + written("Add", TEXT_SM_MEDIUM).max(24.0)
        + SPACING_1_5
        + written(ADD_SHORTCUT, TEXT_XS_MEDIUM).max(add_shortcut_min);
    let send_w = 2.0 * BUTTON_XS_PADDING
        + written(send_label, TEXT_SM_MEDIUM).max(send_label.len() as f32 * 7.5)
        + SPACING_1_5
        + written("↩", TEXT_XS_MEDIUM).max(10.0);
    let agent_room = (inner_w - add_w - send_w - 3.0 * SPACING_1).min(MAX_AGENT_WIDTH);
    let chosen_chrome = 2.0 * BUTTON_XS_PADDING + SIZE_ICON + SIZE_ICON_SM + 2.0 * SPACING_1_5;
    let show_name = agent_room - chosen_chrome >= MIN_AGENT_NAME_WIDTH;
    let unchosen_chrome = 2.0 * BUTTON_XS_PADDING + SIZE_ICON_SM + SPACING_1_5;
    let show_unchosen_label = agent_room - unchosen_chrome >= MIN_AGENT_NAME_WIDTH;

    match &view.agent {
        FieldAgent::Chosen { harness, name, machine } => {
            let label = match machine {
                Some(machine) => format!("{name} · {machine}"),
                None => name.clone(),
            };
            let trigger = if show_name {
                Button::new(label.clone())
                    .variant(ButtonVariant::GhostMuted)
                    .control_size(ControlSize::Small)
                    .help("Who gets it")
                    .leading(tile(row_of(harness), SIZE_ICON, None, k))
                    .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
                    .label_with(move |_, ink| text(label).font(TEXT_XS).color(ink).truncate().shrink().min_w(0.0))
                    .skin_with(faded)
                    .build(k)
            } else {
                Button::new(label.clone())
                    .variant(ButtonVariant::GhostMuted)
                    .control_size(ControlSize::Small)
                    .help(format!("Who gets it: {label}"))
                    .leading(tile(row_of(harness), SIZE_ICON, None, k))
                    .label_with(|_, ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
                    .skin_with(faded)
                    .build(k)
            }
            .help_above()
            .key("page-field-agent")
            .max_w(MAX_AGENT_WIDTH)
            .shrink()
            .min_w(0.0);
            Menu::new(view.menu_key)
                .trigger(trigger)
                .open(view.agents_open)
                .on_toggle(move |app: &mut App| (toggle_agents)(app))
                .build_trigger(k)
                .shrink()
                .min_w(0.0)
        }
        FieldAgent::Unchosen => {
            let trigger = if show_unchosen_label {
                Button::new("Choose an agent")
                    .variant(ButtonVariant::GhostMuted)
                    .control_size(ControlSize::Small)
                    .help("Who gets it")
                    .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
                    .label_with(|_, ink| {
                        text("Choose an agent")
                            .font(TEXT_XS)
                            .color(ink)
                            .truncate()
                            .shrink()
                            .min_w(0.0)
                    })
                    .skin_with(faded)
                    .build(k)
            } else {
                Button::new("Choose an agent")
                    .variant(ButtonVariant::GhostMuted)
                    .control_size(ControlSize::Small)
                    .help("Choose an agent")
                    .label_with(|_, ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
                    .skin_with(faded)
                    .build(k)
            }
            .help_above()
            .key("page-field-agent")
            .max_w(MAX_AGENT_WIDTH)
            .shrink()
            .min_w(0.0);
            Menu::new(view.menu_key)
                .trigger(trigger)
                .open(view.agents_open)
                .on_toggle(move |app: &mut App| (toggle_agents)(app))
                .build_trigger(k)
                .shrink()
                .min_w(0.0)
        }
        FieldAgent::None => text("No agent to send to")
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .truncate()
            .shrink()
            .min_w(0.0)
            .max_w(MAX_AGENT_WIDTH)
            .key("page-field-no-agent"),
    }
}

#[cfg(test)]
mod tests {
    use rune::{Cx, Env, Runtime};
    use rune_kit::KitCx as _;
    use vibest_kernel::{Builder, Slot};

    use super::*;
    use crate::look;

    #[test]
    fn keep_only_field_hides_send_and_keeps_on_enter() {
        #[derive(Default)]
        struct State {
            words: TextEdit,
            added: usize,
            sent: usize,
        }
        static STATE: Slot<State> = Slot::new();
        fn register(app: &mut Builder) {
            crate::register(app);
            app.slot(&STATE);
        }
        fn view(app: &App, cx: &mut Cx<App>) -> El {
            look::wear(app, cx, |cx| {
                let k = cx.kit();
                let state = &app[&STATE];
                let field_actions = FieldActions {
                    edit_words: Rc::new(|app: &mut App| &mut app[&STATE].words),
                    on_add: Rc::new(|app: &mut App, _| app[&STATE].added += 1),
                    on_send: Rc::new(|app: &mut App, _| app[&STATE].sent += 1),
                    on_escape: Rc::new(|_, _| {}),
                    on_widen: Rc::new(|_, _| {}),
                    on_narrow: Rc::new(|_, _| {}),
                    on_toggle_agents: Rc::new(|_| {}),
                };
                let f = field(
                    &FieldView {
                        key: "keep-field",
                        words_key: "keep-words",
                        menu_key: "keep-agents",
                        part_name: "Heading “Hero”",
                        words: &state.words,
                        mode: FieldMode::KeepOnly,
                        agent: FieldAgent::None,
                        agents_open: false,
                        is_sending: false,
                        send_count: 1,
                        at: [20.0, 20.0],
                        width: field_width([480.0, 320.0]),
                        side: FieldSide::Below,
                    },
                    &field_actions,
                    &k,
                );
                el().size(480.0, 320.0)
                    .child(field_host("keep-host", [480.0, 320.0], false, Some(f)))
            })
        }

        let mut app = App::new(&[register]);
        app[&STATE].words = TextEdit::new("Tighter heading");
        let mut rt = Runtime::new(app, view, (480.0, 320.0), Env::new(false, 1.0));
        rt.core_mut().reduced_motion = true;
        rt.frame(0.0);
        rt.settle_all();
        rt.frame(1.0 / 60.0);

        assert!(
            rt.elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("page-field-add"))
        );
        assert!(
            rt.elements()
                .iter()
                .all(|el| el.key.as_deref() != Some("page-field-send"))
        );
        assert!(
            rt.elements()
                .iter()
                .all(|el| el.key.as_deref() != Some("page-field-agent"))
        );

        let words_rect = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("keep-words"))
            .expect("keep words")
            .rect;
        rt.pointer_down(words_rect[0] + 10.0, words_rect[1] + 10.0);
        rt.pointer_up(words_rect[0] + 10.0, words_rect[1] + 10.0);
        rt.frame(1.0 / 60.0);
        rt.key(KeyEvent {
            key: Key::Enter,
            mods: Mods::NONE,
        });
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state[&STATE].added, 1);
        assert_eq!(rt.state[&STATE].sent, 0);
    }
}

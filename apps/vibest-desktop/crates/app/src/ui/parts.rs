//! The pieces the pages share, drawn as herdr-app's vibest layout draws them (shared/tokens.ts, icon-button.ts,
//! card.ts, mark-tile.ts, tool-tile.ts).

use gpui_kit::assets::IconName;
use gpui_kit::component::empty::{Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyMediaVariant, EmptyTitle};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{Icon, h_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Div, ElementId, FontWeight, Hsla, InteractiveElement, IntoElement, MouseButton, ParentElement,
    SharedString, Stateful, StatefulInteractiveElement, Styled, Svg, WindowControlArea, black, div, px, svg, white,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::mark::project_mark;
use vibest_state::model::{AgentStatus, status_label_of, status_tone};

pub use crate::style::color;
use crate::style::{CHROME_ICON, CONTROL_INSET_X, EDGE, HIT_BOX, META, RADIUS, ROW_HEIGHT, hex, palette};

/// A pane's header row, level with the traffic lights.
pub const BAR_HEIGHT: f32 = 34.;
/// Room above a pane's header so it sits level with the sidebar's.
pub const BAR_PAD: f32 = 6.;

/// Blank title-bar room: drags the window, and a double click zooms it as the system title bar would.
pub fn drag_area() -> Div {
    div()
        .h_full()
        .window_control_area(WindowControlArea::Drag)
        .on_mouse_down(MouseButton::Left, |event, window, cx| {
            cx.stop_propagation();
            match event.click_count {
                2 => window.titlebar_double_click(),
                _ => window.start_window_move(),
            }
        })
}

/// A rounded pane on the chrome.
pub fn pane(cx: &App) -> Div {
    let p = palette(cx);
    gpui_kit::component::v_flex()
        .h_full()
        .min_w_0()
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.background))
        .overflow_hidden()
}

/// A pane's header row.
pub fn bar(_cx: &App) -> Div {
    h_flex()
        .flex_none()
        .h(px(BAR_HEIGHT + BAR_PAD))
        .pt(px(BAR_PAD))
        .px(px(EDGE))
        .gap(px(4.))
        .items_center()
}

pub fn id(name: impl Into<String>) -> ElementId {
    ElementId::Name(name.into().into())
}

pub fn icon(name: IconName, size: f32, tone: Hsla) -> Svg {
    svg().path(name.path()).size(px(size)).flex_none().text_color(tone)
}

/// A tooltip with this text.
pub fn tip(el: Stateful<Div>, text: impl Into<SharedString>) -> Stateful<Div> {
    let text = text.into();
    el.tooltip(move |window, cx| Tooltip::new(text.clone()).build(window, cx))
}

/// A 24 px square button with a 16 px icon; `on` shows it pressed.
pub fn icon_button(name: impl Into<String>, glyph: IconName, label: &str, on: bool, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let (hover, foreground) = (color(p.hover), color(p.foreground));
    let button = div()
        .id(id(name))
        .size(px(HIT_BOX))
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(RADIUS))
        .when(on, |el| el.bg(color(p.selected)))
        .text_color(if on { foreground } else { color(p.muted) })
        .hover(move |s| s.bg(hover).text_color(foreground))
        .cursor_pointer()
        .child(
            svg()
                .path(glyph.path())
                .size(px(CHROME_ICON))
                .flex_none()
                .text_color(if on { foreground } else { color(p.muted) }),
        );
    tip(button, label.to_string())
}

/// A small outlined button (card.ts actionPill); a primary one is solid ink on paper.
pub fn pill(
    name: impl Into<String>,
    label: impl Into<SharedString>,
    primary: bool,
    disabled: bool,
    cx: &App,
) -> Stateful<Div> {
    let p = palette(cx);
    let solid = primary && !disabled;
    let selected = color(p.selected);
    div()
        .id(id(name))
        .flex()
        .flex_none()
        .h(px(ROW_HEIGHT + 4.))
        .px(px(CONTROL_INSET_X + 4.))
        .items_center()
        .justify_center()
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(if solid { p.solid } else { p.border }))
        .bg(color(if solid { p.solid } else { p.background }))
        .text_size(px(META + 1.))
        .text_color(color(match (disabled, primary) {
            (true, _) => p.dim,
            (false, true) => p.solid_foreground,
            (false, false) => p.foreground,
        }))
        .when(!disabled, |el| {
            el.cursor_pointer()
                .when(!primary, |el| el.hover(move |s| s.bg(selected)))
        })
        .child(label.into())
}

/// A project's app icon: its letters in white on its colour, as a glossy rounded square.
pub fn tile(label: &str, size: f32) -> impl IntoElement {
    let mark = project_mark(label);
    let radius = (size * 0.28).round();
    h_flex()
        .relative()
        .size(px(size))
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(px(radius))
        .bg(hex(mark.color))
        .border_1()
        .border_color(black().opacity(0.12))
        .text_size(px(size * 0.5))
        .font_weight(FontWeight::BOLD)
        .text_color(white())
        .child(mark.text)
        .child(
            div()
                .absolute()
                .top_0()
                .left_0()
                .right_0()
                .h(px(size / 2.))
                .rounded_t(px(radius - 1.))
                .bg(white().opacity(0.18)),
        )
}

/// A harness's tile fill (tool-tile.ts); harnesses without one share the agent grey.
fn harness_fill(harness: &str) -> &'static str {
    match harness {
        "claude" => "#d97757",
        "antigravity" | "agy" => "#3186ff",
        "gemini" => "#4893fc",
        "amp" => "#f34e3f",
        "kimi" => "#1783ff",
        "kiro" => "#9046ff",
        "crush" => "#ff388b",
        "shell" => "#1f1f1f",
        "codex" | "grok" | "pi" | "opencode" | "goose" | "copilot" | "cursor" | "qoder" => "#000000",
        _ => "#64748b",
    }
}

/// A session's harness as a small tile with its initial, and its status as a dot on the corner.
pub fn harness_tile(harness: &str, size: f32, badge: Option<Hsla>, ring: Hsla) -> impl IntoElement {
    let radius = (size * 0.28).round();
    let initial: String = harness
        .chars()
        .next()
        .map(|c| c.to_uppercase().collect())
        .unwrap_or_default();
    div()
        .relative()
        .size(px(size))
        .flex_none()
        .child(
            h_flex()
                .size_full()
                .items_center()
                .justify_center()
                .rounded(px(radius))
                .bg(hex(harness_fill(harness)))
                .border_1()
                .border_color(black().opacity(0.12))
                .text_size(px(size * 0.55))
                .font_weight(FontWeight::BOLD)
                .text_color(white())
                .child(initial),
        )
        .when_some(badge, |el, badge| {
            el.child(
                div()
                    .absolute()
                    .right(px(-3.))
                    .bottom(px(-3.))
                    .size(px(10.))
                    .rounded_full()
                    .bg(badge)
                    .border_2()
                    .border_color(ring),
            )
        })
}

/// The colour a status is drawn in (STATUS_TONE).
pub fn tone(status: AgentStatus, cx: &App) -> Hsla {
    let p = palette(cx);
    color(match status_tone(status) {
        "working" => p.working,
        "blocked" => p.blocked,
        "done" => p.done,
        "idle" => p.idle,
        _ => p.unknown,
    })
}

/// A status word such as Done, in its colour; nothing for a status that shows none.
pub fn status_word(status: AgentStatus, cx: &App) -> Option<AnyElement> {
    let label = status_label_of(status)?;
    Some(
        div()
            .flex_none()
            .text_size(px(META + 1.))
            .text_color(tone(status, cx))
            .child(label)
            .into_any_element(),
    )
}

/// The status a project group shows in the sidebar.
pub fn group_status(group: &ProjectGroup) -> AgentStatus {
    vibest_state::model::project_status(&group.sessions, 0)
}

pub fn empty_state(glyph: IconName, title: impl Into<SharedString>, description: Option<&'static str>) -> AnyElement {
    let mut header = EmptyHeader::new()
        .media(
            EmptyMedia::new()
                .with_variant(EmptyMediaVariant::Icon)
                .child(Icon::new(glyph)),
        )
        .title(EmptyTitle::new().child(title.into()));
    if let Some(description) = description {
        header = header.description(EmptyDescription::new().child(description));
    }
    Empty::new().header(header).into_any_element()
}

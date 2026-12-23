//! The pieces the pages share, drawn as herdr-app's vibest layout draws them (shared/tokens.ts, icon-button.ts,
//! card.ts, mark-tile.ts, tool-tile.ts).

use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{Icon, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;

use gpui_kit::{
    AnyElement, App, Bounds, Context, Div, ElementId, FontWeight, Hsla, InteractiveElement, IntoElement, MouseButton,
    ParentElement, Pixels, ScrollHandle, SharedString, Size, Stateful, StatefulInteractiveElement, Styled, Window,
    WindowControlArea, black, div, img, px, svg, white,
};
use vibest_api::types::{EnvironmentInfoKind, IssueStatus};
use vibest_state::groups::ProjectGroup;
use vibest_state::mark::project_mark;
use vibest_state::model::{AgentStatus, Watched, machine_kind, status_label_of, status_tone};
use vibest_state::panel_tabs::{TabSize, TabStrip, panel_tab_size, panel_tab_strip};

use crate::assets::{self, harness_icon_path};
pub use crate::style::color;
use crate::style::{
    BAR_HEIGHT, BAR_PAD, BODY, CARD_INSET_X, CARD_INSET_Y, CHROME_ICON, CONTROL_INSET_X, EDGE, HIT_BOX, INLINE_GAP,
    INLINE_ICON, META, PANEL_INSET, RADIUS, ROW_HEIGHT, TITLE, hex, palette,
};
use crate::theme::Palette;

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

/// A pane's header row. All of it drags the window, but for the controls on it, which keep the press to themselves.
pub fn bar() -> Div {
    drag_area()
        .flex()
        .flex_none()
        .items_center()
        .h(px(BAR_HEIGHT))
        .pt(px(BAR_PAD))
        .px(px(EDGE))
        .gap(px(4.))
        .text_size(px(BODY))
}

/// A tab's look (tokens.ts cardTab): a card while it is selected.
pub fn card_tab(tab: Stateful<Div>, on: bool, p: &Palette) -> Stateful<Div> {
    let (hover, foreground) = (color(p.hover), color(p.foreground));
    tab.rounded(px(RADIUS))
        .when(on, |el| {
            el.bg(color(p.selected))
                .border_1()
                .border_color(color(p.border))
                .text_color(foreground)
        })
        .when(!on, |el| {
            el.text_color(color(p.muted))
                .hover(move |s| s.bg(hover).text_color(foreground))
        })
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
}

pub fn id(name: impl Into<String>) -> ElementId {
    ElementId::Name(name.into().into())
}

/// An icon by the name the layout gives it (icon-button.ts icon): a mod's svg file, or herdr-app's icon of that name. It
/// takes the colour of the text around it.
pub fn icon(name: &str, size: f32) -> Icon {
    let path = match name.ends_with(".svg") {
        true => name.to_string(),
        false => format!("mods/workspace-chrome/{name}.svg"),
    };
    debug_assert!(assets::icon(&path).is_some(), "no icon {path}");
    Icon::empty().path(path).size(px(size)).flex_none()
}

/// A machine's icon, by the kind of machine it says it is (machine-icons.ts).
pub fn machine_icon(state: &Watched, environment_id: &str) -> Icon {
    let name = match machine_kind(state, environment_id) {
        EnvironmentInfoKind::Server => "server",
        EnvironmentInfoKind::Desktop => "monitor",
        EnvironmentInfoKind::Linux => "mods/vibest-sidebar/machine-linux.svg",
        EnvironmentInfoKind::Cloud => "mods/vibest-sidebar/machine-cloud.svg",
        EnvironmentInfoKind::Laptop => "mods/vibest-sidebar/machine-laptop.svg",
        EnvironmentInfoKind::MacMini => "mods/vibest-sidebar/machine-mac-mini.svg",
        EnvironmentInfoKind::MacStudio => "mods/vibest-sidebar/machine-mac-studio.svg",
    };
    icon(name, INLINE_ICON)
}

/// A tooltip with this text.
pub fn tip(el: Stateful<Div>, text: impl Into<SharedString>) -> Stateful<Div> {
    let text = text.into();
    el.tooltip(move |window, cx| Tooltip::new(text.clone()).build(window, cx))
}

/// A 24 px square button with a 16 px icon; `on` shows it pressed.
pub fn icon_button(name: impl Into<String>, glyph: &str, label: &str, on: bool, cx: &App) -> Stateful<Div> {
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
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .child(icon(glyph, CHROME_ICON));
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
        .h(px(ROW_HEIGHT))
        .px(px(CONTROL_INSET_X))
        .items_center()
        .justify_center()
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(if solid { p.solid } else { p.border }))
        .bg(color(if solid { p.solid } else { p.background }))
        .text_size(px(META))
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

/// A project's app icon (mark-tile.ts appTile): its favicon on white when the project folder has one on this
/// machine, else its letters in white on its colour.
pub fn tile(label: &str, favicon: Option<&Path>, size: f32) -> impl IntoElement {
    match favicon {
        Some(path) => app_tile(
            size,
            white(),
            img(path.to_path_buf())
                .size(px(size - 2.))
                .rounded(px((size * 0.28).round() - 1.)),
        ),
        None => {
            let mark = project_mark(label);
            app_tile(
                size,
                hex(mark.color),
                div()
                    .text_size(px(META))
                    .font_weight(FontWeight::BOLD)
                    .text_color(white())
                    .child(mark.text),
            )
        }
    }
}

/// Where a project's favicon is in its folder on this machine (project-mark.ts FAVICONS), if it has one.
pub fn favicon_of(group: &ProjectGroup) -> Option<PathBuf> {
    let folder = group.members.iter().find(|m| m.place.label.is_none())?;
    let folder = Path::new(&folder.project.project.directory);
    FAVICONS
        .iter()
        .map(|file| folder.join(file))
        .find(|path| path.is_file())
}

const FAVICONS: [&str; 22] = [
    "favicon.svg",
    "favicon.ico",
    "favicon.png",
    "public/favicon.svg",
    "public/favicon.ico",
    "public/favicon.png",
    "app/favicon.ico",
    "app/favicon.png",
    "app/icon.svg",
    "app/icon.png",
    "app/icon.ico",
    "src/favicon.ico",
    "src/favicon.svg",
    "src/app/favicon.ico",
    "src/app/icon.svg",
    "src/app/icon.png",
    "assets/icon.svg",
    "assets/icon.png",
    "assets/logo.svg",
    "assets/logo.png",
    ".idea/icon.svg",
    "web/favicon.png",
];

/// A harness's tile fill (tool-tile.ts FILLS); harnesses without one share the agent grey.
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

/// An app-icon tile (tool-tile.ts tile): a glossy rounded square of one colour with its content.
fn app_tile(size: f32, fill: Hsla, content: impl IntoElement) -> Div {
    let radius = (size * 0.28).round();
    h_flex()
        .relative()
        .size(px(size))
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(px(radius))
        .bg(fill)
        .border_1()
        .border_color(black().opacity(0.12))
        .shadow_xs()
        .child(content)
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

/// A session's harness as herdr-app draws it: its icon in white on the harness colour, and its status as a dot on
/// the corner.
pub fn harness_tile(harness: &str, size: f32, badge: Option<Hsla>, ring: Hsla) -> impl IntoElement {
    let glyph = match harness {
        "shell" => hex("#4ade80"),
        _ => white(),
    };
    div()
        .relative()
        .size(px(size))
        .flex_none()
        .child(app_tile(
            size,
            hex(harness_fill(harness)),
            svg()
                .path(harness_icon_path(harness))
                .size(px((size * 0.6).round()))
                .text_color(glyph),
        ))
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

/// A harness's name (harness-visual.ts).
pub fn harness_label(harness: &str) -> &str {
    match harness {
        "agy" | "antigravity" => "Antigravity",
        "claude" => "Claude Code",
        "codex" => "Codex",
        "grok" => "Grok",
        "pi" => "Pi",
        "opencode" => "OpenCode",
        "gemini" => "Gemini",
        "amp" => "Amp",
        "goose" => "Goose",
        "kimi" => "Kimi",
        _ => harness,
    }
}

/// A list or a row of tabs that keeps one item in view: it scrolls there when the item changes, and when its own room
/// does.
pub struct Reveal {
    pub scroll: ScrollHandle,
    /// Its height, or a row's width, as the last frame drew it; endless before the first.
    room: Rc<Cell<f32>>,
    shown: Option<(String, f32)>,
    /// The place this frame scrolls to.
    to: Option<usize>,
}

impl Default for Reveal {
    fn default() -> Self {
        Self {
            scroll: ScrollHandle::new(),
            room: Rc::new(Cell::new(f32::INFINITY)),
            shown: None,
            to: None,
        }
    }
}

impl Reveal {
    /// How a row of the panel's tabs scrolls in this frame.
    pub fn strip(&self, count: usize) -> (TabSize, TabStrip) {
        let (room, offset) = (self.room.get(), -f32::from(self.scroll.offset().x));
        (panel_tab_size(room), panel_tab_strip(room, count, offset, self.to))
    }

    /// Keeps the item with this key, at this place in the list, in view.
    pub fn show(&mut self, item: Option<(String, usize)>) {
        self.to = None;
        let Some((key, at)) = item else {
            self.shown = None;
            return;
        };
        let now = Some((format!("{at}:{key}"), self.room.get()));
        if self.shown != now {
            self.shown = now;
            self.to = Some(at);
            self.scroll.scroll_to_item(at);
        }
    }

    /// Learns the room of the element around the list, for ElementExt::on_prepaint; another one draws the window again.
    pub fn measure<T: 'static>(
        &self,
        side: fn(Size<Pixels>) -> Pixels,
        cx: &Context<T>,
    ) -> impl FnOnce(Bounds<Pixels>, &mut Window, &mut App) + use<T> {
        let (known, view) = (self.room.clone(), cx.entity());
        move |bounds, window, _| {
            let room = f32::from(side(bounds.size));
            if known.replace(room) != room {
                window.on_next_frame(move |_, cx| view.update(cx, |_, cx| cx.notify()));
            }
        }
    }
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
            .text_size(px(META))
            .text_color(tone(status, cx))
            .child(label)
            .into_any_element(),
    )
}

/// The status a project group shows in the sidebar.
pub fn group_status(group: &ProjectGroup) -> AgentStatus {
    vibest_state::model::project_status(&group.sessions, 0)
}

/// A page with nothing to show: what it is, and what to do about it (vibest-start, home).
pub fn empty_state(title: &'static str, description: impl Into<SharedString>, cx: &App) -> AnyElement {
    let p = palette(cx);
    v_flex()
        .size_full()
        .items_center()
        .justify_center()
        .gap(px(INLINE_GAP))
        .child(
            div()
                .text_size(px(TITLE))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.foreground))
                .child(title),
        )
        .child(
            div()
                .text_size(px(META))
                .text_color(color(p.muted))
                .child(description.into()),
        )
        .into_any_element()
}

pub fn section_label(text: &str, tone: Hsla) -> impl IntoElement {
    h_flex()
        .h(px(ROW_HEIGHT))
        .px(px(CARD_INSET_X))
        .text_size(px(META))
        .font_weight(FontWeight::MEDIUM)
        .text_color(tone)
        .child(text.to_string())
}

/// A surface that stands out from its pane (tokens.ts raisedSurface).
pub fn raised<E: Styled>(el: E, p: &Palette) -> E {
    el.rounded(px(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.selected))
}

pub fn card(name: impl Into<String>, p: &Palette) -> Stateful<Div> {
    raised(v_flex().id(id(name)), p)
        .flex_none()
        .px(px(CARD_INSET_X))
        .py(px(CARD_INSET_Y))
}

/// What a button or a tag on a hovered surface turns to under the pointer (tokens.ts hoverFill).
pub fn hover_fill(p: &Palette) -> Hsla {
    color(p.border).alpha(128. / 255.)
}

/// An issue status's icon in its colour (panel-parts.ts statusIcon).
pub fn status_icon(status: IssueStatus, size: f32, p: &Palette) -> Icon {
    let tone = match status {
        IssueStatus::Backlog => p.issue_backlog,
        IssueStatus::Todo => p.issue_todo,
        IssueStatus::InProgress => p.issue_in_progress,
        IssueStatus::InReview => p.issue_in_review,
        IssueStatus::Blocked => p.issue_blocked,
        IssueStatus::Done => p.issue_done,
        IssueStatus::Canceled => p.issue_canceled,
    };
    icon(&format!("mods/vibest-agents/status-{status}.svg"), size).text_color(color(tone))
}

pub const ISSUES_NOT_LOADED: &str = "Couldn't load issues";

/// What a tab of the panel says when it has nothing to show (panel-parts.ts paneText).
pub fn pane_text(text: &'static str, p: &Palette) -> Div {
    div()
        .p(px(PANEL_INSET))
        .text_size(px(BODY))
        .text_color(color(p.muted))
        .child(text)
}

pub fn small(text: impl Into<String>, p: &Palette) -> Div {
    div().text_size(px(META)).text_color(color(p.muted)).child(text.into())
}

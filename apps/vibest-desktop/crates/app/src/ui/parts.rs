//! The pieces the pages share, drawn as herdr-app's vibest layout draws them (shared/tokens.ts, icon-button.ts,
//! card.ts, mark-tile.ts, tool-tile.ts).

use std::cell::Cell;
use std::f32::consts::TAU;
use std::path::Path;
use std::rc::Rc;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::base::motion::transition;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{Icon, Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, App, AppContext as _, Bounds, BoxShadow, Context, Div, ElementId, Empty,
    FontWeight, Hsla, InteractiveElement, IntoElement, MouseButton, ParentElement, Pixels, RenderOnce, ScrollHandle,
    SharedString, Size, Stateful, StatefulInteractiveElement, Styled, Window, WindowControlArea, div, img, percentage,
    px, white,
};
use vibest_api::types::{EnvironmentInfoKind, IssueStatus};
use vibest_state::file_meta::{FileVisualKind, file_visual};
use vibest_state::groups::ProjectGroup;
use vibest_state::mark::project_mark;
use vibest_state::model::{AgentStatus, Session, status_label_of, status_tone};
use vibest_state::panel_tabs::{PANEL_TAB_GAP, PanelTabSize, PanelTabStrip, panel_tab_size, panel_tab_strip};

use crate::assets;
use crate::icons::{self, Face, Tile, row_of};
use crate::motion;
use crate::store::Store;
pub use crate::style::color;
use crate::style::{
    BAR_HEIGHT, BAR_PAD, BODY, CARD_INSET_X, CARD_INSET_Y, CHROME_ICON, CONTROL_INSET_X, EDGE, GAP, HIT_BOX,
    INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, PANEL_INSET, RADIUS, RADIUS_SMALL, ROW_HEIGHT, TAB_HEIGHT, TITLE,
    hex, palette, scaled, themed,
};
use crate::theme::Palette;

const BACK_WIDTH: f32 = 180.;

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
        .rounded(scaled(RADIUS))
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
        .h(scaled(BAR_HEIGHT))
        .pt(scaled(BAR_PAD))
        .px(scaled(EDGE))
        .gap(scaled(4.))
        .text_size(scaled(BODY))
}

/// The room between two panes. A drag on it carries `edge`, for the listener that resizes them.
pub fn divider<T: 'static>(name: &'static str, edge: T) -> impl IntoElement {
    div()
        .id(name)
        .flex_none()
        .w(scaled(GAP))
        .h_full()
        .cursor_col_resize()
        .on_drag(edge, |_, _, _, cx| cx.new(|_| Empty))
        .test_support()
}

/// A tab's look (tokens.ts cardTab): a card while it is selected.
pub fn card_tab<E: IntoElement + InteractiveElement + Styled>(tab: E, on: bool, p: &Palette) -> E {
    tab_text(tab, on, p).when(on, |tab| tab_card(tab, p))
}

/// The card behind the selected tab of a row, which slides there from the one before.
#[derive(IntoElement)]
pub struct TabMark {
    pub name: &'static str,
    /// The row of another project shows its own tab at once.
    pub project: String,
    pub at: Option<usize>,
    pub width: f32,
}

impl RenderOnce for TabMark {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let mark = div().absolute();
        let Some(at) = self.at else {
            return mark.into_any_element();
        };
        let name = format!("{}-{}", self.name, self.project);
        let at = transition(name, at as f32, motion::glide(motion::MEDIUM), window, cx);
        tab_card(mark, palette(cx))
            .id(self.name)
            .top_0()
            .left(scaled(at * (self.width + PANEL_TAB_GAP)))
            .w(scaled(self.width))
            .h(scaled(TAB_HEIGHT))
            .test_support()
            .into_any_element()
    }
}

/// The card behind the selected tab.
fn tab_card<E: Styled>(el: E, p: &Palette) -> E {
    el.rounded(scaled(RADIUS))
        .bg(color(p.selected))
        .border_1()
        .border_color(color(p.border))
}

/// A tab without its card, which a row draws itself when it moves from tab to tab.
pub fn tab_text<E: IntoElement + InteractiveElement + Styled>(tab: E, on: bool, p: &Palette) -> E {
    let (hover, foreground) = (color(p.hover), color(p.foreground));
    let ring = BoxShadow::new(px(0.), px(0.), color(p.accent))
        .spread_radius(px(2.))
        .inset();
    tab.rounded(scaled(RADIUS))
        .focus_visible(move |s| s.shadow(vec![ring]))
        .text_color(if on { foreground } else { color(p.muted) })
        // GPUI only notices that the pointer leaves an element with a hover style, so the selected tab has one too.
        .hover(move |s| match on {
            true => s,
            false => s.bg(hover).text_color(foreground),
        })
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        // The menu of a tab gives the keyboard back to where it was.
        .on_mouse_down(MouseButton::Right, |_, window, _| window.prevent_default())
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
    Icon::empty().path(path).size(scaled(size)).flex_none()
}

/// A machine's icon, by its kind (machine-icons.ts).
pub fn machine_icon(store: &Store, environment_id: &str) -> Icon {
    let name = match store.machine_kind(environment_id) {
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

/// A tooltip with this text, which stays away while a menu is open.
pub fn tip<E: StatefulInteractiveElement>(el: E, text: impl Into<SharedString>) -> E {
    let text = text.into();
    el.tooltip(move |window, cx| {
        let in_menu = window
            .context_stack()
            .iter()
            .any(|context| context.contains("PopupMenu"));
        match in_menu {
            true => cx.new(|_| Empty).into(),
            false => Tooltip::new(text.clone()).build(window, cx),
        }
    })
}

/// A 24 px square button with a 16 px icon; `on` shows it pressed.
pub fn icon_button(name: impl Into<String>, glyph: &str, label: &str, on: bool, cx: &App) -> Stateful<Div> {
    glyph_button(name, icon(glyph, CHROME_ICON), label, on, cx)
}

/// The same button, around something that is drawn in the place of an icon.
pub fn glyph_button(
    name: impl Into<String>,
    glyph: impl IntoElement,
    label: &str,
    on: bool,
    cx: &App,
) -> Stateful<Div> {
    let p = palette(cx);
    let (hover, foreground) = (color(p.hover), color(p.foreground));
    let button = div()
        .id(id(name))
        .size(scaled(HIT_BOX))
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(scaled(RADIUS))
        .when(on, |el| el.bg(color(p.selected)))
        .text_color(if on { foreground } else { color(p.muted) })
        .hover(move |s| s.bg(hover).text_color(foreground))
        .cursor_pointer()
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .child(glyph);
    tip(button, label.to_string())
}

/// In the bar over a helper's terminal: the way back to the agent that started it.
pub fn back_button(name: impl Into<String>, starter: &Session, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let (hover, foreground) = (color(p.hover), color(p.foreground));
    let title = &starter.session.title;
    let button = h_flex()
        .id(id(name))
        .flex_initial()
        .min_w(scaled(HIT_BOX))
        .max_w(scaled(BACK_WIDTH))
        .h(scaled(HIT_BOX))
        .px(scaled(INLINE_GAP_TIGHT))
        .gap(scaled(INLINE_GAP_TIGHT))
        .rounded(scaled(RADIUS))
        .text_size(scaled(META))
        .text_color(color(p.muted))
        .hover(move |s| s.bg(hover).text_color(foreground))
        .cursor_pointer()
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .child(icon("chevron-left", INLINE_ICON))
        .child(div().min_w_0().truncate().child(title.clone()));
    tip(button, format!("Back to {title}"))
}

/// An icon button that opens a menu, with Kit's `dropdown_menu`.
pub fn menu_button(name: impl Into<String>, glyph: &str, label: &'static str) -> Button {
    Button::new(id(name))
        .ghost()
        .small()
        .icon(icon(glyph, CHROME_ICON))
        .tooltip(label)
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
        .h(scaled(ROW_HEIGHT))
        .px(scaled(CONTROL_INSET_X))
        .items_center()
        .justify_center()
        .rounded(scaled(RADIUS))
        .border_1()
        .border_color(color(if solid { p.solid } else { p.border }))
        .bg(color(if solid { p.solid } else { p.background }))
        .text_size(scaled(META))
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
                .size(scaled(size - 2.))
                .rounded(scaled(size * icons::RADIUS - 1.)),
        ),
        None => {
            let mark = project_mark(label);
            icons::card(Face::Letters(mark.text.into(), hex(mark.color)), size, 1.)
        }
    }
}

/// An app-icon tile: the card of crate::icons in one colour, with its content.
fn app_tile(size: f32, fill: Hsla, content: impl IntoElement) -> Div {
    icons::card(Face::Plain(fill), size, 1.).child(content)
}

/// A session's harness as its app icon, and its status as a dot on the corner.
pub fn harness_tile(harness: &str, size: f32, badge: Option<Hsla>, ring: Hsla) -> impl IntoElement {
    Tile {
        app: row_of(harness),
        size,
        badge,
        ring,
    }
}

/// A harness's name.
pub fn harness_label(harness: &str) -> &str {
    match row_of(harness).name {
        "Agent" => harness,
        name => name,
    }
}

/// The chevron of a fold, which turns as the fold opens.
#[derive(IntoElement)]
pub struct Chevron {
    pub open: bool,
}

impl RenderOnce for Chevron {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let turn = if self.open { 0.25 } else { 0. };
        let turn = transition("chevron", turn, motion::glide(motion::BASE), window, cx);
        icon("chevron-right", INLINE_ICON)
            .rotate(percentage(turn))
            .text_color(color(palette(cx).dim))
    }
}

/// A list or a row of tabs that keeps one item in view: it scrolls there when the item changes, and when its own room
/// does.
pub struct Reveal {
    pub scroll: ScrollHandle,
    /// How many elements stand before the first item.
    lead: usize,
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
            lead: 0,
            room: Rc::new(Cell::new(f32::INFINITY)),
            shown: None,
            to: None,
        }
    }
}

impl Reveal {
    /// One for a list that draws this many elements before its first item.
    pub fn after(lead: usize) -> Self {
        Self {
            lead,
            ..Self::default()
        }
    }

    /// How a row of the panel's tabs scrolls in this frame, in points at this zoom.
    pub fn strip(&self, count: usize, zoom: f32) -> (PanelTabSize, PanelTabStrip) {
        let room = self.room.get() / zoom;
        let offset = -f32::from(self.scroll.offset().x) / zoom;
        (
            panel_tab_size(room),
            panel_tab_strip(room, count, offset, self.to, None),
        )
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
            self.scroll.scroll_to_item(self.lead + at);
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

/// Beside what works: nine dots and a wave that runs through them. They stand still with "Reduce motion".
pub fn working_mark(p: &Palette) -> impl IntoElement + use<> {
    let tone = color(p.working);
    let dot = move |at: f32, place: usize| {
        let wave = ((at - place as f32 / 5.) * TAU).cos();
        div().size(scaled(2.)).rounded_full().bg(tone.opacity(0.6 + 0.4 * wave))
    };
    v_flex().flex_none().gap(scaled(1.)).with_animation(
        "working",
        Animation::new(motion::SPINNER_TURN).repeat_synced().with_steps(12),
        move |mark, at| {
            mark.children((0..3).map(|row| {
                h_flex()
                    .gap(scaled(1.))
                    .children((0..3).map(|column| dot(at, row + column)))
            }))
        },
    )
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

/// A status word such as Done, in its colour, with the moving mark before Working; nothing for a status that shows none.
pub fn status_word(status: AgentStatus, cx: &App) -> Option<AnyElement> {
    let label = status_label_of(status)?;
    Some(
        h_flex()
            .flex_none()
            .gap(scaled(INLINE_GAP_TIGHT))
            .text_size(scaled(META))
            .text_color(tone(status, cx))
            .when(status == AgentStatus::Working, |word| {
                word.child(working_mark(palette(cx)))
            })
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
        .gap(scaled(INLINE_GAP))
        .child(
            div()
                .text_size(scaled(TITLE))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.foreground))
                .child(title),
        )
        .child(
            div()
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child(description.into()),
        )
        .into_any_element()
}

pub fn section_label(text: &str, tone: Hsla) -> impl IntoElement {
    h_flex()
        .h(scaled(ROW_HEIGHT))
        .px(scaled(CARD_INSET_X))
        .text_size(scaled(META))
        .font_weight(FontWeight::MEDIUM)
        .text_color(tone)
        .child(text.to_string())
}

/// A surface that stands out from its pane (tokens.ts raisedSurface).
pub fn raised<E: Styled>(el: E, p: &Palette) -> E {
    el.rounded(scaled(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.selected))
}

pub fn card(name: impl Into<String>, p: &Palette) -> Stateful<Div> {
    raised(v_flex().id(id(name)), p)
        .flex_none()
        .px(scaled(CARD_INSET_X))
        .py(scaled(CARD_INSET_Y))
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

const FILE_ICON: &str = "mods/files/file.svg";

/// A file's kind in the room of an icon: its letters, or a sign for a picture and for settings.
pub fn file_glyph(path: &str, p: &Palette) -> AnyElement {
    let visual = file_visual(path);
    if visual.kind == FileVisualKind::File {
        return icon(FILE_ICON, INLINE_ICON)
            .text_color(color(p.muted))
            .into_any_element();
    }
    let mark = match visual.badge {
        Some("CFG") => "≡",
        Some(badge) => badge,
        None => "▧",
    };
    h_flex()
        .w(scaled(INLINE_ICON))
        .flex_none()
        .justify_center()
        .text_size(scaled(META))
        .font_weight(FontWeight::MEDIUM)
        .text_color(themed(visual.color, p))
        .child(mark)
        .into_any_element()
}

/// A file's kind as a small label on its colour; a `compact` one fits a row.
pub fn file_badge(path: &str, compact: bool, p: &Palette) -> AnyElement {
    let visual = file_visual(path);
    let tone = themed(visual.color, p);
    let (width, height) = if compact { (26., 18.) } else { (28., 20.) };
    let badge = h_flex().h(scaled(height)).flex_none().justify_center();
    if visual.kind == FileVisualKind::File {
        return badge
            .w(scaled(width))
            .child(icon(FILE_ICON, INLINE_ICON).text_color(tone))
            .into_any_element();
    }
    badge
        .min_w(scaled(width))
        .px(scaled(3.))
        .rounded(scaled(RADIUS_SMALL))
        .bg(tone.alpha(31. / 255.))
        .text_size(scaled(META))
        .font_weight(FontWeight::BOLD)
        .text_color(tone)
        .child(visual.badge.unwrap_or("IMG"))
        .into_any_element()
}

/// What a tab of the panel says when it has nothing to show (panel-parts.ts paneText).
pub fn pane_text(text: &'static str, p: &Palette) -> Div {
    div()
        .p(scaled(PANEL_INSET))
        .text_size(scaled(BODY))
        .text_color(color(p.muted))
        .child(text)
}

pub fn small(text: impl Into<String>, p: &Palette) -> Div {
    div()
        .text_size(scaled(META))
        .text_color(color(p.muted))
        .child(text.into())
}

//! From the present client, apps/vibest-desktop/crates/app/src/ui/parts.rs at 1761c6f50; changed: Rune's elements, and
//! its kit for the buttons. The project tiles are not here, nor the rows of tabs.
//!
//! The pieces the pages share.

use std::f32::consts::FRAC_PI_2;

use rune::text::advance;
use rune::{Align, Chrome, Color, Cursor, Cx, Cycle, El, Icon, LiveRegion, TextStyle, Tx, col, el, icon, row, text};
use rune_kit::{
    Badge, Button, ButtonSkin, ButtonVariant, ControlSize, Field, IconButton, IconButtonVariant, Kit, MenuItem,
    SegmentedControl, SegmentedMetrics,
};
use vibest_api::types::{EnvironmentInfoKind, IssueStatus};
use vibest_kernel::App;
use vibest_state::file_meta::{FileVisual, FileVisualKind, file_visual};
use vibest_state::focus::issue_label;
use vibest_state::model::{AgentStatus, ThemeColor, status_label_of};
use vibest_state::panel_tabs::file_name;
use vibest_state::workflow::StepState;

use crate::icons;
use crate::look::tint;
use crate::motion;
use crate::prose::selectable;
use crate::style::{
    ALERT_PADDING_X, ALERT_PADDING_Y, ALERT_ROUNDED, BADGE_HEIGHT, BADGE_ICON, BADGE_PADDING, BADGE_TYPOGRAPHY,
    BAR_PAD, BORDER_FOCUS, BORDER_LINE, BORDER_PANE, BUTTON_ICON_SM_SIZE, CHAT_BUBBLE_PADDING_X, CHAT_BUBBLE_PADDING_Y,
    CHAT_BUBBLE_ROUNDED, CHAT_BUBBLE_TAIL, EDGE, GAP, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_PADDING,
    LIST_ROW_ROUNDED, OPACITY_ALERT_BORDER, OPACITY_ALERT_DEFAULT_DARK, OPACITY_ALERT_FILL, OPACITY_BUBBLE_INCOMING,
    OPACITY_BUBBLE_OWN, OPACITY_DISABLED, OPACITY_SIDEBAR_ACTIVE_DARK, OPACITY_SIDEBAR_GROUP_LIGHT,
    OPACITY_SIDEBAR_HOVER_LIGHT, PANE_GAP, PANE_ROUNDED, PANEL_CARD_PADDING, PANEL_CARD_ROUNDED,
    SEGMENTED_CONTROL_FORM_ITEM_HEIGHT, SEGMENTED_CONTROL_FORM_ITEM_PADDING, SEGMENTED_CONTROL_ITEM_TYPOGRAPHY,
    SEGMENTED_CONTROL_PADDING, SEGMENTED_CONTROL_ROUNDED, SIDEBAR_MENU_BUTTON_HEIGHT, SIDEBAR_MENU_BUTTON_PADDING,
    SIDEBAR_MENU_BUTTON_ROUNDED, SIDEBAR_MENU_SUB_BUTTON_HEIGHT, SIDEBAR_MENU_SUB_BUTTON_PADDING,
    SIDEBAR_MENU_SUB_BUTTON_ROUNDED, SIZE_BAR, SIZE_ICON, SIZE_ICON_SM, SPACING_3, SPACING_4, TEXT_BASE_SEMIBOLD,
    TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM, shadow_pane, shadow_row,
};
use crate::theme::Palette;

/// Hubs, projects and the sessions within them share a row.
pub fn sidebar_row(k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let row = list_row(false, &p)
        .focusable(true)
        .h(SIDEBAR_MENU_BUTTON_HEIGHT)
        .px(SIDEBAR_MENU_BUTTON_PADDING)
        .radius(SIDEBAR_MENU_BUTTON_ROUNDED)
        .cursor(Cursor::Pointer);
    if k.dark {
        row.press_fill(p.selected)
    } else {
        row.hover_fill(p.background.alpha(OPACITY_SIDEBAR_HOVER_LIGHT))
            .press_fill(p.background)
    }
}

/// A session row inside an open project group in the sidebar.
pub fn sidebar_sub_row(k: &Kit) -> El {
    sidebar_row(k)
        .h(SIDEBAR_MENU_SUB_BUTTON_HEIGHT)
        .px(SIDEBAR_MENU_SUB_BUTTON_PADDING)
        .radius(SIDEBAR_MENU_SUB_BUTTON_ROUNDED)
}

/// The name on the current row.
pub fn sidebar_selected_ink(k: &Kit) -> Color {
    if k.dark {
        k.ext::<Palette>().foreground
    } else {
        Color::BLACK
    }
}

/// White with a shadow in the light, a stronger fill in the dark. It looks the same with the pointer on it.
pub fn sidebar_selected(line: El, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    if k.dark {
        let fill = p.accent.alpha(OPACITY_SIDEBAR_ACTIVE_DARK);
        line.fill(fill).hover_fill(fill)
    } else {
        let s = shadow_row();
        line.fill(p.background)
            .hover_fill(p.background)
            .shadow(s.y, s.blur, s.color)
    }
}

/// The fill of an open project group: a low-opacity black over the sidebar in the light (#E9E9E9 on #F4F4F4), and the
/// dark surface tint in the dark.
pub fn sidebar_group_fill(k: &Kit) -> Color {
    if k.dark {
        k.ext::<Palette>().accent
    } else {
        Color::BLACK.alpha(OPACITY_SIDEBAR_GROUP_LIGHT)
    }
}

/// Between two traffic lights.
pub const LIGHTS_GAP: f32 = Chrome::TRAFFIC_PITCH - Chrome::TRAFFIC_LIGHT;

/// A rounded pane on the chrome.
pub fn pane(k: &Kit, contents: El) -> El {
    let p = k.ext::<Palette>();
    let shadow = shadow_pane();
    // Clip only the contents: the outline and shadow fall outside the face.
    col()
        .h_full()
        .min_w(0.0)
        .fill(p.background)
        .radius(PANE_ROUNDED)
        .outline(BORDER_PANE, 0., p.pane_border)
        .shadow(shadow.y, shadow.blur, shadow.color)
        .child(contents.w_full().h_full().min_w(0.).clip_rounded(PANE_ROUNDED))
}

/// A rounded pane sized to its contents rather than filling the height around it.
pub fn auto_pane(k: &Kit, contents: El) -> El {
    let p = k.ext::<Palette>();
    let shadow = shadow_pane();
    col()
        .w_full()
        .min_w(0.0)
        .min_h(0.0)
        .fill(p.background)
        .radius(PANE_ROUNDED)
        .outline(BORDER_PANE, 0., p.pane_border)
        .shadow(shadow.y, shadow.blur, shadow.color)
        .child(
            contents
                .w_full()
                .shrink()
                .min_w(0.0)
                .min_h(0.0)
                .clip_rounded(PANE_ROUNDED),
        )
}

/// A bar at the top of a pane or sheet, padded with `EDGE` at its sides for a button. When it starts at its own left
/// edge (not past the sidebar toggle) with a bare icon or bare text instead, [`Bar::bare`] widens the left edge to
/// match how far centring puts that item from the top.
pub struct Bar {
    row: El,
    at_edge: bool,
}

impl Bar {
    /// A bar at the top of a sheet, without window drag.
    pub fn sheet() -> Self {
        let row = row()
            .w_full()
            .h(SIZE_BAR)
            .py(BAR_PAD)
            .px(EDGE)
            .gap(INLINE_GAP_TIGHT)
            .center_y();
        Self { row, at_edge: true }
    }

    /// A bar at the top of a pane. It moves the window, and a double press on it zooms the window.
    pub fn pane() -> Self {
        Self {
            row: Self::sheet().row.window_drag(),
            at_edge: true,
        }
    }

    /// Leaves room on the left for the traffic lights and the button that hides the sidebar.
    pub fn beside_toggle(self, cx: &Cx<App>) -> Self {
        Self {
            row: self.row.pl(beside_toggle(cx)),
            at_edge: false,
        }
    }

    /// Widens the right side, such as to clear the button that hides the panel.
    pub fn pr(self, pad: f32) -> Self {
        Self {
            row: self.row.pr(pad),
            at_edge: self.at_edge,
        }
    }

    /// Starts the bar without a button box: an item of `height` stands as far from the left as centring puts it from
    /// the top, unless the bar already stands past the sidebar toggle.
    pub fn bare(self, height: f32) -> El {
        match self.at_edge {
            true => self.row.pl(bar_lead(height)),
            false => self.row,
        }
    }

    /// Uses the bar with `EDGE` on the left, for one that starts with a button or tab box.
    pub fn into_el(self) -> El {
        self.row
    }
}

/// The row at the top of a pane. It moves the window, and a double press on it zooms the window.
pub fn bar() -> El {
    Bar::pane().into_el()
}

/// Left inset of a bar that starts without a button box, matching how far centring puts `height` from the top.
pub fn bar_lead(height: f32) -> f32 {
    (SIZE_BAR - height) / 2.0
}

/// What a menu says in place of its rows, such as that they are being read. It is a row too, which does nothing: in a menu
/// without one the arrows and Enter are dead, also once its rows are there.
pub fn menu_note(words: &str) -> MenuItem {
    MenuItem::new(words).key("menu-note").wrap(true).aria_disabled(true)
}

/// The key of the sidebar, which can float over the page.
pub const DRAWER: &str = "sidebar-drawer";

/// Whether the pointer is on the sidebar, on the button that stands over it or on a project's card, which hangs on it. A
/// press there is none on the page below.
pub fn is_on_sidebar(tx: &Tx) -> bool {
    [DRAWER, "toggle-sidebar", "project-card-card"]
        .iter()
        .any(|key| tx.is_hovered(key))
}

/// The room between two panes, which a drag moves. There is no line in it.
pub fn divider(key: &'static str) -> El {
    el().key(key).w(GAP).h_full().cursor(Cursor::ResizeColumn)
}

/// On both sides of the button that hides the sidebar: to the last traffic light, and to what stands after it.
const TOGGLE_GAP: f32 = SPACING_3;

/// How far from its pane's edge the button that hides the sidebar stands, clear of the traffic lights.
pub fn beside_lights(cx: &Cx<App>) -> f32 {
    // They keep their size and their place whatever the zoom is, which Rune has divided by, and are not there in full
    // screen.
    (cx.titlebar_inset() + TOGGLE_GAP - PANE_GAP).max(EDGE)
}

/// How far from its pane's edge what stands after that button begins.
pub fn beside_toggle(cx: &Cx<App>) -> f32 {
    beside_lights(cx) + BUTTON_ICON_SM_SIZE + TOGGLE_GAP
}

/// The skin of a button of Rune's kit, which fades each kind that is off in its own way, with the one that ours have. A
/// button takes one skin: what gives it another begins with this one.
pub fn faded(skin: ButtonSkin) -> ButtonSkin {
    ButtonSkin {
        disabled_opacity: OPACITY_DISABLED,
        ..skin
    }
}

/// A square button with an icon in it; `on` shows it pressed.
pub fn icon_button(glyph: &'static Icon, label: &str, on: bool) -> IconButton {
    IconButton::new(glyph)
        .variant(IconButtonVariant::GhostMuted)
        .help(label)
        .pressed(on)
        .skin_with(faded)
}

/// A smaller square icon button that sits inline inside a card, field, or find bar.
pub fn inline_icon_button(glyph: &'static Icon, label: &str, on: bool) -> IconButton {
    icon_button(glyph, label, on).control_size(ControlSize::Small)
}

/// A small button beside other things: an outline, or solid ink on paper for the one that is meant to be pressed.
pub fn pill(label: impl Into<String>, primary: bool) -> Button {
    let button = Button::new(label);
    if primary {
        solid(button)
    } else {
        button.skin_with(faded)
    }
}

/// Two to four short words that exclude each other.
pub fn segmented(control: SegmentedControl, k: &Kit) -> El {
    let mut k = k.clone();
    k.ty.ui = SEGMENTED_CONTROL_ITEM_TYPOGRAPHY;
    control.build(&k)
}

/// A segmented control inside a form or dialog, taller than one in a bar.
pub fn segmented_form(control: SegmentedControl, k: &Kit) -> El {
    let mut k = k.clone();
    k.ty.ui = SEGMENTED_CONTROL_ITEM_TYPOGRAPHY;
    k.metrics.segmented = Some(SegmentedMetrics {
        height: SEGMENTED_CONTROL_FORM_ITEM_HEIGHT + 2.0 * SEGMENTED_CONTROL_PADDING,
        padding_x: SEGMENTED_CONTROL_FORM_ITEM_PADDING,
        radius: SEGMENTED_CONTROL_ROUNDED,
        inset: SEGMENTED_CONTROL_PADDING,
        gap: SEGMENTED_CONTROL_PADDING,
    });
    control.build(&k)
}

/// Stands on the button that has an agent do something, until the agent did it.
pub const ASKED: &str = "The agent is at it…";

/// Makes a button solid ink on paper.
pub fn solid(button: Button) -> Button {
    button.variant(ButtonVariant::Contrast).skin_with(|skin| ButtonSkin {
        sheen: None,
        shadows: vec![],
        ..faded(skin)
    })
}

/// Makes a button the one that ends or deletes something.
pub fn danger(button: Button, k: &Kit) -> Button {
    let p = k.ext::<Palette>();
    let (fill, ink) = (p.destructive, Color::WHITE);
    button
        .variant(ButtonVariant::Contrast)
        .skin_with(move |skin| ButtonSkin {
            fill,
            ink,
            icon: ink,
            sheen: None,
            shadows: vec![],
            ..faded(skin)
        })
}

/// The place of an icon before words, in its middle: the words begin on one line, whatever the size of the icon.
pub fn icon_place(sign: El) -> El {
    row().w(SIZE_ICON).center().child(sign)
}

/// The chevron of a fold, which turns as the fold opens.
pub fn chevron(open: bool, p: &Palette) -> El {
    icon(&icons::CHEVRON_RIGHT, SIZE_ICON_SM)
        .color(p.muted_foreground)
        .rotate(if open { FRAC_PI_2 } else { 0.0 })
        .rotate_motion(motion::glide(motion::BASE))
}

/// A machine's icon, by its kind.
pub fn machine_icon(kind: EnvironmentInfoKind) -> &'static Icon {
    match kind {
        EnvironmentInfoKind::Server => &icons::SERVER,
        EnvironmentInfoKind::Desktop => &icons::MONITOR,
        EnvironmentInfoKind::Linux => &icons::MACHINE_LINUX,
        EnvironmentInfoKind::Cloud => &icons::MACHINE_CLOUD,
        EnvironmentInfoKind::Laptop => &icons::MACHINE_LAPTOP,
        EnvironmentInfoKind::MacMini => &icons::MACHINE_MAC_MINI,
        EnvironmentInfoKind::MacStudio => &icons::MACHINE_MAC_STUDIO,
    }
}

const TURN: f32 = 1.2;
const STEPS_A_SECOND: f32 = 10.0;
const WAVE: &[(f32, f32)] = &[(0.0, 1.0), (0.25, 0.6), (0.5, 0.2), (0.75, 0.6), (1.0, 1.0)];

/// Beside what works: nine dots and a wave that runs through them. They stand still with "Reduce motion".
/// Each is an element of its own: macOS itself moves a `.dot_cycle(..)`, with every picture of the display.
pub fn working_mark(p: &Palette) -> El {
    working_mark_in(p.working)
}

/// The working mark in `ink`: on a button that of its words, as the colour of what works is hard to see there.
pub fn working_mark_in(ink: Color) -> El {
    let dot = |row: u8, column: u8| {
        el().absolute(3.0 * f32::from(column), 3.0 * f32::from(row))
            .size(2.0, 2.0)
            .radius(1.0)
            .fill(ink)
            .cycle(Cycle {
                period: TURN,
                phase: f32::from(row + column) / 5.0,
                stops: WAVE,
                still: 0.6,
                fps: STEPS_A_SECOND,
            })
            // Rune moves it without drawing the window only when no screen reader is told of it.
            .a11y_hidden()
    };
    el().size(8.0, 8.0).children((0..9).map(|n| dot(n / 3, n % 3)))
}

/// The colour a status word is drawn in.
pub fn tone(status: AgentStatus, p: &Palette) -> Color {
    match status {
        AgentStatus::Working => p.working,
        AgentStatus::Blocked => p.blocked,
        AgentStatus::Error => p.destructive_foreground,
        AgentStatus::Done => p.done,
        AgentStatus::Idle => p.idle,
        AgentStatus::Unknown => p.unknown,
    }
}

/// The colour of a status icon or dot: brighter than status words.
pub fn status_mark_tone(status: AgentStatus, p: &Palette) -> Color {
    match status {
        AgentStatus::Working => p.working,
        AgentStatus::Blocked => p.warning,
        AgentStatus::Error => p.destructive,
        AgentStatus::Done => p.success,
        AgentStatus::Idle => p.idle,
        AgentStatus::Unknown => p.unknown,
    }
}

/// A status word such as Done, in its colour, with the moving mark before Working; nothing for a status that shows none.
pub fn status_word(status: AgentStatus, p: &Palette) -> Option<El> {
    let label = status_label_of(status)?;
    let mark = (status == AgentStatus::Working).then(|| working_mark(p));
    Some(
        row()
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .children(mark)
            .child(text(label).font(TEXT_XS).color(tone(status, p))),
    )
}

/// A step stands as its agent does, or as only a step can.
pub fn step_mark(state: StepState, p: &Palette) -> El {
    let glyph = match state {
        StepState::Working => return icon_place(working_mark(p)),
        StepState::Done => &icons::CIRCLE_CHECK,
        StepState::Failed => &icons::STATUS_CANCELED,
        StepState::NeedsYou => &icons::ATTENTION,
        StepState::Stopped => &icons::MINUS,
        StepState::Waiting | StepState::Away => &icons::STATUS_TODO,
    };
    icon_place(icon(glyph, SIZE_ICON_SM).color(step_mark_tone(state, p)))
}

fn step_mark_tone(state: StepState, p: &Palette) -> Color {
    match state.agent() {
        Some(status) => status_mark_tone(status, p),
        None if state == StepState::Failed => p.destructive,
        None => p.muted_foreground,
    }
}

pub fn step_tone(state: StepState, p: &Palette) -> Color {
    match state.agent() {
        Some(status) => tone(status, p),
        None if state == StepState::Failed => p.destructive_foreground,
        None => p.muted_foreground,
    }
}

/// A field and under it what explains it. The kit draws that on lines of 11, too tight for more than one.
pub fn hinted(field: Field, control: El, hint: &str, k: &Kit) -> El {
    let words = text(hint).font(TEXT_XS).color(k.ext::<Palette>().muted_foreground);
    let words = words.wrap().w_full().key("hint").a11y_hidden();
    field.control(control).build(k).description(hint).child(words)
}

/// A field and under it what is wrong with it, for which the kit has lines of 11 too. A screen reader says it as it
/// appears, and again with the control.
pub fn refused(field: Field, control: El, why: &str, k: &Kit) -> El {
    let words = text(why).font(TEXT_XS).color(k.ext::<Palette>().destructive_foreground);
    let words = words.wrap().w_full().key("error").live_region(LiveRegion::Assertive);
    let control = control.append_control_description(why);
    field.control(control).build(k).child(words)
}

/// A page with nothing to show: what it is, and what to do about it.
pub fn empty_state(title: &str, description: &str, p: &Palette) -> El {
    let words = |words: &str| text(words).wrap_anywhere().w_full().align(Align::Center);
    col()
        .key("empty-state")
        .w_full()
        .h_full()
        .center()
        .gap(INLINE_GAP)
        .px(SPACING_4)
        .children([
            words(title).font(TEXT_BASE_SEMIBOLD).color(p.foreground),
            selectable(words(description).font(TEXT_SM).color(p.muted_foreground)),
        ])
}

/// The heading of a group in a list: `muted_foreground`, or the colour of the state that it says.
pub fn section_label(label: &str, tone: Color) -> El {
    row()
        .h(LIST_ROW_HEIGHT)
        .px(LIST_ROW_PADDING)
        .center_y()
        .selection_enabled(false)
        .child(text(label).font(TEXT_XS_MEDIUM).color(tone).truncate())
}

/// The name of a group that is counted, and how many it has.
pub fn counted_label(label: &str, count: &str, p: &Palette) -> El {
    row()
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .child(text(label).font(TEXT_XS_MEDIUM).color(p.muted_foreground))
        .child(text(count).font(TEXT_XS).color(p.muted_foreground))
}

/// A surface that stands out from its pane.
pub fn raised(el: El, p: &Palette) -> El {
    el.radius(PANEL_CARD_ROUNDED).border(BORDER_LINE, p.border).fill(p.card)
}

pub fn card(p: &Palette) -> El {
    raised(col(), p).padding(PANEL_CARD_PADDING)
}

/// A chat message bubble: borderless, softly filled from `foreground`, with one tighter corner on the sender's side.
pub fn chat_bubble(el: El, is_own: bool, p: &Palette) -> El {
    let (fill, corners) = match is_own {
        true => (
            p.foreground.alpha(OPACITY_BUBBLE_OWN),
            [
                CHAT_BUBBLE_ROUNDED,
                CHAT_BUBBLE_TAIL,
                CHAT_BUBBLE_ROUNDED,
                CHAT_BUBBLE_ROUNDED,
            ],
        ),
        false => (
            p.foreground.alpha(OPACITY_BUBBLE_INCOMING),
            [
                CHAT_BUBBLE_TAIL,
                CHAT_BUBBLE_ROUNDED,
                CHAT_BUBBLE_ROUNDED,
                CHAT_BUBBLE_ROUNDED,
            ],
        ),
    };
    el.corners(corners)
        .px(CHAT_BUBBLE_PADDING_X)
        .py(CHAT_BUBBLE_PADDING_Y)
        .fill(fill)
}

/// Tone of an alert container.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AlertTone {
    Default,
    Warning,
    Error,
}

/// An alert surface without inner padding, for alerts whose sections supply their own padding.
pub fn alert_frame(el: El, tone: AlertTone, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let (border, fill) = match tone {
        AlertTone::Default => (
            p.border,
            if k.dark {
                p.input.alpha(p.input.a * OPACITY_ALERT_DEFAULT_DARK)
            } else {
                Color::TRANSPARENT
            },
        ),
        AlertTone::Warning => (
            p.warning.alpha(OPACITY_ALERT_BORDER),
            p.warning.alpha(OPACITY_ALERT_FILL),
        ),
        AlertTone::Error => (
            p.destructive.alpha(OPACITY_ALERT_BORDER),
            p.destructive.alpha(OPACITY_ALERT_FILL),
        ),
    };
    el.radius(ALERT_ROUNDED).border(BORDER_LINE, border).fill(fill)
}

/// An alert box for failures, warnings and notices.
pub fn alert(el: El, tone: AlertTone, k: &Kit) -> El {
    alert_frame(el, tone, k).px(ALERT_PADDING_X).py(ALERT_PADDING_Y)
}

/// A row of a list with the ring of the keyboard inside its edge. Rune draws none of its own in a list.
pub fn ringed(row: El, p: &Palette) -> El {
    row.focus_ring(BORDER_FOCUS, -BORDER_FOCUS, p.ring)
}

/// A line of a list, such as a heading or a note: a row without a ground.
pub fn list_line() -> El {
    row()
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(LIST_ROW_PADDING)
        .gap(INLINE_GAP)
        .center_y()
}

/// A row of a list, on the ground of what is open or of what is under the pointer.
pub fn list_row(is_on: bool, p: &Palette) -> El {
    let row = ringed(list_line(), p).radius(LIST_ROW_ROUNDED);
    match is_on {
        true => row.fill(p.selected),
        false => row.hover_fill(p.accent),
    }
}

/// A file's name, and its folder in what the name leaves.
pub fn file_words(path: &str, p: &Palette) -> [El; 2] {
    let (folder, _) = path.rsplit_once('/').unwrap_or_default();
    [
        text(file_name(path)).font(TEXT_SM).color(p.foreground).truncate(),
        text(folder)
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .truncate()
            .grow(1.0),
    ]
}

/// An issue status's icon in its colour.
pub fn status_icon(status: IssueStatus, size: f32, p: &Palette) -> El {
    let (glyph, tone) = status_look(status, p);
    icon(glyph, size).color(tone)
}

/// A word on a ground of its colour.
pub fn tinted(word: &str, tone: Color, k: &Kit) -> Badge {
    Badge::new(word)
        .colors(tone.alpha(tint(k.dark)), tone, None)
        .font(BADGE_TYPOGRAPHY)
}

/// The state of a thing: its icon and name on a ground of its colour.
pub fn badge(mark: El, label: &str, tone: Color, k: &Kit) -> El {
    tinted(label, tone, k).leading(mark).a11y_children(false).build(k)
}

/// The state of an issue.
pub fn issue_badge(status: IssueStatus, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let (glyph, tone) = status_look(status, &p);
    badge(icon(glyph, BADGE_ICON).color(tone), issue_label(status), tone, k)
}

fn status_look(status: IssueStatus, p: &Palette) -> (&'static Icon, Color) {
    match status {
        IssueStatus::Backlog => (&icons::STATUS_BACKLOG, p.issue_backlog),
        IssueStatus::Todo => (&icons::STATUS_TODO, p.issue_todo),
        IssueStatus::InProgress => (&icons::STATUS_IN_PROGRESS, p.issue_in_progress),
        IssueStatus::InReview => (&icons::STATUS_IN_REVIEW, p.issue_in_review),
        IssueStatus::Blocked => (&icons::STATUS_BLOCKED, p.issue_blocked),
        IssueStatus::Done => (&icons::STATUS_DONE, p.issue_done),
        IssueStatus::Canceled => (&icons::STATUS_CANCELED, p.issue_canceled),
    }
}

/// How wide these words are.
pub fn written(words: &str, style: TextStyle) -> f32 {
    advance(words, style).ceil()
}

/// A colour the shared state names, such as a file kind's.
pub fn themed(color: ThemeColor, p: &Palette) -> Color {
    match color {
        ThemeColor::Ansi1 => p.ansi[1],
        ThemeColor::Ansi2 => p.ansi[2],
        ThemeColor::Ansi3 => p.ansi[3],
        ThemeColor::Ansi4 => p.ansi[4],
        ThemeColor::Ansi5 => p.ansi[5],
        ThemeColor::Ansi6 => p.ansi[6],
        ThemeColor::Muted => p.muted_foreground,
    }
}

/// As wide as the letters of a Markdown file, the widest there are.
const FILE_MARK: f32 = 19.0;

/// A file's kind before its name: its letters, or a sign for a picture and for settings. It takes the place of an icon,
/// out of which the widest letters reach on both sides.
pub fn file_glyph(path: &str, p: &Palette) -> El {
    let visual = file_visual(path);
    let room = row().w(FILE_MARK).mx((SIZE_ICON - FILE_MARK) / 2.0).center();
    let color = themed(visual.color, p);
    room.child(match (visual.kind, visual.badge) {
        (FileVisualKind::File, _) => icon(&icons::FILE, SIZE_ICON_SM).color(p.muted_foreground),
        (_, None) => icon(&icons::IMAGE, SIZE_ICON_SM).color(color),
        (_, Some("CFG")) => icon(&icons::MENU, SIZE_ICON_SM).color(color),
        (_, Some(letters)) => text(letters).font(TEXT_XS_MEDIUM).color(color),
    })
}

/// How wide the badges of files are at least, so that the names after them begin in one line.
const FILE_BADGE: f32 = FILE_MARK + 2.0 * BADGE_PADDING;

/// A file's kind as a badge. A file of no known kind has its sign alone, with the same room.
pub fn file_badge(path: &str, k: &Kit) -> El {
    let badge = match kind(path, k) {
        Some(badge) => badge.build(k),
        None => {
            let tone = themed(file_visual(path).color, &k.ext::<Palette>());
            let sign = icon(&icons::FILE, SIZE_ICON_SM).color(tone);
            row().h(BADGE_HEIGHT).center().child(sign)
        }
    };
    badge.min_w(FILE_BADGE)
}

/// How wide that is.
pub fn file_badge_width(path: &str, k: &Kit) -> f32 {
    kind(path, k)
        .map_or(0.0, |badge| badge.measure_width(k))
        .max(FILE_BADGE)
}

fn kind(path: &str, k: &Kit) -> Option<Badge> {
    let visual = file_visual(path);
    let tone = themed(visual.color, &k.ext::<Palette>());
    letters(&visual).map(|letters| tinted(letters, tone, k))
}

fn letters(visual: &FileVisual) -> Option<&'static str> {
    (visual.kind != FileVisualKind::File).then(|| visual.badge.unwrap_or("IMG"))
}

/// The colour of why something could not be read. That its machine is away is no failure.
pub fn unread_tone(is_away: bool, p: &Palette) -> Color {
    if is_away {
        p.muted_foreground
    } else {
        p.destructive_foreground
    }
}

/// What a page of the panel says when it has nothing to show.
pub fn pane_text(words: &str, tone: Color) -> El {
    col()
        .px(SPACING_4)
        .pb(EDGE)
        .child(selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full()))
}

#[cfg(test)]
mod tests {
    use super::bar_lead;
    use crate::style::{BAR_PAD, BUTTON_ICON_SM_SIZE, BUTTON_ICON_XS_SIZE, EDGE, SIZE_TILE_SM, TAB_HEIGHT, TEXT_SM};

    #[test]
    fn bar_lead_matches_vertical_centring() {
        assert_eq!(bar_lead(TAB_HEIGHT), BAR_PAD);
        assert_eq!(bar_lead(BUTTON_ICON_SM_SIZE), BAR_PAD);
        assert_eq!(bar_lead(BUTTON_ICON_XS_SIZE), EDGE);
        assert_eq!(bar_lead(SIZE_TILE_SM), 11.0);
        assert_eq!(bar_lead(TEXT_SM.line_height), 10.0);
    }
}

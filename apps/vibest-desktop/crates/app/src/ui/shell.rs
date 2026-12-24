//! The window, laid out like the herdr-app vibest layout (apps/vibest-herdr-app-layout): a light sidebar on the left
//! and rounded panes on the chrome beside it. The page is Attention, Automation, the settings, or a project: its
//! conversation and its panel. The connection banner sits on top.

use std::sync::Arc;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::alert::Alert;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Action, AnyElement, AnyView, App, AppContext as _, Context, Div, DragMoveEvent, Entity, FocusHandle, Global,
    InteractiveElement, IntoElement, ModifiersChangedEvent, MouseButton, ParentElement, Pixels, Point, Render,
    StatefulInteractiveElement, Styled, Window, div, point, px,
};

use super::hub::attention::Attention;
use super::hub::automation::Automation;
use super::overlay::{Opens, go_to, palette, shortcuts, switcher};
use super::panel::{Panel, PanelTabs};
use super::parts::{bar, color, divider, empty_state, icon_button, pane};
use super::settings;
use super::sidebar::Sidebar;
use super::widths::{Widths, share_out};
use super::workspace::Workspace;
use crate::live::{Problem, Snapshot};
use crate::store::{Page, PanelMode, Store};
use crate::style::{self, BODY, CARD_BORDER, EDGE, GAP, HIT_BOX, LIGHTS_INSET, LIGHTS_LEFT, LIGHTS_TOP, scaled, zoom};
use crate::terminal::view::{link_key_changed, next_frame};
use crate::{alerts, glass, keys, motion, terminals};

/// Starts vibest (`$SHELL -lic 'vibest server start'`) and wakes the connection loop.
pub type Start = Arc<dyn Fn() + Send + Sync>;

/// Where main.rs puts AppKit's traffic lights: the sidebar's header, or with the sidebar hidden the page's first bar,
/// leaves room for them.
pub const TRAFFIC_LIGHTS: Point<Pixels> = point(px(LIGHTS_LEFT), px(LIGHTS_TOP));

/// What a drag on the sidebar's right edge carries.
struct SidebarEdge;

/// What a drag on the room between the conversation and the panel carries.
struct PanelEdge;

/// What the traffic lights and the button beside them need of the page in this frame: nothing while they stand over the
/// sidebar.
struct BesideLights {
    /// The lights' room, in pixels.
    lights: f32,
    /// How much of the button the page has: it covers the sidebar's as far.
    button: f32,
}

impl BesideLights {
    /// With the sidebar reaching so many pixels into the window.
    fn new(sidebar: f32, zoom: f32) -> Self {
        let lights = LIGHTS_INSET - sidebar;
        BesideLights {
            lights: lights.max(0.),
            button: (1. + lights / (HIT_BOX * zoom)).clamp(0., 1.),
        }
    }
}

impl Global for BesideLights {}

pub struct Shell {
    store: Entity<Store>,
    start: Start,
    /// What was shown when vibest was started from here; the next snapshot ends the wait.
    starting: Option<Arc<Snapshot>>,
    sidebar: Entity<Sidebar>,
    workspace: Entity<Workspace>,
    panel: Entity<Panel>,
    attention: Entity<Attention>,
    automation: Entity<Automation>,
    settings: Option<AnyView>,
    /// Has the keyboard while nothing in the window has it, so that the window's keys still arrive.
    focus: FocusHandle,
}

impl Shell {
    pub fn new(store: Entity<Store>, start: Start, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        store.update(cx, |store, cx| store.set_visible(window.is_visible(), cx));
        let seen = store.clone();
        window
            .observe_window_visibility(move |now, _, cx| {
                seen.update(cx, |store, cx| store.set_visible(now.is_visible(), cx));
            })
            .detach();
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        cx.on_focus_lost(window, |this, window, cx| this.focus.focus(window, cx))
            .detach();
        let panel_tabs = cx.new(|cx| PanelTabs::new(store.clone(), cx));
        alerts::follow(&store, window, cx);
        Self {
            sidebar: cx.new(|cx| Sidebar::new(store.clone(), cx)),
            workspace: cx.new(|cx| Workspace::new(store.clone(), panel_tabs.clone(), window, cx)),
            panel: cx.new(|cx| Panel::new(store.clone(), panel_tabs, cx)),
            attention: cx.new(|cx| Attention::new(store.clone(), cx)),
            automation: cx.new(|cx| Automation::new(store.clone(), cx)),
            settings: settings::VIEW.map(|view| view(store.clone(), window, cx)),
            store,
            start,
            starting: None,
            focus,
        }
    }

    fn start_vibest(&mut self, cx: &mut Context<Self>) {
        self.starting = Some(self.store.read(cx).snapshot().clone());
        (self.start)();
        cx.notify();
    }

    fn banner(&self, cx: &Context<Self>) -> Option<AnyElement> {
        let store = self.store.read(cx);
        let snapshot = store.snapshot();
        let element = match snapshot.problem.as_ref()? {
            Problem::NotRunning => h_flex()
                .gap_3()
                .child(
                    Alert::warning("not-running", "Start it to see your projects and agents.")
                        .title("vibest is not running")
                        .flex_1(),
                )
                .child(
                    Button::new("start-vibest")
                        .primary()
                        .label("Start vibest")
                        .loading(self.starting.as_ref().is_some_and(|shown| Arc::ptr_eq(shown, snapshot)))
                        .on_click(cx.listener(|this, _, _, cx| this.start_vibest(cx))),
                )
                .into_any_element(),
            Problem::Refused { message, action } => {
                let text = match action {
                    Some(action) => format!("{message} Run: {action}"),
                    None => message.clone(),
                };
                div()
                    .id("refused")
                    .child(Alert::error("refused-alert", text).title("vibest refused the connection"))
                    .test_support()
                    .into_any_element()
            }
        };
        // With the sidebar hidden the traffic lights stand over the banner.
        let banner = div()
            .pb(scaled(EDGE))
            .pl(px(cx.global::<BesideLights>().lights))
            .child(element);
        Some(banner.into_any_element())
    }

    /// The conversation's part of its room beside the panel; None for a page of one pane.
    fn share(&self, cx: &App) -> Option<f32> {
        let store = self.store.read(cx);
        let split = store.project().is_some() && store.panel_mode() == PanelMode::Split;
        split.then(|| store.main_share())
    }

    /// How the window's width is shared out in this frame, with so much of the sidebar open.
    fn widths(&self, sidebar: f32, share: Option<f32>, window: &Window, cx: &App) -> Widths {
        let at = |sidebar| share_out(width(window), sidebar, share);
        at(None).toward(&at(Some(self.store.read(cx).sidebar_width())), sidebar)
    }

    /// The page, which is `across` wide, with so much of the sidebar open.
    fn page(&self, across: f32, sidebar: f32, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let store = self.store.read(cx);
        let hub = match store.page() {
            Page::Attention => Some(self.attention.clone().into_any_element()),
            Page::Automation => Some(self.automation.clone().into_any_element()),
            Page::Settings => self.settings.clone().map(IntoElement::into_any_element),
            Page::Home | Page::Project(_) => None,
        };
        if let Some(hub) = hub {
            return hub;
        }
        if store.project().is_some() {
            return self.project(store.panel_mode(), across, sidebar, window, cx);
        }
        let empty = if !store.snapshot().state.note.is_empty() {
            div().into_any_element()
        } else if store.groups().is_empty() {
            empty_state(
                "No projects",
                "Add a project from a terminal: vibest project add <folder>",
                cx,
            )
        } else {
            empty_state(
                "Not found",
                "This page doesn't exist, or its project is not listed.",
                cx,
            )
        };
        pane(cx)
            .flex_1()
            .child(first_bar(&self.store, cx))
            .child(div().flex_1().flex().items_center().justify_center().child(empty))
            .into_any_element()
    }

    /// While a pane beside it moves, the conversation keeps the wider of its two widths: its terminal is resized once,
    /// and the pane covers what it takes, or uncovers what it gives back.
    fn project(
        &self,
        mode: PanelMode,
        across: f32,
        sidebar: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let store = self.store.read(cx);
        let (chosen, share) = (store.sidebar_width(), store.main_share());
        let name = format!("panel-{}", store.group().map_or("", |group| group.key.as_str()));
        let whole = width(window);
        let conversation = |shown: f32, panel: f32| {
            let stands = (sidebar >= 1.).then_some(chosen);
            let own = share_out(whole, stands, (panel >= 1.).then_some(share)).main;
            uncovered(
                shown,
                moving(sidebar) || moving(panel),
                room(own, self.workspace.clone()),
            )
        };
        let panes = match mode {
            PanelMode::Panel => vec![room(across, self.panel.clone())],
            PanelMode::Chat => vec![conversation(across, 0.)],
            PanelMode::Split | PanelMode::Hidden => {
                let open = motion::opened(name, mode == PanelMode::Split, window, cx);
                let beside = self.widths(sidebar, Some(share), window, cx).panel;
                let shown = open * (GAP + beside);
                let mut panes = vec![conversation(across - shown, open)];
                if open > 0. {
                    let panel = h_flex()
                        .h_full()
                        .child(divider("panel-edge", PanelEdge))
                        .child(room(beside, self.panel.clone()));
                    panes.push(uncovered(shown, moving(open), panel));
                }
                panes
            }
        };
        h_flex()
            .flex_1()
            .h_full()
            .min_w_0()
            .on_drag_move(cx.listener(|this, drag: &DragMoveEvent<PanelEdge>, window, cx| {
                let room = f32::from(drag.bounds.size.width) / zoom(window) - GAP;
                let main = f32::from(drag.event.position.x - drag.bounds.left()) / zoom(window);
                let store = this.store.read(cx);
                let sidebar = store.sidebar_open().then(|| store.sidebar_width());
                let shown = share_out(width(window), sidebar, Some(main / room));
                let share = shown.main / (shown.main + shown.panel);
                this.store.update(cx, |store, cx| store.set_main_share(share, cx));
            }))
            .children(panes)
            .into_any_element()
    }

    /// What the window's keys do. Those of a project are there while it is on screen, so that the lists of commands
    /// leave them out elsewhere.
    fn actions(&self, window: Div, cx: &App) -> Div {
        let store = &self.store;
        let window = window
            .on_action(Store::on::<keys::ToggleSidebar, _>(store, Store::toggle_sidebar))
            .on_action({
                let store = store.clone();
                move |select: &keys::SelectProject, _, cx| {
                    store.update(cx, |store, cx| {
                        let project = store.groups().get(select.0 - 1).map(|group| group.key.clone());
                        if let Some(project) = project {
                            store.open(Page::Project(project), cx);
                        }
                    });
                }
            })
            .on_action(|_: &keys::Minimize, window, _| window.minimize_window())
            .when(
                store.read(cx).groups().iter().any(|group| !group.tops.is_empty()),
                |window| agent_actions(window, store),
            )
            .when(settings::VIEW.is_some(), |window| {
                window.on_action(Store::on::<keys::OpenSettings, _>(store, |store, cx| {
                    store.open(Page::Settings, cx);
                }))
            })
            .when(store.read(cx).group().is_some(), |window| {
                project_actions(window, store, cx)
            });
        let window = opens::<keys::SwitchProject>(window, switcher::OPEN, store);
        let window = opens::<keys::SwitchProjectBack>(window, switcher::OPEN_BACK, store);
        let window = opens::<keys::OpenPalette>(window, palette::OPEN, store);
        let window = opens::<keys::OpenGoTo>(window, go_to::OPEN, store);
        opens::<keys::OpenShortcuts>(window, shortcuts::OPEN, store)
    }
}

/// Goes to a main session of any project.
fn agent_actions(window: Div, store: &Entity<Store>) -> Div {
    window
        .on_action(Store::on::<keys::NextAgent, _>(store, |store, cx| {
            store.step_agent(1, cx)
        }))
        .on_action(Store::on::<keys::PreviousAgent, _>(store, |store, cx| {
            store.step_agent(-1, cx)
        }))
        .on_action({
            let store = store.clone();
            move |select: &keys::SelectAgent, _, cx| {
                store.update(cx, |store, cx| store.show_agent(select.0 - 1, cx));
            }
        })
}

fn project_actions(window: Div, store: &Entity<Store>, cx: &App) -> Div {
    window
        .on_action(Store::on::<keys::TogglePanel, _>(store, |store, cx| {
            let mode = match store.panel_mode() {
                PanelMode::Hidden => PanelMode::Split,
                _ => PanelMode::Hidden,
            };
            store.set_panel_mode(mode, cx);
        }))
        .on_action(Store::on::<keys::NewSession, _>(store, |store, cx| {
            if let Some(project) = store.group().map(|group| group.key.clone()) {
                store.open_start(&project, None, cx);
            }
        }))
        .on_action({
            let store = store.clone();
            move |_: &keys::CloseTab, window, cx| terminals::close_shown(&store, window, cx)
        })
        .on_action(Store::on::<keys::NextTab, _>(store, |store, cx| store.step_tab(1, cx)))
        .on_action(Store::on::<keys::PreviousTab, _>(store, |store, cx| {
            store.step_tab(-1, cx)
        }))
        .when(store.read(cx).tab().is_some(), |window| {
            let renamed = store.clone();
            window
                .on_action(move |_: &keys::RenameTab, window, cx| terminals::rename_shown(&renamed, window, cx))
                .on_action({
                    let store = store.clone();
                    move |to: &keys::MoveTab, _, cx| store.update(cx, |store, cx| store.move_tab(to.0, cx))
                })
                .on_action(Store::on::<keys::PutTabAway, _>(store, |store, cx| {
                    let shown = store.group().zip(store.tab());
                    if let Some((project, tab)) = shown.map(|(group, tab)| (group.key.clone(), tab.key())) {
                        store.put_away(&project, &tab, cx);
                    }
                }))
        })
        .on_action({
            let store = store.clone();
            move |select: &keys::SelectTab, _, cx| {
                store.update(cx, |store, cx| {
                    let at = store.group().and_then(|group| {
                        let tab = store.tabs(&group.key).get(select.0 - 1)?;
                        Some((group.key.clone(), tab.key()))
                    });
                    if let Some((project, tab)) = at {
                        store.select_tab(&project, &tab, cx);
                    }
                });
            }
        })
}

/// The window's width in points.
fn width(window: &Window) -> f32 {
    f32::from(window.viewport_size().width) / zoom(window)
}

/// A pane's room, which its view fills.
fn room(width: f32, pane: impl IntoElement) -> Div {
    div().flex().flex_none().h_full().w(scaled(width)).child(pane)
}

/// So much of a pane as shows. One that stands is not cut at its edges.
fn uncovered(width: f32, moves: bool, pane: impl IntoElement) -> Div {
    room(width, pane).when(moves, |room| room.overflow_hidden())
}

/// Whether a pane that is open so far is on its way.
fn moving(open: f32) -> bool {
    open > 0. && open < 1.
}

/// Lets a key open an overlay, once that is built.
fn opens<A: Action>(window: Div, open: Opens, store: &Entity<Store>) -> Div {
    window.when_some(open, |el, open| {
        let store = store.clone();
        el.on_action(move |_: &A, window, cx| open(store.clone(), window, cx))
    })
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        next_frame();
        let store = self.store.read(cx);
        let (shown, chosen) = (store.sidebar_open(), store.sidebar_width());
        let open = motion::opened("sidebar", shown, window, cx);
        let wide = share_out(width(window), Some(chosen), self.share(cx)).sidebar;
        let reach = open * (wide + GAP);
        cx.set_global(BesideLights::new(reach * zoom(window), zoom(window)));
        // It stands still, as the traffic lights over it do, and the page covers and uncovers it.
        let sidebar = (open > 0.).then(|| {
            let sidebar = h_flex()
                .h_full()
                .child(room(wide, self.sidebar.clone()))
                .child(divider("sidebar-edge", SidebarEdge));
            uncovered(reach, moving(open), sidebar)
        });
        let across = self.widths(open, self.share(cx), window, cx).page();
        let page = room(across, self.page(across, open, window, cx));
        let banner = self.banner(cx);
        let window = h_flex()
            .relative()
            .size_full()
            .px(scaled(EDGE))
            .bg(glass::chrome(cx))
            .text_size(scaled(BODY))
            .text_color(color(style::palette(cx).foreground))
            .track_focus(&self.focus)
            // A click takes the keyboard only for what types: a field and a terminal ask for it themselves.
            .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
            .on_modifiers_changed(cx.listener(|this, held: &ModifiersChangedEvent, _, cx| {
                link_key_changed(cx);
                this.sidebar
                    .update(cx, |sidebar, cx| sidebar.control(held.modifiers.control, cx));
            }))
            .on_drag_move(cx.listener(|this, drag: &DragMoveEvent<SidebarEdge>, window, cx| {
                let wanted = f32::from(drag.event.position.x - drag.bounds.left()) / zoom(window) - EDGE;
                let shown = share_out(width(window), Some(wanted), this.share(cx));
                this.store
                    .update(cx, |store, cx| store.set_sidebar_width(shown.sidebar, cx));
            }));
        let window = self.actions(window, cx).children(sidebar).child(
            v_flex()
                .flex_1()
                .min_w_0()
                .h_full()
                .py(scaled(EDGE))
                .children(banner)
                .child(h_flex().id("page").flex_1().min_h_0().child(page).test_support()),
        );
        #[cfg(feature = "driver")]
        let window = window.child(traffic_lights());
        window
    }
}

/// The button that hides the sidebar, or shows it again.
pub fn sidebar_toggle(store: &Entity<Store>, glyph: &str, label: &str, cx: &App) -> impl IntoElement + use<> {
    icon_button("toggle-sidebar", glyph, label, false, cx)
        .on_click(Store::on(store, Store::toggle_sidebar))
        .test_support()
}

/// A page's first bar. With the sidebar hidden it has the button that shows it again, and leaves room for the traffic
/// lights, unless they stand over the banner above it.
pub fn bar_beside_lights(store: &Entity<Store>, inset: f32, glyph: &str, cx: &App) -> Div {
    let &BesideLights { lights, button } = cx.global();
    if button <= 0. {
        return bar();
    }
    let toggle = sidebar_toggle(store, glyph, "Show sidebar", cx);
    bar()
        .when(store.read(cx).snapshot().problem.is_none(), |bar| {
            bar.pl(px((lights + inset - LIGHTS_INSET).max(EDGE)))
        })
        .child(
            uncovered(button * HIT_BOX, moving(button), toggle)
                .h_auto()
                .justify_end(),
        )
}

/// The first bar of the conversation, a hub page and an empty page (sidebar-toggle.ts).
pub fn first_bar(store: &Entity<Store>, cx: &App) -> Div {
    let glyph = "mods/vibest-topbar/panel-left-open.svg";
    bar_beside_lights(store, LIGHTS_INSET - CARD_BORDER, glyph, cx)
}

/// The driver draws the window's own scene, which has no AppKit buttons, so its pictures get discs where AppKit draws
/// them: 12 px wide in the middle of a 14 px button.
#[cfg(feature = "driver")]
fn traffic_lights() -> impl IntoElement {
    h_flex()
        .absolute()
        .left(TRAFFIC_LIGHTS.x + px(1.))
        .top(TRAFFIC_LIGHTS.y + px(1.))
        .gap(px(8.))
        .children(["#ff5f57", "#febc2e", "#28c840"].map(|c| div().size(px(12.)).rounded_full().bg(style::hex(c))))
}

//! The bar above the terminal (herdr-app vibest-topbar/view.ts): the tabs of the project's sessions and terminals.

use gpui_kit::base::{self, ElementExt as _, Tab, TestSupportExt as _};
use gpui_kit::component::h_flex;
use gpui_kit::component::menu::{ContextMenuExt as _, DropdownMenu as _, PopupMenuItem};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, Entity, InteractiveElement, IntoElement, MouseButton, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, div, relative,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{environment_down, environment_place, shown_status, status_label_of};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::project_tabs::{TabEntry, session_tab_key};
use vibest_state::split_layout::terminal_of;

use crate::icons::{Card, Stack, program, row_of};
use crate::store::{PanelMode, Store, session_of};
use crate::style::{CONTROL_INSET_X, INLINE_ICON, META, RADIUS, RADIUS_SMALL, TAB_HEIGHT, palette, scaled};
use crate::ui::parts::{
    Reveal, TabMark, bar, card_tab, color, harness_label, icon, icon_button, id, machine_icon, menu_button, tab_text,
    tip, tone,
};
use crate::ui::shell::first_bar;
use crate::ui::workspace::{new_menu, tab_menu};
use crate::{keys, terminals};

const TAB_WIDTH: f32 = 152.;
const PROGRAM_TILE: f32 = 18.;
const CLOSE_BOX: f32 = 18.;
const CLOSE_ICON: f32 = 12.;
const DRAG_MIN_W: f32 = 24.;
/// The key of the start page's tab, which stands after the others.
const START: &str = "start";

pub struct Tabs {
    store: Entity<Store>,
    strip: Reveal,
    /// The key of the tab under the pointer.
    hovered: Option<String>,
}

impl Tabs {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            strip: Reveal::after(1),
            hovered: None,
        }
    }

    /// The tab on screen and its place in the row.
    fn selected(&self, cx: &App) -> Option<(String, usize)> {
        let store = self.store.read(cx);
        let tabs = store.tabs(&store.group()?.key);
        if store.start().is_some() {
            return Some((START.into(), tabs.len()));
        }
        let key = store.tab()?.key();
        let at = tabs.iter().position(|tab| tab.key() == key)?;
        Some((key, at))
    }

    fn close_button(&self, project: &str, key: &str, cx: &App) -> AnyElement {
        let (store, project, tab) = (self.store.clone(), project.to_string(), key.to_string());
        let close = move |_: &ClickEvent, window: &mut Window, cx: &mut App| {
            terminals::close(&store, &project, std::slice::from_ref(&tab), window, cx);
        };
        close_button(key, close, cx)
    }

    /// Changes the pane with the keyboard between its conversation and its terminal, when it has a conversation. Its
    /// tooltip says the key.
    fn views(&self, cx: &App) -> Option<impl IntoElement + use<>> {
        let store = self.store.read(cx);
        let (p, chat) = (palette(cx), store.shows_chat(&store.chat_pane()?));
        let view = |name: &str, label: &'static str, shows: bool| {
            card_tab(Tab::new(id(name)), chat == shows, p)
                .selected(chat == shows)
                .accessibility_label(label)
                .h(scaled(TAB_HEIGHT - 4.))
                .px(scaled(CONTROL_INSET_X))
                .text_size(scaled(META))
                .child(label)
                .on_click(Store::on(&self.store, move |store, cx| store.show_chat(shows, cx)))
        };
        let views = base::Tabs::new("chat-or-terminal")
            .flex()
            .flex_none()
            .items_center()
            .p(scaled(2.))
            .rounded(scaled(RADIUS))
            .bg(color(p.hover))
            .child(view("show-chat", "Chat", true))
            .child(view("show-terminal", "Terminal", false));
        let tooltip = |window: &mut Window, cx: &mut App| {
            let says = Tooltip::new("Show the chat or the terminal").action(&keys::ToggleChat, None);
            says.build(window, cx)
        };
        Some(div().id("chat-toggle").flex_none().tooltip(tooltip).child(views))
    }

    /// The tab of the start page, while that is on screen.
    fn start_tab(&self, cx: &App) -> AnyElement {
        let store = self.store.clone();
        tab_card(START, "New session", true, cx)
            .child(icon("plus", INLINE_ICON))
            .child(div().flex_1().min_w_0().truncate().child("New session"))
            .child(close_button(START, Store::on(&store, Store::close_start), cx))
            .context_menu(move |menu, _, _| {
                menu.item(PopupMenuItem::new("Close tab").on_click(Store::on(&store, Store::close_start)))
            })
            .into_any_element()
    }

    fn tab(&self, group: &ProjectGroup, tab: &TabEntry, active: bool, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let state = &self.store.read(cx).snapshot().state;
        let session = session_of(group, &tab.key());
        let environment_id = tab.environment_id();
        let label = environment_place(state, environment_id).label;
        let machine = label
            .as_ref()
            .map(|_| machine_icon(self.store.read(cx), environment_id));
        let down = environment_down(state, environment_id);
        let title = tab.label().to_string();
        let name = match session {
            Some(session) => format!("{} · {title}", harness_label(&session.session.harness)),
            None => title.clone(),
        };
        let name = match label.filter(|label| label != environment_id) {
            Some(label) => format!("{name} on {label}"),
            None => name,
        };
        let about = match &down {
            Some(why) => format!("{name}: {why}"),
            None => name,
        };
        let status = self.store.read(cx).session_in(group, tab).map(shown_status);
        let programs = Stack {
            cards: cards(self.store.read(cx), group, tab),
            size: PROGRAM_TILE,
            badge: status
                .filter(|status| status_label_of(*status).is_some())
                .map(|status| tone(status, cx)),
            ring: color(if active { p.selected } else { p.background }),
        };
        let menu = tab_menu::fill(&self.store, &group.key, tab);
        let (project, key) = (group.key.clone(), tab.key());
        let hovered = self.hovered.as_ref() == Some(&key);
        // A tab that can close says so under the pointer, and when it is selected, unless its machine stands there.
        let trailing = match machine {
            _ if tab.closable() && hovered => self.close_button(&project, &key, cx),
            Some(machine) => machine.into_any_element(),
            None if tab.closable() && active => self.close_button(&project, &key, cx),
            None => div().into_any_element(),
        };
        let under = key.clone();
        let el = tab_card(&key, &about, active, cx)
            .cursor_pointer()
            .when(down.is_some(), |tab| tab.opacity(0.6))
            .child(programs)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .when(down.is_some(), |el| el.text_color(color(p.dim)))
                    .child(title),
            )
            .child(
                h_flex()
                    .flex_none()
                    .size(scaled(CLOSE_BOX))
                    .justify_center()
                    .text_color(color(if active { p.muted } else { p.dim }))
                    .child(trailing),
            )
            .on_hover(cx.listener(move |this, hovered: &bool, _, cx| {
                match hovered {
                    true => this.hovered = Some(under.clone()),
                    false if this.hovered.as_ref() == Some(&under) => this.hovered = None,
                    false => return,
                }
                cx.notify();
            }))
            .on_click(Store::on(&self.store, move |store, cx| {
                store.select_tab(&project, &key, cx)
            }));
        tip(el, about).context_menu(menu).into_any_element()
    }
}

/// What runs in the panes of a tab, the one with the keyboard in front.
pub fn cards(store: &Store, group: &ProjectGroup, tab: &TabEntry) -> Vec<Card> {
    let row = |pane: &str| {
        if let Some(address) = terminal_of(pane) {
            let argv = store.terminals().and_then(|terminals| terminals.argv(address));
            return program(argv.unwrap_or_default());
        }
        let mut sessions = group.sessions.iter();
        let session = sessions.find(|session| session_tab_key(session.environment_id(), session.id()) == pane);
        row_of(session.map_or("", |session| session.session.harness.as_str()))
    };
    let layout = store.splits().of(&tab.key());
    layout
        .recent()
        .map(|pane| (pane.to_owned().into(), row(pane)))
        .collect()
}

/// The shape of a tab. Kit's Tabs lets the keyboard reach it: the arrows go along the row, Enter opens.
fn tab_card(key: &str, about: &str, active: bool, cx: &App) -> Tab {
    tab_text(Tab::new(id(format!("tab-{key}"))), active, palette(cx))
        .selected(active)
        .accessibility_label(about.to_string())
        .justify_start()
        .line_height(relative(1.5))
        .flex_none()
        .w(scaled(TAB_WIDTH))
        .h(scaled(TAB_HEIGHT))
        .pl(scaled(8.))
        .pr(scaled(4.))
        .gap(scaled(6.))
}

fn close_button(key: &str, close: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static, cx: &App) -> AnyElement {
    let p = palette(cx);
    let (hover, foreground) = (color(p.hover), color(p.foreground));
    let button = h_flex()
        .id(id(format!("close-tab-{key}")))
        .flex_none()
        .size(scaled(CLOSE_BOX))
        .justify_center()
        .rounded(scaled(RADIUS_SMALL))
        .text_color(color(p.dim))
        .hover(move |s| s.bg(hover).text_color(foreground))
        .child(icon("x", CLOSE_ICON))
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .on_click(move |event, window, cx| {
            cx.stop_propagation();
            close(event, window, cx);
        });
    tip(button, "Close tab").test_support().into_any_element()
}

impl Render for Tabs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let selected = self.selected(cx);
        self.strip.show(selected.clone());
        let store = self.store.read(cx);
        let tabs: Vec<AnyElement> = store
            .group()
            .into_iter()
            .flat_map(|group| store.tabs(&group.key).iter().map(move |tab| (group, tab)))
            .enumerate()
            .map(|(at, (group, tab))| {
                let active = selected.as_ref().is_some_and(|(_, selected)| *selected == at);
                self.tab(group, tab, active, cx)
            })
            .collect();
        let start = store.start().map(|_| self.start_tab(cx));
        let mark = store.group().map(|group| TabMark {
            name: "session-tab-mark",
            project: group.key.clone(),
            at: selected.map(|(_, at)| at),
            width: TAB_WIDTH,
        });
        let add = store.group().map(|group| {
            menu_button("new-session", "plus", "New session").dropdown_menu(new_menu::fill(&self.store, &group.key))
        });
        let show_panel = (store.panel_mode() == PanelMode::Hidden).then(|| {
            icon_button("show-panel", "panel-right", "Show panel", false, cx)
                .on_click(Store::on(&self.store, |store, cx| {
                    store.set_panel_mode(PanelMode::Split, cx);
                }))
                .test_support()
        });
        // Under the panel's tabs it is not the page's first bar.
        let bar = match store.panel_mode() {
            PanelMode::Chat => bar(),
            _ => first_bar(&self.store, cx),
        };
        bar.child(
            h_flex()
                .flex_initial()
                .min_w_0()
                .child(
                    base::Tabs::new("session-tabs")
                        .relative()
                        .flex()
                        .items_center()
                        .flex_initial()
                        .min_w_0()
                        .h(scaled(TAB_HEIGHT))
                        .gap(scaled(PANEL_TAB_GAP))
                        .overflow_x_scroll()
                        .track_scroll(&self.strip.scroll)
                        .children(mark)
                        .children(tabs)
                        .children(start),
                )
                .on_prepaint(self.strip.measure(|size| size.width, cx)),
        )
        .children(add)
        .child(div().flex_1().min_w(scaled(DRAG_MIN_W)))
        .children(self.views(cx))
        .children(show_panel)
    }
}

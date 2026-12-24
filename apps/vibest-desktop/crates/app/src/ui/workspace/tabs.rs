//! The bar above the terminal (herdr-app vibest-topbar/view.ts): the tabs of the project's sessions and terminals.

use std::cell::Cell;
use std::rc::Rc;

use gpui_kit::base::{self, ElementExt as _, Tab, TestSupportExt as _};
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::menu::{ContextMenuExt as _, DropdownMenu as _, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Sizable as _, h_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Bounds, ClickEvent, Context, DragMoveEvent, Empty, Entity, InteractiveElement,
    IntoElement, MouseButton, ParentElement, Pixels, Render, StatefulInteractiveElement, Styled, Window, div, relative,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{environment_down, environment_place, status_label_of};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::project_tabs::{TabEntry, out_of_sight};
use vibest_state::split_layout::terminal_of;

use crate::icons::{Card, Row, Stack, Tile, program, row_of};
use crate::store::{PanelMode, Store, session_of};
use crate::style::{CHROME_ICON, INLINE_ICON, RADIUS_SMALL, TAB_HEIGHT, palette, scaled, zoom};
use crate::terminals;
use crate::ui::parts::{
    Reveal, TabMark, back_button, bar, color, harness_label, icon, icon_button, id, machine_icon, menu_button,
    tab_text, tip, tone,
};
use crate::ui::shell::first_bar;
use crate::ui::workspace::{new_menu, tab_menu};

const TAB_WIDTH: f32 = 152.;
const PROGRAM_TILE: f32 = 18.;
const CLOSE_BOX: f32 = 18.;
const CLOSE_ICON: f32 = 12.;
const DRAG_MIN_W: f32 = 24.;
/// The key of the start page's tab, which stands after the others.
const START: &str = "start";

/// What a drag on a tab carries: its key.
struct DraggedTab(String);

pub struct Tabs {
    store: Entity<Store>,
    strip: Reveal,
    /// How many tabs the last frame left out of sight before and after what shows of the row.
    unseen: Rc<Cell<(usize, usize)>>,
    /// The key of the tab under the pointer.
    hovered: Option<String>,
}

impl Tabs {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            strip: Reveal::after(1),
            unseen: Rc::default(),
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

    /// Learns what of the row is out of sight, once it stands where this frame scrolled it.
    fn look(&self, tabs: usize, cx: &Context<Self>) -> impl FnOnce(Bounds<Pixels>, &mut Window, &mut App) + use<> {
        let measure = self.strip.measure(|size| size.width, cx);
        let (unseen, scroll, view) = (self.unseen.clone(), self.strip.scroll.clone(), cx.entity());
        move |bounds, window, cx| {
            let step = (TAB_WIDTH + PANEL_TAB_GAP) * zoom(window);
            let now = out_of_sight(tabs, step, bounds.size.width.into(), -f32::from(scroll.offset().x));
            measure(bounds, window, cx);
            if unseen.replace(now) != now {
                window.on_next_frame(move |_, cx| view.update(cx, |_, cx| cx.notify()));
            }
        }
    }

    /// Lists the tabs out of sight at one end of the row.
    fn unseen(&self, name: &'static str, group: &ProjectGroup, tabs: &[TabEntry]) -> Option<impl IntoElement + use<>> {
        let (label, tooltip) = match name {
            "tabs-before" => (format!("‹ {}", tabs.len()), "Tabs before these"),
            _ => (format!("{} ›", tabs.len()), "Tabs after these"),
        };
        let button = Button::new(name)
            .ghost()
            .small()
            .compact()
            .label(label)
            .tooltip(tooltip);
        (!tabs.is_empty()).then(|| button.dropdown_menu(tab_list(&self.store, &group.key, tabs)))
    }

    fn tab(&self, group: &ProjectGroup, tab: &TabEntry, at: usize, active: bool, cx: &Context<Self>) -> AnyElement {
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
        let ended = self.store.read(cx).has_ended(&tab.key());
        let about = match &down {
            Some(why) => format!("{name}: {why}"),
            None if ended => format!("{name}: ended"),
            None => name,
        };
        let status = self.store.read(cx).tab_status(&tab.key());
        let programs = Stack {
            cards: cards(self.store.read(cx), group, tab),
            size: PROGRAM_TILE,
            badge: status_label_of(status).map(|_| tone(status, cx)),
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
        let (under, dragged) = (key.clone(), key.clone());
        let store = self.store.read(cx);
        let layout = store.splits().of(&key);
        let pinned = store.pinned(&key) == Some(true);
        let marks = [("pin", pinned), ("zoom", layout.zoomed().is_some())];
        let marks = marks
            .into_iter()
            .filter(|(_, on)| *on)
            .map(|(glyph, _)| icon(glyph, CLOSE_ICON).text_color(color(if active { p.muted } else { p.dim })));
        let place = {
            let (project, over) = (project.clone(), key.clone());
            cx.listener(move |this, drag: &DragMoveEvent<DraggedTab>, _, cx| {
                let dragged = drag.drag(cx).0.clone();
                if dragged != over && drag.bounds.contains(&drag.event.position) {
                    this.store
                        .update(cx, |store, cx| store.place_tab(&project, &dragged, at, cx));
                }
            })
        };
        let chosen = self.store.clone();
        let el = tab_card(&key, &about, active, cx)
            .cursor_pointer()
            .when(down.is_some(), |tab| tab.opacity(0.6))
            .child(programs)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .when(down.is_some() || ended, |el| el.text_color(color(p.dim)))
                    .child(title),
            )
            .children(marks)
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
            .on_drag(DraggedTab(dragged), |_, _, _, cx| cx.new(|_| Empty))
            .on_drag_move(place)
            .on_click(move |event, window, cx| {
                chosen.update(cx, |store, cx| store.select_tab(&project, &key, cx));
                if event.click_count() == 2 {
                    // The terminal takes the keyboard first, so it has it again once the tab is named.
                    let (store, project, key) = (chosen.clone(), project.clone(), key.clone());
                    window.defer(cx, move |window, cx| {
                        terminals::rename(&store, &project, &key, window, cx)
                    });
                }
            });
        tip(el, about).context_menu(menu).into_any_element()
    }
}

/// What runs in a pane.
pub fn app_of(store: &Store, group: &ProjectGroup, pane: &str) -> &'static Row {
    if let Some(address) = terminal_of(pane) {
        let argv = store.terminals().and_then(|terminals| terminals.argv(address));
        return program(argv.unwrap_or_default());
    }
    row_of(session_of(group, pane).map_or("", |session| session.session.harness.as_str()))
}

/// What runs in the panes of a tab, the one with the keyboard in front.
pub fn cards(store: &Store, group: &ProjectGroup, tab: &TabEntry) -> Vec<Card> {
    let layout = store.splits().of(&tab.key());
    layout
        .recent()
        .map(|pane| (pane.to_owned().into(), app_of(store, group, pane)))
        .collect()
}

/// Fills a menu with tabs, to show the one that is chosen.
fn tab_list(
    store: &Entity<Store>,
    project: &str,
    tabs: &[TabEntry],
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static + use<> {
    let (store, project, tabs) = (store.clone(), project.to_string(), tabs.to_vec());
    move |menu, _, cx| {
        tabs.iter().fold(menu.scrollable(true), |menu, tab| {
            let (store, project, key) = (store.clone(), project.clone(), tab.key());
            let shown = store.read(cx);
            let layout = shown.splits().of(&key);
            let app = shown
                .group_of(&project)
                .map_or(row_of(""), |group| app_of(shown, group, layout.focused()));
            let lead = move |cx: &App| {
                let tile = Tile {
                    app,
                    size: CHROME_ICON,
                    badge: None,
                    ring: color(palette(cx).popover),
                };
                tile.into_any_element()
            };
            let name = format!("listed-{key}");
            let row = new_menu::entry(name, lead, tab.label().to_string(), String::new());
            menu.item(row.on_click(Store::on(&store, move |store, cx| {
                store.select_tab(&project, &key, cx);
            })))
        })
    }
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
        let row = store.group().map(|group| (group, store.tabs(&group.key)));
        let entries = row.map_or(&[][..], |(_, tabs)| tabs);
        let tabs: Vec<AnyElement> = row
            .into_iter()
            .flat_map(|(group, tabs)| tabs.iter().map(move |tab| (group, tab)))
            .enumerate()
            .map(|(at, (group, tab))| {
                let active = selected.as_ref().is_some_and(|(_, selected)| *selected == at);
                self.tab(group, tab, at, active, cx)
            })
            .collect();
        let (before, after) = self.unseen.get();
        let (before, after) = (before.min(entries.len()), entries.len().saturating_sub(after));
        let unseen = |name, tabs: &[TabEntry]| store.group().and_then(|group| self.unseen(name, group, tabs));
        let (before, after) = (
            unseen("tabs-before", &entries[..before]),
            unseen("tabs-after", &entries[after..]),
        );
        let away = store.group().and_then(|group| {
            let away = store.away(&group.key);
            let button = menu_button("tabs-away", "archive", "Tabs put away").label(away.len().to_string());
            (!away.is_empty()).then(|| button.dropdown_menu(tab_list(&self.store, &group.key, away)))
        });
        let start = store.start().map(|_| self.start_tab(cx));
        let mark = store.group().map(|group| TabMark {
            name: "session-tab-mark",
            project: group.key.clone(),
            at: selected.map(|(_, at)| at),
            width: TAB_WIDTH,
        });
        let add = store.group().map(|group| {
            menu_button("new-session", "plus", "New session").dropdown_menu(new_menu::fill(
                &self.store,
                &group.key,
                None,
            ))
        });
        let starter = store
            .session()
            .and_then(|session| store.snapshot().state.starter(session));
        let back = starter.map(|starter| {
            let (environment_id, session_id) = (starter.environment_id().to_string(), starter.id().to_string());
            back_button("back-to-starter", starter, cx)
                .on_click(Store::on(&self.store, move |store, cx| {
                    store.open_session(&environment_id, &session_id, cx);
                }))
                .test_support()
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
        let count = entries.len();
        bar.children(before)
            .child(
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
                    .on_prepaint(self.look(count, cx)),
            )
            .children(after)
            .children(add)
            .children(away)
            .child(div().flex_1().min_w(scaled(DRAG_MIN_W)))
            .children(back)
            .children(show_panel)
    }
}

//! The terminals of the tab on screen, side by side when it is split, and the conversation of a session in the place of
//! its terminal while the person looks at that: which of them has the keyboard, the dividers that are dragged to give
//! them other sizes, and the grip that moves one to another place in the tab (herdr-app src/window/pane_drag.rs).

use std::collections::{HashMap, HashSet};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Action, AnyElement, App, AppContext as _, Bounds, Context, CursorStyle, Div, DragMoveEvent, Empty, Entity,
    InteractiveElement, IntoElement, MouseButton, MouseDownEvent, ParentElement, Pixels, Point, Render,
    StatefulInteractiveElement, Styled, Task, Window, div, px, relative,
};
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{Area, Axis, Divider, Side, SplitLayout};

use super::terminal::{TerminalPane, place_of};
use crate::store::{PanelMode, Store, TerminalChosen};
use crate::style::{EDGE, PANE_GAP, RADIUS_SMALL, palette, scaled};
use crate::ui::chat::ChatView;
use crate::ui::parts::{color, id};
use crate::{keys, terminals};

pub struct TabPanes {
    store: Entity<Store>,
    /// Each pane shown so far, by its key, until it goes. Hidden ones stay attached.
    panes: HashMap<String, Entity<TerminalPane>>,
    /// The conversations shown so far, by the same key.
    chats: HashMap<String, Entity<ChatView>>,
    /// The keyboard is for the next pane that can take it: after a start, when the person chose one, and when the one
    /// that had it is gone. It is not once the person is in a field or a dialog.
    wants_keyboard: bool,
    dragged: Option<Dragged>,
    _following: Task<()>,
}

/// A pane that is dragged, and where it goes when it is dropped now: to a side of another one, or in its place.
struct Dragged {
    pane: String,
    to: Option<(String, Option<Side>)>,
}

impl TabPanes {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_in(&store, window, |this, _, window, cx| {
            let typing = window.has_focused_input(cx) || window.has_active_dialog(cx);
            this.wants_keyboard &= !typing;
            this.follow(window, cx);
        })
        .detach();
        cx.subscribe_in(&store, window, |this, _, _: &TerminalChosen, window, cx| {
            this.choose(window, cx);
        })
        .detach();
        let mut panes = Self {
            _following: terminals::follow(&store, cx),
            store,
            panes: HashMap::new(),
            chats: HashMap::new(),
            wants_keyboard: true,
            dragged: None,
        };
        panes.follow(window, cx);
        panes
    }

    /// Gives the keyboard to the pane of the tab on screen that had it last.
    fn choose(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.wants_keyboard = true;
        self.follow(window, cx);
    }

    fn has_focus(&self, window: &Window, cx: &App) -> bool {
        self.panes.values().any(|pane| pane.read(cx).has_focus(window, cx))
            || self.chats.values().any(|chat| chat.read(cx).has_focus(window, cx))
    }

    /// Lets go of the panes that are gone. Whether one of them had the keyboard. A pane in whose terminal a session was
    /// started goes on as the session's.
    fn close_gone(&mut self, window: &Window, cx: &mut Context<Self>) -> bool {
        let store = self.store.read(cx);
        let tabs = store.groups().iter().flat_map(|group| store.tabs(&group.key));
        let open: HashSet<String> = tabs
            .flat_map(|tab| {
                let layout = store.splits().of(&tab.key());
                layout.recent().map(String::from).collect::<Vec<_>>()
            })
            .collect();
        let had_keyboard = self.has_focus(window, cx);
        self.chats.retain(|key, _| open.contains(key));
        let gone: Vec<_> = self.panes.extract_if(|key, _| !open.contains(key)).collect();
        for (_, pane) in gone {
            let place = pane.read(cx).place(cx);
            let new = |key: &&String| !self.panes.contains_key(*key) && place_of(key, store).as_ref() == place;
            if let Some(key) = open.iter().filter(|_| place.is_some()).find(new).cloned() {
                self.panes.insert(key, pane);
            }
        }
        for (key, pane) in &self.panes {
            pane.update(cx, |pane, _| pane.rename(key));
        }
        had_keyboard && !self.has_focus(window, cx)
    }

    /// Shows the panes of the tab on screen, which are made the first time, and tells the others that they are not.
    fn follow(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.wants_keyboard |= self.close_gone(window, cx);
        cx.notify();
        let store = self.store.read(cx);
        let tab = store.tab().filter(|_| store.panel_mode() != PanelMode::Panel);
        let layout = tab.map(|tab| store.splits().of(&tab.key()));
        let shown = layout.as_ref().map(SplitLayout::shown).unwrap_or_default();
        // A session's pane reads its conversation, and shows it once vibestd could read it.
        for (key, _) in &shown {
            self.store.update(cx, |store, cx| store.open_conversation(key, cx));
        }
        let shows_chat = |key: &str| self.store.read(cx).shows_chat(key);
        let (chats, shown): (Vec<_>, Vec<_>) = shown.into_iter().map(|(key, _)| key).partition(|key| shows_chat(key));
        // The keyboard goes along between a session's conversation and its terminal.
        let hidden = |(key, chat): (&String, &Entity<ChatView>)| {
            !chats.contains(&key.as_str()) && chat.read(cx).has_focus(window, cx)
        };
        let covered = |(key, pane): (&String, &Entity<TerminalPane>)| {
            chats.contains(&key.as_str()) && pane.read(cx).has_focus(window, cx)
        };
        self.wants_keyboard |= self.chats.iter().any(hidden) || self.panes.iter().any(covered);
        for (hidden, pane) in &self.panes {
            if !shown.contains(&hidden.as_str()) {
                pane.update(cx, |pane, cx| pane.hide(cx));
            }
        }
        for &key in &chats {
            let Some(conversation) = self.store.read(cx).conversation(key).cloned() else {
                continue;
            };
            let store = self.store.clone();
            let chat = self
                .chats
                .entry(key.into())
                .or_insert_with(|| cx.new(|cx| ChatView::new(store, key.into(), conversation, window, cx)));
            if self.wants_keyboard && layout.as_ref().is_some_and(|layout| layout.focused() == key) {
                chat.update(cx, |chat, cx| chat.focus(window, cx));
                self.wants_keyboard = false;
            }
        }
        // Only the conversations on screen follow what their agent is writing.
        let visible = self.store.read(cx).visible();
        for key in self.chats.keys() {
            let on = visible && chats.contains(&key.as_str());
            if let Some(conversation) = self.store.read(cx).conversation(key).cloned() {
                conversation.update(cx, |conversation, cx| conversation.follow_live(on, cx));
            }
        }
        for key in shown {
            let store = self.store.clone();
            let pane = self
                .panes
                .entry(key.into())
                .or_insert_with(|| cx.new(|cx| TerminalPane::new(store, key.into(), window, cx)));
            let gets_keyboard = self.wants_keyboard && layout.as_ref().is_some_and(|layout| layout.focused() == key);
            pane.update(cx, |pane, cx| {
                pane.show(window, cx);
                if gets_keyboard {
                    self.wants_keyboard = !pane.focus(window, cx);
                }
            });
        }
    }

    /// Rearranges the tab on screen, and gives the keyboard to the pane that has it then.
    fn arrange(&mut self, change: impl FnOnce(&mut SplitLayout), window: &mut Window, cx: &mut Context<Self>) {
        self.change(change, cx);
        self.choose(window, cx);
    }

    fn change(&self, change: impl FnOnce(&mut SplitLayout), cx: &mut Context<Self>) {
        self.store.update(cx, |store, cx| {
            if let Some(tab) = store.tab().map(TabEntry::key) {
                store.change_splits(|splits| splits.change(&tab, change), cx);
            }
        });
    }

    /// How the tab on screen is arranged, when it has more than one pane.
    fn split(&self, cx: &App) -> Option<SplitLayout> {
        let store = self.store.read(cx);
        Some(store.splits().of(&store.tab()?.key())).filter(SplitLayout::is_split)
    }

    /// Goes to the pane on that side, or with `swap` takes its place. A key of a tab with one pane goes on to its program.
    fn go(&mut self, side: Side, swap: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(layout) = self.split(cx) else {
            return cx.propagate();
        };
        let pane = layout.focused();
        if let Some(other) = layout.neighbour(pane, side) {
            let change = |layout: &mut SplitLayout| match swap {
                true => layout.swap(pane, other),
                false => layout.focus(other),
            };
            self.arrange(change, window, cx);
        }
    }

    fn zoom(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(layout) = self.split(cx) else {
            return cx.propagate();
        };
        self.arrange(|shown| shown.toggle_zoom(layout.focused()), window, cx);
    }

    /// A pane has the keyboard once it is clicked.
    fn press(&mut self, pane: &str, window: &mut Window, cx: &mut Context<Self>) {
        if self.split(cx).is_some_and(|layout| layout.focused() != pane) {
            self.arrange(|layout| layout.focus(pane), window, cx);
        }
    }

    fn drag_divider(&mut self, drag: &DragMoveEvent<DraggedDivider>, cx: &mut Context<Self>) {
        let (x, y) = share(drag.event.position, drag.bounds);
        let DraggedDivider { path, after } = drag.drag(cx);
        let (path, after) = (path.clone(), *after);
        self.change(|layout| layout.place_divider(&path, after, x, y), cx);
    }

    fn drag_pane(&mut self, drag: &DragMoveEvent<DraggedPane>, cx: &mut Context<Self>) {
        let (x, y) = share(drag.event.position, drag.bounds);
        let pane = drag.drag(cx).0.clone();
        let to = self.split(cx).and_then(|layout| {
            let (to, side) = layout.target(&pane, x, y)?;
            Some((to.to_string(), side))
        });
        self.dragged = Some(Dragged { pane, to });
        cx.notify();
    }

    fn drop_pane(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        let Some(Dragged {
            pane,
            to: Some((to, side)),
        }) = self.dragged.take()
        else {
            return;
        };
        let change = |layout: &mut SplitLayout| match side {
            Some(side) => layout.move_beside(&pane, &to, side),
            None => layout.swap(&pane, &to),
        };
        self.arrange(change, window, cx);
    }

    fn actions(el: Div, cx: &Context<Self>) -> Div {
        fn on<A: Action>(
            el: Div,
            run: impl Fn(&mut TabPanes, &mut Window, &mut Context<TabPanes>) + 'static,
            cx: &Context<TabPanes>,
        ) -> Div {
            el.on_action(cx.listener(move |this, _: &A, window, cx| run(this, window, cx)))
        }
        let split = |side: Side| {
            move |this: &mut Self, window: &mut Window, cx: &mut Context<Self>| {
                terminals::split(&this.store, side, window, cx);
            }
        };
        let go = |side: Side, swap: bool| {
            move |this: &mut Self, window: &mut Window, cx: &mut Context<Self>| this.go(side, swap, window, cx)
        };
        let el = on::<keys::SplitRight>(el, split(Side::Right), cx);
        let el = on::<keys::SplitDown>(el, split(Side::Down), cx);
        let el = on::<keys::ClosePane>(
            el,
            |this, window, cx| terminals::close_pane(&this.store, window, cx),
            cx,
        );
        let el = on::<keys::ZoomPane>(el, Self::zoom, cx);
        let el = on::<keys::PaneLeft>(el, go(Side::Left, false), cx);
        let el = on::<keys::PaneRight>(el, go(Side::Right, false), cx);
        let el = on::<keys::PaneUp>(el, go(Side::Up, false), cx);
        let el = on::<keys::PaneDown>(el, go(Side::Down, false), cx);
        let el = on::<keys::SwapPaneLeft>(el, go(Side::Left, true), cx);
        let el = on::<keys::SwapPaneRight>(el, go(Side::Right, true), cx);
        let el = on::<keys::SwapPaneUp>(el, go(Side::Up, true), cx);
        on::<keys::SwapPaneDown>(el, go(Side::Down, true), cx)
    }
}

impl Render for TabPanes {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let store = self.store.read(cx);
        let Some(tab) = store.tab() else {
            return div().into_any_element();
        };
        let layout = store.splits().of(&tab.key());
        let movable = layout.is_split() && layout.zoomed().is_none();
        let dragged = self.dragged.as_ref();
        let panes = layout.shown().into_iter().map(|(key, area)| {
            let held = dragged.is_some_and(|dragged| dragged.pane == key);
            let pressed = key.to_string();
            let press = cx.listener(move |this, _: &MouseDownEvent, window, cx| this.press(&pressed, window, cx));
            let chat = self.chats.get(key).filter(|_| store.shows_chat(key)).cloned();
            let terminal = self.panes.get(key).filter(|_| chat.is_none()).cloned();
            place(area)
                .id(id(format!("pane-{key}")))
                .capture_any_mouse_down(press)
                .children(chat)
                .children(terminal)
                .children(movable.then(|| grip(key, held, cx)))
                .test_support()
                .into_any_element()
        });
        let panes: Vec<AnyElement> = panes.collect();
        let dividers = movable.then(|| layout.dividers()).into_iter().flatten();
        let to = dragged.and_then(|dragged| {
            let (to, side) = dragged.to.as_ref()?;
            let (_, area) = layout.panes().into_iter().find(|(pane, _)| pane == to)?;
            Some(side.map_or(area, |side| area.half(side)))
        });
        // Half of the gap between two panes stands at every side of each.
        let room = div()
            .absolute()
            .inset(px(EDGE - PANE_GAP / 2.))
            .children(panes)
            .children(dividers.map(divider))
            .children(to.map(|area| drop_place(area, cx)))
            .on_drag_move(cx.listener(|this, drag: &DragMoveEvent<DraggedDivider>, _, cx| {
                this.drag_divider(drag, cx);
            }))
            .on_drag_move(cx.listener(|this, drag: &DragMoveEvent<DraggedPane>, _, cx| {
                this.drag_pane(drag, cx);
            }))
            .on_drop(cx.listener(|this, _: &DraggedPane, window, cx| this.drop_pane(window, cx)))
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    if this.dragged.take().is_some() {
                        cx.notify();
                    }
                }),
            );
        Self::actions(div(), cx)
            .relative()
            .flex_1()
            .min_h_0()
            .child(room)
            .into_any_element()
    }
}

/// What a drag on a divider carries: which one it is.
struct DraggedDivider {
    path: Vec<usize>,
    after: usize,
}

/// What a drag on the grip of a pane carries.
struct DraggedPane(String);

/// The room in which a pane shows its grip, and the grip.
const GRIP_ROOM: f32 = 18.;
const GRIP_WIDTH: f32 = 28.;
const DOT: f32 = 2.;

/// The place of a pane, with its half of the gaps.
fn place(area: Area) -> Div {
    at(area).p(px(PANE_GAP / 2.))
}

fn at(area: Area) -> Div {
    div()
        .absolute()
        .left(relative(area.x))
        .top(relative(area.y))
        .w(relative(area.width))
        .h(relative(area.height))
}

/// Where a point is, as shares of the tab.
fn share(at: Point<Pixels>, room: Bounds<Pixels>) -> (f32, f32) {
    let from = at - room.origin;
    (from.x / room.size.width, from.y / room.size.height)
}

/// The gap between two parts of a split, which only the pointer shows.
fn divider(divider: Divider) -> AnyElement {
    let Divider {
        path,
        after,
        axis,
        split,
        at: share,
    } = divider;
    let name = path
        .iter()
        .chain([&after])
        .map(|at| format!("-{at}"))
        .collect::<String>();
    let el = match axis {
        Axis::Row => at(Area {
            x: split.x + share * split.width,
            width: 0.,
            ..split
        })
        .w(px(PANE_GAP))
        .ml(px(-PANE_GAP / 2.))
        .cursor_col_resize(),
        Axis::Column => at(Area {
            y: split.y + share * split.height,
            height: 0.,
            ..split
        })
        .h(px(PANE_GAP))
        .mt(px(-PANE_GAP / 2.))
        .cursor_row_resize(),
    };
    el.id(id(format!("pane-edge{name}")))
        .occlude()
        .on_drag(DraggedDivider { path, after }, |_, _, _, cx| cx.new(|_| Empty))
        .test_support()
        .into_any_element()
}

/// The handle of a pane, at the middle of its top while the pointer is there or it is dragged.
fn grip(pane: &str, dragged: bool, cx: &App) -> AnyElement {
    let p = palette(cx);
    let (dot, held) = (color(p.dim), color(p.foreground));
    let (top, handle) = (format!("grip-room-{pane}"), format!("grip-{pane}"));
    let dots = || {
        let dots = (0..3).map(|_| {
            div()
                .size(scaled(DOT))
                .rounded_full()
                .bg(if dragged { held } else { dot })
                .group_hover(handle.clone(), move |s| s.bg(held))
        });
        h_flex().gap(scaled(3.)).children(dots)
    };
    let grip = v_flex()
        .id(id(handle.clone()))
        .group(handle.clone())
        .w(scaled(GRIP_WIDTH))
        .h_full()
        .items_center()
        .justify_center()
        .gap(scaled(3.))
        .rounded(scaled(RADIUS_SMALL))
        .bg(color(p.background).opacity(0.85))
        .hover({
            let hover = color(p.hover);
            move |s| s.bg(hover)
        })
        .cursor(if dragged {
            CursorStyle::ClosedHand
        } else {
            CursorStyle::OpenHand
        })
        // The terminal below does not hear the press.
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .children([dots(), dots()])
        .on_drag(DraggedPane(pane.to_string()), |_, _, _, cx| cx.new(|_| Empty))
        .test_support();
    h_flex()
        .id(id(top.clone()))
        .group(top.clone())
        .absolute()
        .top_0()
        .left_0()
        .right_0()
        .h(scaled(GRIP_ROOM))
        .justify_center()
        .child(
            div()
                .h_full()
                .when(!dragged, |el| el.invisible().group_hover(top, |s| s.visible()))
                .child(grip),
        )
        .into_any_element()
}

/// Where a dragged pane goes when it is dropped now.
fn drop_place(area: Area, cx: &App) -> AnyElement {
    place(area)
        .id("pane-drop")
        .child(
            div()
                .size_full()
                .rounded(scaled(RADIUS_SMALL))
                .bg(color(palette(cx).accent).opacity(0.18)),
        )
        .test_support()
        .into_any_element()
}

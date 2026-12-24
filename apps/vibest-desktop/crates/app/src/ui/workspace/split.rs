//! The terminals of the tab on screen, side by side when it is split: which of them has the keyboard, the dividers that
//! are dragged to give them other sizes, and the drag that moves one to another place in the tab (herdr-app
//! src/window/pane_drag.rs).

use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use gpui_kit::base::{ElementExt as _, TestSupportExt as _};
use gpui_kit::component::{WindowExt as _, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Action, AnyElement, App, AppContext as _, Bounds, Context, Div, DragMoveEvent, Empty, Entity, InteractiveElement,
    IntoElement, MouseButton, MouseDownEvent, ParentElement, Pixels, Point, Render, Size, StatefulInteractiveElement,
    Styled, Task, Window, div, px, relative,
};
use vibest_state::split_layout::{Area, Axis, Divider, Side, SplitLayout};

use super::new_menu;
use super::pane_head::{Branches, Head, hover_group};
use super::terminal::{TerminalPane, place_of};
use crate::store::{Store, TerminalChosen};
use crate::style::{EDGE, PANE_GAP, RADIUS_SMALL, palette, scaled, zoom};
use crate::ui::parts::{color, id};
use crate::{keys, terminals};

/// How far a key moves a divider.
const STEP: f32 = 40.;
/// How much of the background lies over a pane without the keyboard.
const FADE: f32 = 0.15;

pub struct TabPanes {
    store: Entity<Store>,
    branches: Entity<Branches>,
    /// Each pane shown so far, by its key, until it goes. Hidden ones stay attached.
    panes: HashMap<String, Entity<TerminalPane>>,
    /// The keyboard is for the next pane that can take it: after a start, when the person chose one, and when the one
    /// that had it is gone. It is not once the person is in a field or a dialog.
    wants_keyboard: bool,
    dragged: Option<Dragged>,
    /// The room of the panes, as the last frame drew it.
    room: Rc<Cell<Size<Pixels>>>,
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
        let branches = cx.new(|cx| Branches::new(store.clone(), cx));
        cx.observe(&branches, |_, _, cx| cx.notify()).detach();
        let mut panes = Self {
            _following: terminals::follow(&store, cx),
            store,
            branches,
            panes: HashMap::new(),
            wants_keyboard: true,
            dragged: None,
            room: Rc::default(),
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
        let layout = store.shown_layout();
        let shown = layout.as_ref().map(SplitLayout::shown).unwrap_or_default();
        for (hidden, pane) in &self.panes {
            if !shown.iter().any(|(shown, _)| shown == hidden) {
                pane.update(cx, |pane, cx| pane.hide(cx));
            }
        }
        for (key, _) in shown {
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
        self.store.update(cx, |store, cx| store.arrange_panes(change, cx));
        self.choose(window, cx);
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

    /// Moves the divider nearest the pane with the keyboard to that side.
    fn resize(&mut self, side: Side, window: &Window, cx: &mut Context<Self>) {
        let Some(layout) = self.split(cx) else {
            return cx.propagate();
        };
        let room = self.room.get();
        let along = match side {
            Side::Left | Side::Right => room.width,
            Side::Up | Side::Down => room.height,
        };
        let by = STEP * zoom(window) / f32::from(along).max(1.);
        self.store.update(cx, |store, cx| {
            store.arrange_panes(|shown| shown.resize(layout.focused(), side, by), cx);
        });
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
        let change = |layout: &mut SplitLayout| layout.place_divider(&path, after, x, y);
        self.store.update(cx, |store, cx| store.arrange_panes(change, cx));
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
        let split_with = |side: Side| {
            move |this: &mut Self, window: &mut Window, cx: &mut Context<Self>| {
                new_menu::split_with(&this.store, side, window, cx);
            }
        };
        let resize = |side: Side| {
            move |this: &mut Self, window: &mut Window, cx: &mut Context<Self>| this.resize(side, window, cx)
        };
        let el = on::<keys::SplitRight>(el, split(Side::Right), cx);
        let el = on::<keys::SplitDown>(el, split(Side::Down), cx);
        let el = on::<keys::SplitRightWith>(el, split_with(Side::Right), cx);
        let el = on::<keys::SplitDownWith>(el, split_with(Side::Down), cx);
        let el = on::<keys::RenamePane>(
            el,
            |this, window, cx| terminals::rename_pane(&this.store, None, window, cx),
            cx,
        );
        let el = on::<keys::ClosePane>(
            el,
            |this, window, cx| terminals::close_pane(&this.store, None, window, cx),
            cx,
        );
        let el = on::<keys::ResizePaneLeft>(el, resize(Side::Left), cx);
        let el = on::<keys::ResizePaneRight>(el, resize(Side::Right), cx);
        let el = on::<keys::ResizePaneUp>(el, resize(Side::Up), cx);
        let el = on::<keys::ResizePaneDown>(el, resize(Side::Down), cx);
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
        let Some((group, tab)) = store.group().zip(store.tab()) else {
            return div().into_any_element();
        };
        let layout = store.splits().of(&tab.key());
        // A helper goes back under the session that started it.
        let helper = Some(layout.focused()).filter(|pane| store.parent_of(pane).is_some());
        let helper = helper.map(String::from);
        let movable = layout.is_split() && layout.zoomed().is_none();
        let dragged = self.dragged.as_ref();
        let panes = layout.shown().into_iter().map(|(key, area)| {
            let held = dragged.is_some_and(|dragged| dragged.pane == key);
            let pressed = key.to_string();
            let press = cx.listener(move |this, _: &MouseDownEvent, window, cx| this.press(&pressed, window, cx));
            let head = layout.is_split().then(|| {
                let head = Head {
                    store: &self.store,
                    branches: self.branches.read(cx),
                    group,
                    tab,
                    layout: &layout,
                    pane: key,
                    held,
                };
                head.draw(cx)
            });
            // The pointer goes through it.
            let fade = (layout.focused() != key).then(|| {
                div()
                    .id(id(format!("pane-faded-{key}")))
                    .absolute()
                    .inset_0()
                    .bg(color(palette(cx).background).opacity(FADE))
                    .test_support()
            });
            let terminal = div()
                .relative()
                .flex_1()
                .min_h_0()
                .children(self.panes.get(key).cloned())
                .children(fade);
            place(area)
                .id(id(format!("pane-{key}")))
                .group(hover_group(key))
                .capture_any_mouse_down(press)
                .child(v_flex().size_full().children(head).child(terminal))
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
            )
            .on_prepaint({
                let room = self.room.clone();
                move |bounds, _, _| room.set(bounds.size)
            });
        let actions = Self::actions(div(), cx).when_some(helper, |el, helper| {
            el.on_action(Store::on::<keys::SendBack, _>(&self.store, move |store, cx| {
                store.send_back(&helper, cx);
            }))
        });
        actions.relative().flex_1().min_h_0().child(room).into_any_element()
    }
}

/// What a drag on a divider carries: which one it is.
struct DraggedDivider {
    path: Vec<usize>,
    after: usize,
}

/// What a drag on the line over a pane carries.
pub(super) struct DraggedPane(pub String);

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

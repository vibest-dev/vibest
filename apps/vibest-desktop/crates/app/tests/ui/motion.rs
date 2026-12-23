//! What moves in the window.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Entity, Pixels, TestAppContext, WindowHandle, px};
use vibest_desktop::store::{PanelMode, Store};
use vibest_desktop::style::{EDGE, GAP};
use vibest_state::panel_tabs::PanelTab;

use crate::{frame, open_window, snapshot_of};

fn open(cx: &mut TestAppContext) -> (WindowHandle<Root>, Entity<Store>) {
    let shown = open_window(cx, snapshot_of("machines"));
    cx.update(|cx| cx.set_reduce_motion(false));
    frame(cx, shown.0);
    shown
}

fn left(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &'static str) -> Pixels {
    cx.update_window(window.into(), |_, window, _| window.find(id).bounds().left())
        .unwrap()
}

fn frames(cx: &mut TestAppContext, window: WindowHandle<Root>, count: usize) {
    for _ in 0..count {
        frame(cx, window);
    }
}

#[gpui_kit::test]
fn the_card_of_the_panels_tabs_slides_to_the_one_chosen(cx: &mut TestAppContext) {
    let (window, store) = open(cx);
    let show = |cx: &mut TestAppContext, tab| store.update(cx, |store, cx| store.show_tab(tab, cx));
    show(cx, PanelTab::Agents);
    frames(cx, window, 8);
    let (agents, issues) = (left(cx, window, "tab-agents"), left(cx, window, "tab-issues"));
    assert_eq!(left(cx, window, "panel-tab-mark"), agents);

    show(cx, PanelTab::Issues);
    frames(cx, window, 2);
    let between = left(cx, window, "panel-tab-mark");
    assert!(agents < between && between < issues, "{between:?}");
    frames(cx, window, 8);
    assert_eq!(left(cx, window, "panel-tab-mark"), issues);
}

#[gpui_kit::test]
fn the_sidebar_and_the_panel_slide_and_turn_round_on_their_way(cx: &mut TestAppContext) {
    let (window, store) = open(cx);
    let toggle = |cx: &mut TestAppContext| store.update(cx, Store::toggle_sidebar);
    let beside = left(cx, window, "page");

    toggle(cx);
    frames(cx, window, 2);
    let hiding = left(cx, window, "page");
    assert!(px(EDGE) < hiding && hiding < beside, "{hiding:?}");
    toggle(cx);
    frame(cx, window);
    assert!(left(cx, window, "page") > px(EDGE));
    frames(cx, window, 30);
    assert_eq!(left(cx, window, "page"), beside);

    toggle(cx);
    frames(cx, window, 30);
    assert_eq!(left(cx, window, "page"), px(EDGE));

    let edge = left(cx, window, "panel-edge");
    store.update(cx, |store, cx| store.set_panel_mode(PanelMode::Hidden, cx));
    frames(cx, window, 2);
    assert!(left(cx, window, "panel-edge") > edge + px(GAP));
    frames(cx, window, 30);
    cx.update_window(window.into(), |_, window, _| {
        assert!(window.try_find("panel-edge").is_none())
    })
    .unwrap();
}

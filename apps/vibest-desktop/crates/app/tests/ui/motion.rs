//! What moves in the window, and that it is there at once with "Reduce motion".

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use vibest_state::panel_tabs::PanelTab;

use crate::{frame, open_window, snapshot_of};

#[gpui_kit::test]
fn the_card_of_the_panels_tabs_slides_to_the_one_chosen(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    let show = |cx: &mut TestAppContext, tab| store.update(cx, |store, cx| store.show_tab(tab, cx));
    let left = |cx: &mut TestAppContext, id: &'static str| {
        cx.update_window(window.into(), |_, window, _| window.find(id).bounds().left())
            .unwrap()
    };
    show(cx, PanelTab::Agents);
    frame(cx, window);
    let (agents, issues) = (left(cx, "tab-agents"), left(cx, "tab-issues"));
    assert_eq!(left(cx, "panel-tab-mark"), agents);

    show(cx, PanelTab::Issues);
    frame(cx, window);
    frame(cx, window);
    let between = left(cx, "panel-tab-mark");
    assert!(agents < between && between < issues, "{between:?}");
    for _ in 0..6 {
        frame(cx, window);
    }
    assert_eq!(left(cx, "panel-tab-mark"), issues);

    cx.update(|cx| cx.set_reduce_motion(true));
    show(cx, PanelTab::Agents);
    frame(cx, window);
    assert_eq!(left(cx, "panel-tab-mark"), agents);
}

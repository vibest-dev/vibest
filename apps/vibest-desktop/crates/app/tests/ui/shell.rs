//! The window's frame: the banner, the room of each part and the traffic lights.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext, point, px, size};
use vibest_desktop::live::{Problem, Snapshot};
use vibest_desktop::store::Page;
use vibest_desktop::style::{
    CARD_BORDER, EDGE, GAP, LIGHTS_INSET, MAIN_MIN, PANEL_MIN, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH,
};

use crate::{groups_of, no_start, open_on, open_window, snapshot_of, with_screens};

#[gpui_kit::test]
fn start_vibest_runs_once_from_the_not_running_banner(cx: &mut TestAppContext) {
    let started = Arc::new(AtomicUsize::new(0));
    let count = started.clone();
    let snapshot = Arc::new(Snapshot {
        problem: Some(Problem::NotRunning),
        ..Snapshot::default()
    });
    let start = Arc::new(move || {
        count.fetch_add(1, Ordering::Relaxed);
    });
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot, start);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("start-vibest", cx);
    })
    .unwrap();
    assert_eq!(started.load(Ordering::Relaxed), 1);
}

#[gpui_kit::test]
fn a_refusal_shows_what_to_run(cx: &mut TestAppContext) {
    let snapshot = Arc::new(Snapshot {
        problem: Some(Problem::Refused {
            message: "vibest is newer than this app.".into(),
            action: Some("vibest upgrade".into()),
        }),
        ..Snapshot::default()
    });
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("refused").is_some());
        assert!(window.try_find("start-vibest").is_none());
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_new_snapshot_redraws_the_window(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let first = format!("project-{}", groups_of(&snapshot)[0].key);
    let (window, store) = open_on(cx, &with_screens(&snapshot), Arc::default(), no_start());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_none());
        assert!(window.try_find("tab-overview").is_none());
        store.update(cx, |store, cx| store.set(snapshot.clone(), cx));
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_some());
        assert!(window.try_find("tab-overview").is_some());
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_title_bar_toggle_hides_and_shows_the_sidebar(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let first = format!("project-{}", groups_of(&snapshot)[0].key);
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_some());
        window.click("toggle-sidebar", cx);
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_none());
        assert!(window.try_find("attention").is_none());
        window.click("toggle-sidebar", cx);
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_some());
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_page_takes_the_hidden_sidebars_room_and_leaves_the_traffic_lights_theirs(cx: &mut TestAppContext) {
    let left = |window: &gpui_kit::Window, id: &'static str| f32::from(window.find(id).bounds().left());
    let snapshot = snapshot_of("machines");
    let (window, store) = open_window(cx, snapshot.clone());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("toggle-sidebar", cx);
        for page in [
            Page::Home,
            Page::Attention,
            Page::Automation,
            Page::Project("gone".into()),
        ] {
            store.update(cx, |store, cx| store.open(page, cx));
            window.render_frame(cx);
            assert_eq!(left(window, "page"), EDGE);
            assert_eq!(left(window, "toggle-sidebar"), EDGE + LIGHTS_INSET);
        }
        let refused = Snapshot {
            problem: Some(Problem::Refused {
                message: "vibest is newer than this app.".into(),
                action: None,
            }),
            ..Snapshot::clone(&snapshot)
        };
        store.update(cx, |store, cx| store.set(Arc::new(refused), cx));
        window.render_frame(cx);
        assert_eq!(left(window, "refused"), EDGE + LIGHTS_INSET);
        assert_eq!(left(window, "toggle-sidebar"), EDGE + CARD_BORDER + EDGE);
    })
    .unwrap();
}

#[gpui_kit::test]
fn dragging_the_room_between_panes_resizes_them_within_the_layouts_limits(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert_eq!(window.find("page").bounds().left(), px(EDGE + SIDEBAR_WIDTH + GAP));
        let mut drag = |edge: &'static str, x: f32| {
            let from = window.find(edge).bounds().center();
            window.drag(from, point(px(x), from.y), cx);
            window.render_frame(cx);
            (window.find("page").bounds(), window.find(edge).bounds())
        };
        for (x, width) in [(10., SIDEBAR_MIN), (900., SIDEBAR_MAX), (300., 300. - EDGE)] {
            assert_eq!(drag("sidebar-edge", x).0.left(), px(EDGE + width + GAP));
        }
        let (page, least) = drag("panel-edge", 310.);
        assert_eq!(least.size.width, px(GAP));
        let (_, most) = drag("panel-edge", 1190.);
        let between = f32::from(page.size.width - (most.left() - least.left()));
        assert!((between - (MAIN_MIN + GAP + PANEL_MIN)).abs() < 1.);
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_narrow_window_keeps_the_panels_buttons_and_a_wide_one_brings_the_chosen_widths_back(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    let mut at = |width: f32, sidebar: Option<f32>| {
        cx.simulate_window_resize(window.into(), size(px(width), px(760.)));
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            if let Some(sidebar) = sidebar {
                let from = window.find("sidebar-edge").bounds().center();
                window.drag(from, point(px(EDGE + sidebar), from.y), cx);
                window.render_frame(cx);
            }
            for button in ["panel-full", "panel-restore", "hide-panel", "show-panel"] {
                let bounds = window.find(button).bounds();
                assert!(bounds.right() <= px(width - EDGE), "{button} at {width}: {bounds:?}");
                window.click(button, cx);
                window.render_frame(cx);
            }
            assert!(window.try_find("panel-edge").is_some());
            f32::from(window.find("page").bounds().left()) - EDGE - GAP
        })
        .unwrap()
    };
    let beside = |width: f32| width - 2. * EDGE - 2. * GAP - MAIN_MIN - PANEL_MIN;
    assert_eq!(at(900., None), SIDEBAR_MIN);
    assert_eq!(at(1200., None), SIDEBAR_WIDTH);
    assert_eq!(at(1200., Some(SIDEBAR_MAX)), SIDEBAR_MAX);
    assert_eq!(at(1024., None), beside(1024.));
    assert_eq!(at(900., None), SIDEBAR_MIN);
    assert_eq!(at(1200., None), SIDEBAR_MAX);
    assert_eq!(at(1024., Some(SIDEBAR_MAX)), beside(1024.));
}

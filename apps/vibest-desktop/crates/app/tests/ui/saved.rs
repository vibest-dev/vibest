//! What the window shows again after a restart.

use std::sync::Arc;
use std::time::Duration;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{App, AppContext, TestAppContext, Window, WindowHandle};
use vibest_desktop::exec::{Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::live::Snapshot;
use vibest_desktop::saved;
use vibest_desktop::store::{Page, Store};
use vibest_desktop::ui::live_terminal::Cores;
use vibest_desktop::ui::overlay::confirm::confirm;
use vibest_state::groups::ProjectGroup;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::project_tabs::session_tab_key;

use crate::terminals::{channel, live, on_core, two_tabs, types};
use crate::{click, groups_of, no_start, open_on, open_window, press, snapshot_of, tab, until, with_screens};

#[gpui_kit::test]
fn the_window_comes_back_as_it_was(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let folder = std::env::temp_dir().join(format!("vibest-saved-{}", std::process::id()));
    let file = folder.join("state.json");
    let (window, store) = open_window(cx, snapshot.clone());
    cx.update_window(window.into(), |_, window, cx| {
        saved::keep(&store, file.clone(), window, cx)
    })
    .unwrap();
    click(cx, window, tab(&group.tops[1]));
    click(cx, window, "tab-issues");
    press(cx, window, "cmd-b");
    store.update(cx, |store, cx| store.keep("folds", ["a"], cx));
    cx.executor().advance_clock(Duration::from_secs(1));
    cx.run_until_parked();

    let again = cx.new(|_| {
        let (cores, exec) = (Cores::new(|_| None), Exec::fake(|_| Output::default()));
        let mut store = Store::new(snapshot, FakeVibestd::default().client(), cores, exec);
        store.restore(saved::read(&file));
        store
    });
    again.read_with(cx, |store, _| {
        assert_eq!(store.page(), &Page::Project(group.key.clone()));
        let shown = store.tab().map(|shown| format!("tab-{}", shown.key()));
        assert_eq!(shown, Some(tab(&group.tops[1])));
        assert!(store.shows(PanelTab::Issues));
        assert!(!store.sidebar_open());
        assert_eq!(store.kept::<Vec<String>>("folds"), Some(vec!["a".into()]));
    });
    std::fs::remove_dir_all(folder).unwrap();
}

/// Starts the app again on the second tab of a project. The person does something before vibestd's lists are there.
fn start_again(
    cx: &mut TestAppContext,
    snapshot: &Arc<Snapshot>,
    group: &ProjectGroup,
    first: impl FnOnce(&mut Window, &mut App),
) -> WindowHandle<Root> {
    let before = cx.new(|cx| {
        let (cores, exec) = (Cores::new(|_| None), Exec::fake(|_| Output::default()));
        let mut store = Store::new(snapshot.clone(), FakeVibestd::default().client(), cores, exec);
        let second = &group.tops[1];
        store.select_tab(&group.key, &session_tab_key(second.environment_id(), second.id()), cx);
        store
    });
    let saved = before.read_with(cx, |store, _| store.saved());
    let (window, store) = open_on(cx, &with_screens(snapshot), Arc::default(), no_start());
    store.update(cx, |store, _| store.restore(saved));
    cx.update_window(window.into(), |_, window, cx| first(window, cx))
        .unwrap();
    store.update(cx, |store, cx| store.set(snapshot.clone(), cx));
    window
}

#[gpui_kit::test]
fn the_tab_that_comes_back_has_the_keyboard(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, cores) = on_core("again", 1, |_| None);
    let group = two_tabs(&snapshot);
    let window = start_again(cx, &snapshot, &group, |_, _| {});
    let shown = &group.tops[1];
    until(cx, window, |window| live(window) && channel(&attaches, shown).is_some());
    types(
        cx,
        window,
        &cores.recv().unwrap(),
        "a",
        channel(&attaches, shown).unwrap(),
    );
}

#[gpui_kit::test]
fn the_tab_that_comes_back_leaves_the_keyboard_to_a_question(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, _, _cores) = on_core("question", 1, |_| None);
    let group = two_tabs(&snapshot);
    let window = start_again(cx, &snapshot, &group, |window, cx| {
        confirm("Go on?", "", "Yes", |_, _| {}, window, cx);
    });
    until(cx, window, |window| live(window) && window.try_find("ok").is_some());
    // Enter presses Cancel, on which a question starts.
    press(cx, window, "enter");
    until(cx, window, |window| window.try_find("ok").is_none());
}

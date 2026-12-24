//! The lists that find a command or a place by its name, and the list of the shortcuts.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext, WindowHandle};
use vibest_desktop::store::{Page, PanelMode};

use crate::{frame, groups_of, open_window, press, snapshot_of, tab};

/// Opens a list with its key, types a name and takes the first row.
fn find(cx: &mut TestAppContext, window: WindowHandle<Root>, key: &str, name: &str) {
    press(cx, window, key);
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input(name, cx))
        .unwrap();
    frame(cx, window);
    press(cx, window, "enter");
    frame(cx, window);
}

#[gpui_kit::test]
fn the_palette_runs_the_command_that_is_typed(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    let mode = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.panel_mode());
    let before = mode(cx);
    find(cx, window, "cmd-shift-p", "panel");
    assert_ne!(mode(cx), before);
    // And again, now that the keyboard is back in the window.
    find(cx, window, "cmd-shift-p", "panel");
    assert_eq!(mode(cx) == PanelMode::Hidden, before == PanelMode::Hidden);
}

#[gpui_kit::test]
fn go_to_opens_the_project_and_the_session_that_are_typed(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let (window, store) = open_window(cx, snapshot);
    find(cx, window, "cmd-p", "shop");
    let shop = groups.iter().find(|group| group.label == "shop").unwrap();
    let page = store.read_with(cx, |store, _| store.page().clone());
    assert_eq!(page, Page::Project(shop.key.clone()));

    let title = "Fix slow session list";
    let mut sessions = groups.iter().flat_map(|group| &group.sessions);
    let session = sessions.find(|session| session.session.title == title).unwrap();
    find(cx, window, "cmd-p", title);
    store.read_with(cx, |store, _| {
        let shown = store.tab().map(|shown| format!("tab-{}", shown.key()));
        assert_eq!(shown, Some(tab(session)));
    });
}

#[gpui_kit::test]
fn the_shortcuts_are_listed_once_a_command(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    press(cx, window, "cmd-/");
    frame(cx, window);
    let listed = |cx: &mut TestAppContext, name: &str| {
        let id = format!("shortcut-{name}");
        cx.update_window(window.into(), |_, window, _| window.try_find(id).is_some())
            .unwrap()
    };
    for name in ["panel.toggle", "tab.select:1", "terminal.Copy"] {
        assert!(listed(cx, name), "{name}");
    }
    assert!(!listed(cx, "tab.select:2"));
}

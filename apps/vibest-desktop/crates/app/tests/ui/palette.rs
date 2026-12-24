//! The lists that find a command or a place by its name, and the list of the shortcuts.

use gpui_kit::base::Root;
use gpui_kit::component::WindowExt as _;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext, WindowHandle};
use serde_json::json;
use vibest_desktop::keys::{self, Keys};
use vibest_desktop::store::{Page, PanelMode};
use vibest_desktop::ui::live_terminal::Cores;
use vibest_state::project_tabs::terminal_tab_key;
use vibest_state::terminal_tabs::labels;

use crate::terminals::{default_core, shell, socket_of};
use crate::{frame, groups_of, no_start, open_on_core, open_window, press, snapshot_of, tab, until, with_screens};

/// Opens a list with its key, types a name and takes the first row.
pub fn find(cx: &mut TestAppContext, window: WindowHandle<Root>, key: &str, name: &str) {
    press(cx, window, key);
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input(name, cx))
        .unwrap();
    frame(cx, window);
    press(cx, window, "enter");
    frame(cx, window);
}

fn is_there(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &str) -> bool {
    let id = id.to_string();
    cx.update_window(window.into(), |_, window, _| window.try_find(id).is_some())
        .unwrap()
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
fn the_palette_keeps_what_ran_last_and_goes_with_the_keys_that_open_a_list(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    let recent = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.kept::<Vec<String>>("recentCommands"));
    // Its words find a command too.
    find(cx, window, "cmd-shift-p", "keybindings help");
    assert_eq!(recent(cx), Some(vec!["shortcuts.open".into()]));
    assert!(is_there(cx, window, "shortcut-panel.toggle"));

    // The key of another list opens that one in its place; its own key closes it, as the one for a tab does.
    let floats = |cx: &mut TestAppContext| {
        frame(cx, window);
        cx.update_window(window.into(), |_, window, cx| window.has_active_dialog(cx))
            .unwrap()
    };
    press(cx, window, "cmd-p");
    assert!(floats(cx) && !is_there(cx, window, "shortcut-panel.toggle"));
    press(cx, window, "cmd-p");
    assert!(!floats(cx));
    press(cx, window, "cmd-p");
    assert!(floats(cx));
    press(cx, window, "cmd-w");
    assert!(!floats(cx));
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
fn go_to_opens_the_terminal_that_is_typed(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let mut build = shell("t80", &labels(home.project.id()));
    build["title"] = "the build".into();
    let (_, _core) = default_core("go-to", vec![build]);
    let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("go-to")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), cores);
    let key = terminal_tab_key(&home.place.environment_id, "t80");
    until(cx, window, |window| window.try_find(format!("tab-{key}")).is_some());
    find(cx, window, "cmd-p", "the build");
    store.read_with(cx, |store, _| {
        assert_eq!(store.tab().map(|shown| shown.key()), Some(key));
    });
}

#[gpui_kit::test]
fn go_to_starts_on_what_is_on_screen(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let (window, store) = open_window(cx, snapshot);
    let shown = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.tab().map(|tab| tab.key()));
    let there = groups[1..].iter().find(|group| !group.tops.is_empty()).unwrap();
    store.update(cx, |store, cx| store.open(Page::Project(there.key.clone()), cx));
    frame(cx, window);
    let before = shown(cx);
    press(cx, window, "cmd-p");
    frame(cx, window);
    frame(cx, window);
    press(cx, window, "enter");
    frame(cx, window);
    assert!(before.is_some() && shown(cx) == before);
}

#[gpui_kit::test]
fn the_shortcuts_are_found_by_name_and_by_key(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    cx.update(|cx| {
        let entry = json!({ "command": "tab.select", "args": { "index": 12 } });
        keys::install(&Keys::from([("cmd-e".to_string(), entry)]), cx);
    });
    let (panel, sidebar) = ("shortcut-panel.toggle", "shortcut-sidebar.toggle");
    for (typed, is_panel, is_sidebar) in [("the panel", true, false), ("cmd-b", false, true)] {
        press(cx, window, "cmd-/");
        frame(cx, window);
        assert!(is_there(cx, window, panel) && is_there(cx, window, sidebar));
        assert!(is_there(cx, window, "shortcut-tab.select"), "the person's own");
        cx.update_window(window.into(), |_, window, cx| window.input(typed, cx))
            .unwrap();
        frame(cx, window);
        assert_eq!(is_there(cx, window, panel), is_panel, "{typed}");
        assert_eq!(is_there(cx, window, sidebar), is_sidebar, "{typed}");
        press(cx, window, "cmd-/");
        frame(cx, window);
    }
}

#[gpui_kit::test]
fn numbered_shortcuts_stand_alone_once_one_has_another_key(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    let names = ["project.select:1", "project.select:2", "project.select:3"];
    let listed = |cx: &mut TestAppContext| {
        press(cx, window, "cmd-/");
        frame(cx, window);
        let listed = names.map(|name| is_there(cx, window, &format!("shortcut-{name}")));
        press(cx, window, "escape");
        listed
    };
    assert_eq!(listed(cx), [true, false, false]);
    cx.update(|cx| keys::install(&Keys::from([("cmd-e".to_string(), "project.select:2".into())]), cx));
    assert_eq!(listed(cx), [true, true, true]);
}

#[gpui_kit::test]
fn the_shortcuts_are_those_of_the_page_once_a_command(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    press(cx, window, "cmd-/");
    frame(cx, window);
    let listed = |cx: &mut TestAppContext, name: &str| is_there(cx, window, &format!("shortcut-{name}"));
    for name in ["panel.toggle", "tab.select:1", "terminal.copy"] {
        assert!(listed(cx, name), "{name}");
    }
    // One tab, and it is a main session's, which has the title it gave itself and does not close.
    for name in ["tab.select:2", "tab.rename", "tab.close"] {
        assert!(!listed(cx, name), "{name}");
    }
    press(cx, window, "escape");
    press(cx, window, "cmd-t");
    frame(cx, window);
    press(cx, window, "cmd-/");
    frame(cx, window);
    assert!(listed(cx, "tab.close"), "the start page closes");

    // Where no project is on screen, its commands are not there either.
    press(cx, window, "escape");
    store.update(cx, |store, cx| store.open(Page::Attention, cx));
    frame(cx, window);
    press(cx, window, "cmd-/");
    frame(cx, window);
    assert!(listed(cx, "sidebar.toggle"));
    assert!(!listed(cx, "tab.close") && !listed(cx, "panel.toggle"));
}

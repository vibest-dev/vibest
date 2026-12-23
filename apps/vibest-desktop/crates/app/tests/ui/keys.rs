//! The window's keys.

use gpui_kit::TestAppContext;
use gpui_kit::test::TestWindowExt;
use serde_json::Value;
use vibest_desktop::keys::{self, Keys};
use vibest_desktop::store::{Page, PanelMode};
use vibest_state::project_tabs::{LiveTerminal, TabEntry};

use crate::{click, frame, groups_of, open_window, press, snapshot_of, tab};

#[gpui_kit::test]
fn the_keys_change_what_the_window_shows(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let (window, store) = open_window(cx, snapshot);
    press(cx, window, "ctrl-2");
    press(cx, window, "ctrl-1");
    press(cx, window, "cmd-2");
    press(cx, window, "cmd-b");
    press(cx, window, "cmd-shift-b");
    store.read_with(cx, |store, _| {
        assert_eq!(store.page(), &Page::Project(groups[0].key.clone()));
        let shown = store.tab().map(|shown| format!("tab-{}", shown.key()));
        assert_eq!(shown, Some(tab(&groups[0].tops[1])));
        assert!(!store.sidebar_open());
        assert_eq!(store.panel_mode(), PanelMode::Hidden);
    });
}

#[gpui_kit::test]
fn a_persons_keys_change_single_commands_and_leave_the_rest(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    let person = [
        ("cmd-b", keys::TERMINAL),
        ("cmd-j", "sidebar.toggle"),
        ("cmd-k", "no.such.command"),
    ];
    let person = Keys::from(person.map(|(key, name)| (key.to_string(), name.to_string())));
    assert_eq!(cx.update(|cx| keys::install(&person, cx)), ["cmd-k"]);
    for (key, open) in [("cmd-b", true), ("cmd-j", false), ("cmd-j", true)] {
        press(cx, window, key);
        assert_eq!(store.read_with(cx, |store, _| store.sidebar_open()), open, "{key}");
    }
    press(cx, window, "cmd-shift-b");
    assert_eq!(store.read_with(cx, |store, _| store.panel_mode()), PanelMode::Hidden);
}

#[gpui_kit::test]
fn a_terminals_tab_takes_a_name_and_closes(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (window, store) = open_window(cx, snapshot);
    let zsh = LiveTerminal {
        environment_id: group.tops[0].environment_id().into(),
        project_key: group.key.clone(),
        terminal_id: "t1".into(),
        title: "zsh".into(),
    };
    let key = zsh.key();
    store.update(cx, |store, cx| store.open_terminal(zsh, cx));
    let shown = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.tab().cloned()).unwrap();
    press(cx, window, "cmd-}");
    assert_eq!(format!("tab-{}", shown(cx).key()), tab(&group.tops[0]));
    press(cx, window, "cmd-{");
    assert_eq!(shown(cx).key(), key);

    press(cx, window, "f2");
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input("server", cx))
        .unwrap();
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(shown(cx).label(), "server");

    click(cx, window, format!("close-tab-{key}"));
    store.read_with(cx, |store, _| {
        assert!(store.tabs(&group.key).iter().map(TabEntry::key).all(|open| open != key));
    });
}

/// The layout gives Cmd-D back to the program in the terminal; here it splits a pane.
#[test]
fn the_keys_of_the_layout_do_the_same_here() {
    let file = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../vibest-herdr-app-layout/src/keys.json"
    );
    let layout: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let commands = keys::commands();
    for (key, name) in layout["layout:vibest"].as_object().unwrap() {
        let name = name.as_str().unwrap();
        let here = match name.split_once(':').unwrap_or((name, "")) {
            ("terminal", _) => continue,
            ("vibest-topbar.new", _) => "session.new".into(),
            ("vibest-topbar.tab", at) => format!("tab.select:{at}"),
            ("vibest-topbar.toggle-panel", _) => "panel.toggle".into(),
            ("vibest-sidebar.project", at) => format!("project.select:{at}"),
            ("vibest-sidebar.switch", _) => "project.switch".into(),
            ("vibest-sidebar.switch-back", _) => "project.switch-back".into(),
            ("vibest-sidebar.close_start_panel_or_space_tab", _) => "tab.close".into(),
            ("vibest-sidebar.close-pane", _) => "pane.close".into(),
            _ => panic!("{key} does {name} in the layout and nothing here"),
        };
        let command = commands.iter().find(|command| command.name == here).unwrap();
        assert!(command.keys.contains(key), "{key} is not a key of {here}");
    }
}

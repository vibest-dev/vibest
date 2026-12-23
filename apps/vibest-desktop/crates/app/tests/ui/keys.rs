//! The window's keys.

use gpui_kit::TestAppContext;
use vibest_desktop::keys::{self, Keys};
use vibest_desktop::store::{Page, PanelMode};

use crate::{groups_of, open_window, press, snapshot_of, tab};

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

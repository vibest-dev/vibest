//! The window's keys.

use gpui_kit::test::TestWindowExt;
use gpui_kit::{Action, AppContext as _, Modifiers, TestAppContext};
use serde_json::{Value, json};
use vibest_desktop::keys::{self, Keys, ResizePane, SelectAgent, SelectTab};
use vibest_desktop::store::{Page, PanelMode};
use vibest_desktop::terminal::keys as terminal;
use vibest_desktop::terminal::view::ScrollTarget;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;
use vibest_state::project_tabs::terminal_tab_key;
use vibest_state::split_layout::Side;
use vibest_state::terminal_tabs::{CoreTerminals, labels};

use crate::overlay::hold;
use crate::terminals::{channel, live, on_core, two_tabs, types};
use crate::{click, frame, groups_of, no_start, open_on, open_window, press, snapshot_of, tab, until, with_screens};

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
fn the_keys_go_from_agent_to_agent_through_all_projects(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let agents: Vec<String> = groups.iter().flat_map(|group| &group.tops).map(tab).collect();
    let (window, store) = open_window(cx, snapshot);
    let shown = |cx: &mut TestAppContext| store.read_with(cx, |store, _| format!("tab-{}", store.tab().unwrap().key()));
    assert_eq!(shown(cx), agents[0]);
    for agent in agents[1..].iter().chain([&agents[0]]) {
        press(cx, window, "cmd-]");
        assert_eq!(shown(cx), *agent);
    }
    press(cx, window, "cmd-[");
    assert_eq!(shown(cx), agents[agents.len() - 1]);
}

#[gpui_kit::test]
fn what_the_person_chooses_has_the_keyboard(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, cores) = on_core("keyboard", 1, |_| None);
    let group = two_tabs(&snapshot);
    let groups = groups_of(&snapshot);
    let is_other = |g: &ProjectGroup| g.key != group.key && !g.tops.is_empty();
    let other = groups.iter().position(is_other).expect("a second project");
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    let mut core = None;
    let mut types_into = |cx: &mut TestAppContext, key: &str, session: &Session| {
        until(cx, window, |window| {
            live(window) && channel(&attaches, session).is_some()
        });
        let core = core.get_or_insert_with(|| cores.recv().unwrap());
        types(cx, window, core, key, channel(&attaches, session).unwrap());
    };

    click(cx, window, format!("project-{}", group.key));
    types_into(cx, "a", &group.tops[0]);
    press(cx, window, &format!("ctrl-{}", other + 1));
    types_into(cx, "b", &groups[other].tops[0]);
    hold(cx, window, Modifiers::control());
    press(cx, window, "ctrl-tab");
    hold(cx, window, Modifiers::none());
    types_into(cx, "c", &group.tops[0]);
    press(cx, window, "cmd-t");
    frame(cx, window);
    press(cx, window, "cmd-2");
    types_into(cx, "d", &group.tops[1]);

    // The menu of its tab, and the question that opens from there, give it back.
    let on = tab(&group.tops[1]);
    cx.update_window(window.into(), |_, window, cx| window.right_click(on, cx))
        .unwrap();
    frame(cx, window);
    click(cx, window, "tab-menu-rename");
    until(cx, window, |window| window.try_find("ok").is_some());
    press(cx, window, "enter");
    until(cx, window, |window| window.try_find("ok").is_none());
    types_into(cx, "e", &group.tops[1]);
}

#[gpui_kit::test]
fn a_persons_keys_change_single_commands_and_leave_the_rest(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    let person = [
        ("cmd-b", keys::TERMINAL),
        ("cmd-j", "sidebar.toggle"),
        ("cmd-k", "no.such.command"),
    ];
    let person = Keys::from(person.map(|(key, name)| (key.to_string(), name.into())));
    assert_eq!(
        cx.update(|cx| keys::install(&person, cx)),
        ["cmd-k: there is no command no.such.command"]
    );
    for (key, open) in [("cmd-b", true), ("cmd-j", false), ("cmd-j", true)] {
        press(cx, window, key);
        assert_eq!(store.read_with(cx, |store, _| store.sidebar_open()), open, "{key}");
    }
    press(cx, window, "cmd-shift-b");
    assert_eq!(store.read_with(cx, |store, _| store.panel_mode()), PanelMode::Hidden);
}

#[test]
fn an_entry_can_give_a_command_what_it_takes() {
    let left = ResizePane {
        side: Side::Left,
        px: 80.,
    };
    let entries: [(Value, &dyn Action); 7] = [
        (json!("tab.select:12"), &SelectTab(12)),
        (
            json!({ "command": "agent.select", "args": { "index": 3 } }),
            &SelectAgent(3),
        ),
        (
            json!({ "command": "pane.resize", "args": { "direction": "left", "px": 80 } }),
            &left,
        ),
        (
            json!({ "command": "terminal.scroll", "args": { "pages": -2 } }),
            &terminal::Scroll(ScrollTarget::Pages(-2.)),
        ),
        (
            json!({ "command": "terminal.adjust-selection", "args": { "direction": "line-end" } }),
            &terminal::Extend("line_end"),
        ),
        (json!("terminal.send-key:ctrl-l"), &terminal::SendKey("ctrl-l".into())),
        (json!("send:make: all\r"), &terminal::Send("make: all\r".into())),
    ];
    for (entry, action) in entries {
        let command = keys::command_of(&entry).unwrap().expect("a command");
        assert!(command.action.partial_eq(action), "{entry} runs {:?}", command.action);
    }
    for (entry, why) in [
        (
            json!({ "command": "tab.close", "args": { "now": 1 } }),
            "tab.close takes no arguments",
        ),
        (
            json!({ "command": "tab.select", "args": { "at": 1 } }),
            r#"tab.select takes index, not {"at":1}"#,
        ),
        (
            json!("terminal.scroll:left"),
            r#"terminal.scroll takes to, lines, pages, not {"to":"left"}"#,
        ),
    ] {
        assert_eq!(keys::command_of(&entry).err().as_deref(), Some(why));
    }
}

#[gpui_kit::test]
fn the_keys_step_through_the_tabs_and_name_a_terminal(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (window, store) = open_window(cx, snapshot);
    let home = &group.members[0];
    let zsh = json!({
        "address": "t90", "state": "live", "created_ms": 1, "cwd": "/", "labels": labels(home.project.id()),
    });
    let key = terminal_tab_key(&home.place.environment_id, "t90");
    store.update(cx, |store, cx| {
        let put = |terminals: &mut CoreTerminals| {
            terminals.put(&zsh);
            true
        };
        store.change_terminals(put, cx);
        store.select_tab(&group.key, &key, cx);
    });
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

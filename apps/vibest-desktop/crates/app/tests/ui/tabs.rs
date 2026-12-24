//! The menu of a tab, and stopping a session.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Entity, TestAppContext, WindowHandle};
use serde_json::{Value, json};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::store::Store;
use vibest_desktop::ui::workspace::tabs::cards;
use vibest_state::groups::ProjectGroup;
use vibest_state::project_tabs::{session_tab_key, terminal_tab_key};
use vibest_state::split_layout::Side;
use vibest_state::terminal_tabs::{CoreTerminals, labels};

use crate::{
    click, fixture, frame, groups_of, no_start, open_on, open_window, press, snapshot_from, snapshot_of, tab, until,
    with_screens,
};

/// The window on a project whose session has agents that run in herdr-core too.
fn open(cx: &mut TestAppContext) -> (FakeVibestd, ProjectGroup, WindowHandle<Root>, Entity<Store>) {
    let mut machines = fixture("machines");
    for step in machines["steps"].as_array_mut().unwrap() {
        let sessions = step.pointer_mut("/lists/sessions").and_then(Value::as_array_mut);
        for (at, session) in sessions.into_iter().flatten().enumerate() {
            session["terminal"] = json!({ "runtime": "hc", "target": { "address": format!("t{at}") } });
        }
    }
    let snapshot = snapshot_from(&machines);
    let group = groups_of(&snapshot).remove(0);
    let vibestd = with_screens(&snapshot);
    for session in &group.sessions {
        let stop = format!("POST /api/session/{}/stop", session.id());
        vibestd
            .data()
            .answers
            .insert(stop, json!({ "sessionId": session.id() }));
    }
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    (vibestd, group, window, store)
}

/// Opens the menu of a tab and chooses a row.
fn choose(cx: &mut TestAppContext, window: WindowHandle<Root>, tab: &str, row: &str) {
    let tab = tab.to_string();
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.right_click(tab, cx))
        .unwrap();
    frame(cx, window);
    click(cx, window, format!("tab-menu-{row}"));
    frame(cx, window);
}

/// The keys of the tabs of a project, in the order of the row.
fn row(cx: &mut TestAppContext, store: &Entity<Store>, group: &ProjectGroup) -> Vec<String> {
    let keys = |store: &Store| store.tabs(&group.key).iter().map(|tab| tab.key()).collect();
    store.read_with(cx, |store, _| keys(store))
}

/// The sessions vibestd was asked to stop, in order.
fn stopped(vibestd: &FakeVibestd) -> Vec<String> {
    let requests = vibestd.data().requests.clone();
    let stops = requests.iter().filter_map(|request| {
        let session = request.path.strip_prefix("/api/session/")?.strip_suffix("/stop")?;
        Some(session.to_string())
    });
    stops.collect()
}

#[gpui_kit::test]
fn a_session_stops_with_its_agents_after_a_yes(cx: &mut TestAppContext) {
    let (vibestd, group, window, _) = open(cx);
    let main = &group.tops[0];
    let agents = group.sessions.iter().filter(|s| {
        let own = s.parent.as_deref() == Some(main.id());
        own && s.environment_id() == main.environment_id()
    });
    let mut wanted: Vec<String> = agents.map(|s| s.id().to_string()).collect();
    assert!(!wanted.is_empty(), "the session has agents that run");
    wanted.push(main.id().into());

    choose(cx, window, &tab(main), "stop");
    assert!(stopped(&vibestd).is_empty(), "it asks first");
    click(cx, window, "cancel");
    until(cx, window, |window| window.try_find("ok").is_none());
    assert!(stopped(&vibestd).is_empty());

    // One that does not stop does not keep the others.
    let refusal = json!({ "_tag": "SessionNotFound", "message": "it ended by itself" });
    let first = format!("POST /api/session/{}/stop", wanted[0]);
    vibestd.data().answers.insert(first, refusal);
    choose(cx, window, &tab(main), "stop");
    click(cx, window, "ok");
    frame(cx, window);
    assert_eq!(stopped(&vibestd), wanted);
}

#[gpui_kit::test]
fn a_session_without_agents_stops_at_once(cx: &mut TestAppContext) {
    let (vibestd, group, window, store) = open(cx);
    let main = &group.tops[0];
    let agent = group.sessions.iter().find(|s| s.parent.as_deref() == Some(main.id()));
    let agent = agent.unwrap();
    store.update(cx, |store, cx| {
        store.open_session(agent.environment_id(), agent.id(), cx);
    });
    choose(cx, window, &tab(agent), "stop");
    assert_eq!(stopped(&vibestd), [agent.id()]);
}

#[gpui_kit::test]
fn the_keyboard_goes_along_the_tabs(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (window, store) = open_window(cx, snapshot);
    // One without a terminal, which would take the keyboard from its tab.
    let agent = group
        .sessions
        .iter()
        .find(|s| s.parent.is_some() && s.session.terminal.is_none());
    let agent = agent.unwrap();
    store.update(cx, |store, cx| {
        store.open_session(agent.environment_id(), agent.id(), cx);
    });
    click(cx, window, tab(agent));
    press(cx, window, "home");
    press(cx, window, "enter");
    store.read_with(cx, |store, _| {
        assert_eq!(store.tab(), store.tabs(&group.key).first());
        assert_ne!(format!("tab-{}", store.tab().unwrap().key()), tab(agent));
    });
}

#[gpui_kit::test]
fn the_menu_copies_the_id_of_a_session(cx: &mut TestAppContext) {
    let (_, group, window, _) = open(cx);
    choose(cx, window, &tab(&group.tops[0]), "copy-id");
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(copied.as_deref(), Some(group.tops[0].id()));
}

#[gpui_kit::test]
fn a_terminals_menu_closes_the_other_tabs_that_can_close(cx: &mut TestAppContext) {
    let (_, group, window, store) = open(cx);
    let main = &group.tops[0];
    let agent = group.sessions.iter().find(|s| s.parent.as_deref() == Some(main.id()));
    let agent = agent.unwrap();
    let zsh = json!({
        "address": "t90", "state": "live", "created_ms": 1, "cwd": "/",
        "labels": labels(group.members[0].project.id()),
    });
    let terminal = terminal_tab_key(&group.members[0].place.environment_id, "t90");
    store.update(cx, |store, cx| {
        let put = |terminals: &mut CoreTerminals| {
            terminals.put(&zsh);
            true
        };
        store.change_terminals(put, cx);
        store.open_session(agent.environment_id(), agent.id(), cx);
    });
    choose(cx, window, &format!("tab-{terminal}"), "close-others");
    let keys: Vec<String> = store.read_with(cx, |store, _| {
        store.tabs(&group.key).iter().map(|tab| tab.key()).collect()
    });
    assert!(keys.contains(&terminal));
    assert!(!keys.contains(&session_tab_key(agent.environment_id(), agent.id())));
    assert!(
        keys.contains(&session_tab_key(main.environment_id(), main.id())),
        "a running main session keeps its tab"
    );
}

#[gpui_kit::test]
fn a_tab_is_dragged_and_named(cx: &mut TestAppContext) {
    let (_, group, window, store) = open(cx);
    let [first, second] = [0, 1].map(|at| {
        let top = &group.tops[at];
        session_tab_key(top.environment_id(), top.id())
    });
    assert_eq!(row(cx, &store, &group), [first.clone(), second.clone()]);
    cx.update_window(window.into(), |_, window, cx| {
        window.drag_to(format!("tab-{second}"), format!("tab-{first}"), cx);
    })
    .unwrap();
    assert_eq!(row(cx, &store, &group), [second, first.clone()]);

    cx.update_window(window.into(), |_, window, cx| {
        window.double_click(format!("tab-{first}"), cx);
    })
    .unwrap();
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input("release", cx))
        .unwrap();
    press(cx, window, "enter");
    frame(cx, window);
    store.read_with(cx, |store, _| {
        let shown = store.tab().unwrap();
        assert_eq!((shown.key(), shown.label()), (first, "release"));
    });
}

#[gpui_kit::test]
fn a_tab_is_put_away_and_chosen_again(cx: &mut TestAppContext) {
    let (_, group, window, store) = open(cx);
    let before = row(cx, &store, &group);
    let key = before[0].clone();
    choose(cx, window, &format!("tab-{key}"), "put-away");
    assert_eq!(row(cx, &store, &group), before[1..]);
    click(cx, window, "tabs-away");
    frame(cx, window);
    click(cx, window, format!("listed-{key}"));
    frame(cx, window);
    assert_eq!(row(cx, &store, &group).len(), before.len());
    store.read_with(cx, |store, _| {
        assert_eq!(store.tab().unwrap().key(), key);
        assert!(store.away(&group.key).is_empty());
    });
}

#[gpui_kit::test]
fn a_terminal_that_was_put_away_comes_back_once_it_needs_the_person(cx: &mut TestAppContext) {
    let (_, group, _, store) = open(cx);
    let home = &group.members[0];
    let key = terminal_tab_key(&home.place.environment_id, "t90");
    let says = |cx: &mut TestAppContext, status: Value| {
        let record = json!({
            "address": "t90", "state": "live", "created_ms": 1, "cwd": "/",
            "labels": labels(home.project.id()), "status": status,
        });
        store.update(cx, |store, cx| {
            let put = |terminals: &mut CoreTerminals| {
                terminals.put(&record);
                true
            };
            store.change_terminals(put, cx);
        });
    };
    says(cx, Value::Null);
    store.update(cx, |store, cx| store.put_away(&group.key, &key, cx));
    assert!(!row(cx, &store, &group).contains(&key));
    says(cx, json!({ "state": "blocked" }));
    assert!(row(cx, &store, &group).contains(&key));
}

#[gpui_kit::test]
fn the_tabs_that_do_not_fit_are_listed_at_their_end(cx: &mut TestAppContext) {
    let (_, group, window, store) = open(cx);
    let home = &group.members[0];
    store.update(cx, |store, cx| {
        let put = |terminals: &mut CoreTerminals| {
            for at in 0..12 {
                terminals.put(&json!({
                    "address": format!("t{}", 90 + at), "state": "live", "created_ms": at, "cwd": "/",
                    "labels": labels(home.project.id()),
                }));
            }
            true
        };
        store.change_terminals(put, cx);
    });
    until(cx, window, |window| window.try_find("tabs-after").is_some());
    click(cx, window, "tabs-after");
    frame(cx, window);
    let last = terminal_tab_key(&home.place.environment_id, "t101");
    click(cx, window, format!("listed-{last}"));
    until(cx, window, |window| {
        window.try_find("tabs-before").is_some() && window.try_find("tabs-after").is_none()
    });
    store.read_with(cx, |store, _| assert_eq!(store.tab().unwrap().key(), last));
}

#[gpui_kit::test]
fn a_tab_shows_what_runs_in_each_of_its_panes(cx: &mut TestAppContext) {
    let (_, group, window, store) = open(cx);
    let main = &group.tops[0];
    let runs = |address: &str, argv: &[&str]| {
        json!({
            "address": address, "state": "live", "created_ms": 1, "cwd": "/",
            "labels": labels(group.members[0].project.id()),
            "foreground": { "pid": 2, "name": argv[0], "argv": argv, "cwd": "/" },
        })
    };
    let say = |cx: &mut TestAppContext, record: Value| {
        store.update(cx, |store, cx| {
            let put = |terminals: &mut CoreTerminals| {
                terminals.put(&record);
                true
            };
            store.change_terminals(put, cx);
        });
    };
    let shown = |cx: &mut TestAppContext| {
        frame(cx, window);
        store.read_with(cx, |store, _| {
            let shown = cards(store, &group, store.tab().unwrap());
            shown.into_iter().map(|(_, app)| app.id).collect::<Vec<_>>()
        })
    };
    let key = session_tab_key(main.environment_id(), main.id());
    store.update(cx, |store, cx| store.select_tab(&group.key, &key, cx));
    let harness = shown(cx);

    // A shell beside the session has the keyboard, then an editor runs in it.
    let beside = terminal_tab_key(&group.members[0].place.environment_id, "t90");
    say(cx, runs("t90", &["-zsh"]));
    store.update(cx, |store, cx| {
        store.change_splits(
            |splits| splits.change(&key, |tab| tab.split(&key, Side::Right, &beside)),
            cx,
        );
    });
    assert_eq!(shown(cx), ["shell", harness[0]]);
    say(cx, runs("t90", &["vim", "notes.md"]));
    assert_eq!(shown(cx), ["vim", harness[0]]);
}

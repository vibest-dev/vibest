//! The machines: added, connected, removed, and their icons.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use gpui_kit::component::WindowExt;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use serde_json::json;
use vibest_api::types::{EnvironmentInfo, EnvironmentInfoKind, EnvironmentInfoStatus};
use vibest_desktop::live::Snapshot;
use vibest_desktop::ui::live_terminal::Cores;
use vibest_desktop::ui::overlay::machine;
use vibest_state::model::hc_machine;

use crate::settings::show_page;
use crate::terminals::{asked, default_core, socket_of};
use crate::{click, frame, no_start, open_on, open_on_core, open_window, press, snapshot_of, until, with_screens};

const ADD: &str = "POST /api/environment";

fn unreachable(snapshot: &Snapshot) -> &EnvironmentInfo {
    let mut environments = snapshot.state.environments.iter();
    let down = environments.find(|environment| environment.status == EnvironmentInfoStatus::Unreachable);
    down.unwrap()
}

#[gpui_kit::test]
fn a_machine_is_added_by_its_address(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    let old =
        "vibest is not installed on box; vibest environment add box --ssh me@box --install installs this version there";
    let refusal = json!({ "_tag": "EnvironmentIncompatible", "message": old });
    vibestd.data().answers.insert(ADD.into(), refusal);
    let added = json!({ "environment": unreachable(&snapshot), "notes": [] });
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    cx.update_window(window.into(), |_, window, cx| machine::open(store, window, cx))
        .unwrap();
    frame(cx, window);
    let type_in = |text: &str, cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, cx| window.input(text, cx))
            .unwrap();
    };
    type_in("box", cx);
    press(cx, window, "tab");
    type_in("me@box", cx);
    press(cx, window, "enter");
    frame(cx, window);
    click(cx, window, "copy-install");
    let copied = cx.read_from_clipboard().and_then(|copied| copied.text());
    assert_eq!(
        copied.as_deref(),
        Some("vibest environment add box --ssh me@box --install")
    );

    vibestd.data().answers.insert(ADD.into(), added);
    click(cx, window, "ok");
    frame(cx, window);
    let asked = vibestd.asked(ADD);
    let target = json!({ "type": "ssh", "destination": "me@box" });
    assert_eq!(asked[1].body, Some(json!({ "name": "box", "target": target })));
    cx.update_window(window.into(), |_, window, cx| {
        assert!(!window.has_active_dialog(cx), "the dialog is gone");
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_advice_is_for_the_address_that_got_it_and_the_form_waits_for_the_terminal(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    let refusal = json!({ "_tag": "EnvironmentIncompatible", "message": "vibest is not installed; use --install" });
    vibestd.data().answers.insert(ADD.into(), refusal);
    let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("install")));
    let (window, store) = open_on_core(cx, &vibestd, snapshot, no_start(), cores);
    cx.update_window(window.into(), |_, window, cx| machine::open(store, window, cx))
        .unwrap();
    frame(cx, window);
    let type_in = |text: &str, cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, cx| window.input(text, cx))
            .unwrap();
        frame(cx, window);
    };
    let offers = |cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, _| window.try_find("install").is_some())
            .unwrap()
    };
    type_in("box", cx);
    press(cx, window, "tab");
    type_in("me@a", cx);
    press(cx, window, "enter");
    frame(cx, window);
    assert!(offers(cx));
    type_in("bc", cx);
    assert!(!offers(cx), "that was for me@a");
    press(cx, window, "enter");
    frame(cx, window);

    // No herdr-core answers yet.
    click(cx, window, "install");
    until(cx, window, |window| window.try_find("refused").is_some());
    assert!(offers(cx), "the form is still there");
    let (calls, _core) = default_core("install", vec![]);
    click(cx, window, "install");
    until(cx, window, |window| window.try_find("install").is_none());
    let line = asked(&calls, "terminal.run")[0]["line"].to_string();
    assert!(
        line.contains("vibest environment add box --ssh me@abc --install;"),
        "{line}"
    );
}

#[gpui_kit::test]
fn a_machine_logs_in_from_its_page_in_a_terminal(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let mut snapshot = Snapshot::clone(&snapshot_of("machines"));
    let id = unreachable(&snapshot).environment_id.clone();
    let mut machines = snapshot.state.environments.iter_mut();
    let machine = machines.find(|machine| machine.environment_id == id).unwrap();
    machine.status = EnvironmentInfoStatus::NeedsLogin;
    let login = format!("vibest environment login {}", machine.name.as_str());
    let snapshot = Arc::new(snapshot);
    let (calls, _core) = default_core("login", vec![]);
    let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("login")));
    let (window, _) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), cores);
    show_page(cx, window, "Machines");
    click(cx, window, format!("copy-login-{}", id.as_str()));
    let copied = cx.read_from_clipboard().and_then(|copied| copied.text());
    assert_eq!(copied.as_ref(), Some(&login));
    click(cx, window, format!("login-{}", id.as_str()));
    until(cx, window, |_| asked(&calls, "terminal.run").len() == 1);
    let line = asked(&calls, "terminal.run")[0]["line"].to_string();
    assert!(line.contains(&format!("{login};")), "{line}");
    // It is on screen once the window reads it.
    until(cx, window, |_| {
        asked(&calls, "terminal.attach")
            .iter()
            .any(|attach| attach["terminal"] == "t90")
    });
}

#[gpui_kit::test]
fn an_older_herdr_core_is_updated_from_the_machines_page(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let mut machines = snapshot.state.environments.iter();
    let mini = machines.find(|machine| hc_machine(machine).is_some()).unwrap();
    let update = format!("update-core-{}", mini.environment_id.as_str());
    let (calls, _core) = default_core("older", vec![]);
    let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("older")));
    let (window, _) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), cores);
    show_page(cx, window, "Machines");
    until(cx, window, |window| window.try_find(update.clone()).is_some());
    click(cx, window, "copy-linger-mini-hc");
    let copied = cx.read_from_clipboard().and_then(|copied| copied.text());
    assert_eq!(copied.as_deref(), Some("sudo loginctl enable-linger -- me"));
    // The message lies over the buttons.
    cx.update_window(window.into(), |_, window, cx| window.clear_notifications(cx))
        .unwrap();
    frame(cx, window);
    cx.executor().advance_clock(Duration::from_secs(1));
    frame(cx, window);
    click(cx, window, update);
    until(cx, window, |_| asked(&calls, "terminal.run").len() == 1);
    let line = asked(&calls, "terminal.run")[0]["line"].to_string();
    assert!(line.contains("hc machine update mini-hc;"), "{line}");
}

#[gpui_kit::test]
fn a_host_of_the_ssh_config_fills_the_form(cx: &mut TestAppContext) {
    fn home() -> PathBuf {
        std::env::temp_dir().join(format!("vibest-ssh-form-{}", std::process::id()))
    }
    std::fs::create_dir_all(home().join(".ssh")).unwrap();
    std::fs::write(home().join(".ssh/config"), "Host box\n  HostName 10.0.0.7\n").unwrap();
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    let added = json!({ "environment": unreachable(&snapshot), "notes": [] });
    vibestd.data().answers.insert(ADD.into(), added);
    let cores = Cores::new(|name| (name == "HOME").then(|| home().to_string_lossy().into_owned()));
    let (window, store) = open_on_core(cx, &vibestd, snapshot, no_start(), cores);
    cx.update_window(window.into(), |_, window, cx| machine::open(store, window, cx))
        .unwrap();
    frame(cx, window);
    click(cx, window, "ssh-host-box");
    click(cx, window, "ok");
    frame(cx, window);
    let target = json!({ "type": "ssh", "destination": "box" });
    let body = json!({ "name": "box", "target": target });
    assert_eq!(vibestd.asked(ADD)[0].body, Some(body));
    std::fs::remove_dir_all(home()).unwrap();
}

#[gpui_kit::test]
fn a_machine_says_that_it_needs_a_login_until_it_has_one(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let id = unreachable(&snapshot).environment_id.clone();
    let mut asks = Snapshot::clone(&snapshot);
    let mut machines = asks.state.environments.iter_mut();
    let machine = machines.find(|machine| machine.environment_id == id).unwrap();
    machine.status = EnvironmentInfoStatus::NeedsLogin;
    let login = format!("vibest environment login {}", machine.name.as_str());
    let (window, store) = open_window(cx, snapshot.clone());
    store.update(cx, |store, cx| store.set(Arc::new(asks), cx));
    until(cx, window, |window| window.try_find("machine-login").is_some());
    // It comes sliding in.
    cx.executor().advance_clock(Duration::from_secs(1));
    click(cx, window, "copy-machine-login");
    let copied = cx.read_from_clipboard().and_then(|copied| copied.text());
    assert_eq!(copied, Some(login));
    store.update(cx, |store, cx| store.set(snapshot, cx));
    until(cx, window, |window| window.try_find("machine-login").is_none());
}

#[gpui_kit::test]
fn a_machine_is_connected_and_removed(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    let down = unreachable(&snapshot).clone();
    let id = down.environment_id.to_string();
    let connect = format!("POST /api/environment/{id}/connect");
    let remove = format!("DELETE /api/environment/{id}");
    vibestd.data().answers.insert(connect.clone(), json!(down));
    let removed = json!({ "environmentId": id, "name": "devbox", "notes": [] });
    vibestd.data().answers.insert(remove.clone(), removed);
    let (window, _) = open_on(cx, &vibestd, snapshot, no_start());
    show_page(cx, window, "Machines");
    click(cx, window, format!("connect-{id}"));
    frame(cx, window);
    assert_eq!(vibestd.asked(&connect).len(), 1);
    click(cx, window, format!("remove-{id}"));
    frame(cx, window);
    assert!(vibestd.asked(&remove).is_empty(), "it asks first");
    click(cx, window, "ok");
    frame(cx, window);
    assert_eq!(vibestd.asked(&remove).len(), 1);
}

#[gpui_kit::test]
fn a_chosen_icon_stays_with_the_machine(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let id = unreachable(&snapshot).environment_id.to_string();
    let (_, store) = open_window(cx, snapshot.clone());
    store.update(cx, |store, cx| {
        store.choose_machine_kind(&id, EnvironmentInfoKind::Laptop, cx);
        // vibestd says what it said before.
        store.set(snapshot, cx);
        assert_eq!(store.machine_kind(&id), EnvironmentInfoKind::Laptop);
        assert_eq!(store.saved()["machineIcons"], json!({ (id): "laptop" }));
    });
}

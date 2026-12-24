//! The sidebar.

use std::sync::Arc;
use std::time::Duration;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Modifiers, TestAppContext, VisualTestContext, WindowHandle};
use serde_json::{Value, json};
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::live::Snapshot;
use vibest_desktop::store::Page;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, frame, groups_of, no_start, open_on, open_window, press, snapshot_of, until, with_screens};

#[gpui_kit::test]
fn the_sidebar_opens_a_project_merged_across_machines_and_its_tabs(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let merged = groups
        .iter()
        .find(|g| g.members.len() > 1)
        .expect("a project on two machines");
    let key = merged.key.clone();
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{key}"), cx);
        assert_eq!(store.read(cx).page(), &Page::Project(key));
        assert!(store.read(cx).shows(PanelTab::Overview));
        for (tab, page) in [("tab-agents", PanelTab::Agents), ("tab-issues", PanelTab::Issues)] {
            window.click(tab, cx);
            assert!(store.read(cx).shows(page));
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_machine_that_needs_a_login_offers_the_command(cx: &mut TestAppContext) {
    let mut snapshot = Snapshot::clone(&snapshot_of("machines"));
    let machine = &mut snapshot.state.environments[0];
    machine.status = EnvironmentInfoStatus::NeedsLogin;
    let copy = format!("machine-login-copy-{}", machine.environment_id.as_str());
    let login = format!("vibest environment login {}", machine.name.as_str());
    let (window, _) = open_window(cx, Arc::new(snapshot));
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(copy, cx);
        assert_eq!(cx.read_from_clipboard().and_then(|item| item.text()), Some(login));
    })
    .unwrap();
}

/// Opens the menu of the right mouse button on a project, and presses these keys in it.
fn choose(cx: &mut TestAppContext, window: WindowHandle<Root>, project: &str, keys: &[&str]) {
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| {
        window.right_click(format!("project-{project}"), cx);
    })
    .unwrap();
    until(cx, window, |window| window.try_find("popup-menu").is_some());
    for key in keys {
        press(cx, window, key);
    }
    frame(cx, window);
}

/// What vibestd was sent with the calls to this path.
fn sent(vibestd: &FakeVibestd, path: &str) -> Vec<Option<Value>> {
    let data = vibestd.data();
    let calls = data.requests.iter().filter(|request| request.path == path);
    calls.map(|request| request.body.clone()).collect()
}

#[gpui_kit::test]
fn a_folder_is_added_and_its_project_opens_once_it_is_listed(cx: &mut TestAppContext) {
    let listed = snapshot_of("machines");
    let group = groups_of(&listed)
        .into_iter()
        .find(|group| group.members.len() == 1 && group.members[0].place.label.is_none())
        .expect("a project of this machine alone");
    let project = group.members[0].project.clone();
    let mut before = Snapshot::clone(&listed);
    before.state.projects.retain(|other| *other != project);
    before
        .state
        .sessions
        .retain(|session| session.session.project_id.as_str() != project.id());
    let vibestd = with_screens(&listed);
    vibestd.data().answers.insert(
        "POST /api/project/location".into(),
        serde_json::to_value(&project.project).unwrap(),
    );
    let (window, store) = open_on(cx, &vibestd, Arc::new(before), no_start());
    click(cx, window, "add-project");
    let folder = project.project.directory.clone();
    cx.simulate_path_prompt_response(|_| Some(vec![folder.clone().into()]));
    frame(cx, window);
    assert_eq!(
        sent(&vibestd, "/api/project/location"),
        [Some(json!({ "directory": folder }))]
    );
    store.update(cx, |store, cx| store.set(listed, cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.page().clone()),
        Page::Project(group.key)
    );
}

#[gpui_kit::test]
fn the_button_on_a_project_opens_its_start_page(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let key = groups_of(&snapshot)[1].key.clone();
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.hover(format!("project-{key}"), cx);
        window.render_frame(cx);
        window.click(format!("new-session-{key}"), cx);
        let store = store.read(cx);
        assert_eq!(store.page(), &Page::Project(key));
        assert!(store.start().is_some());
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_projects_menu_copies_its_path(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (window, _) = open_window(cx, snapshot);
    choose(cx, window, &group.key, &["down", "down", "enter"]);
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(copied, Some(group.members[0].project.project.directory.clone()));
}

#[gpui_kit::test]
fn archiving_a_project_with_live_sessions_asks_first(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot)
        .into_iter()
        .find(|group| group.members.len() == 1)
        .expect("a project on one machine");
    let id = group.members[0].project.id().to_string();
    let path = format!("/api/project/{id}/archive");
    let vibestd = with_screens(&snapshot);
    let refused = json!({
        "_tag": "ProjectArchiveRefused",
        "message": "It has live sessions.",
        "reason": { "type": "live_sessions" },
    });
    vibestd.data().answers.insert(format!("POST {path}"), refused);
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    click(cx, window, format!("project-{}", group.key));
    // Up from no item goes to the last one.
    choose(cx, window, &group.key, &["up", "enter"]);
    until(cx, window, |window| window.try_find("ok").is_some());
    let archived = json!({
        "projectId": id,
        "archivedSessionIds": [],
        "keptWorktrees": [],
        "pausedAutomationIds": [],
    });
    vibestd.data().answers.insert(format!("POST {path}"), archived);
    click(cx, window, "ok");
    frame(cx, window);
    let bodies = sent(&vibestd, &path);
    assert_eq!(bodies.len(), 2);
    assert_eq!(bodies[1], Some(json!({ "force": true })));
    assert_eq!(store.read_with(cx, |store, _| store.page().clone()), Page::Home);
}

#[gpui_kit::test]
fn the_projects_show_their_numbers_while_control_is_held(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let number = format!("project-number-{}", groups_of(&snapshot)[0].key);
    let (window, _) = open_window(cx, snapshot);
    frame(cx, window);
    let hold = |cx: &mut TestAppContext, held: Modifiers| {
        VisualTestContext::from_window(window.into(), cx).simulate_modifiers_change(held);
        cx.run_until_parked();
        cx.executor().advance_clock(Duration::from_secs(2));
        frame(cx, window);
        cx.update_window(window.into(), |_, window, _| window.try_find(number.clone()).is_some())
            .unwrap()
    };
    assert!(hold(cx, Modifiers::control()));
    assert!(!hold(cx, Modifiers::none()));
}

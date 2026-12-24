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
use vibest_desktop::settings::{self, Marks};
use vibest_desktop::store::Page;
use vibest_desktop::ui::live_terminal::Cores;
use vibest_state::mark::COLORS;
use vibest_state::panel_tabs::PanelTab;

use crate::terminals::{asked, default_core, socket_of};
use crate::{
    click, frame, groups_of, no_start, open_on, open_on_core, open_window, press, snapshot_of, until, with_screens,
};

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
fn a_machine_logs_in_and_upgrades_in_a_terminal(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let (here, machines) = (&snapshot.state.local_environment_id, &snapshot.state.environments);
    let mut ids = machines.iter().map(|machine| machine.environment_id.as_str());
    let at = ids.position(|id| Some(id) != here.as_deref()).unwrap();
    let (name, id) = (machines[at].name.as_str(), machines[at].environment_id.as_str());
    let run = format!("machine-run-{id}");
    let needs = |status: EnvironmentInfoStatus, why: String| {
        let mut snapshot = Snapshot::clone(&snapshot);
        let machine = &mut snapshot.state.environments[at];
        (machine.status, machine.why) = (status, Some(why));
        Arc::new(snapshot)
    };
    let login = needs(EnvironmentInfoStatus::NeedsLogin, String::new());
    let why = format!("{name} runs vibest 0.1.0; run vibest environment upgrade {name}");
    let upgrade = needs(EnvironmentInfoStatus::NeedsUpgrade, why);

    let (calls, _core) = default_core("machine", vec![]);
    let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("machine")));
    let (window, store) = open_on_core(cx, &with_screens(&login), login, no_start(), cores);
    let runs = |cx: &mut TestAppContext, times: usize, command: String| {
        frame(cx, window);
        click(cx, window, run.clone());
        until(cx, window, |_| asked(&calls, "terminal.run").len() == times);
        let line = asked(&calls, "terminal.run").pop().unwrap()["line"].to_string();
        assert!(line.contains(&format!("vibest environment {command};")), "{line}");
    };
    runs(cx, 1, format!("login {name}"));
    frame(cx, window);
    click(cx, window, format!("copy-{run}"));
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(copied, Some(format!("vibest environment login {name}")));
    store.update(cx, |store, cx| store.set(upgrade, cx));
    runs(cx, 2, format!("upgrade {id}"));
}

#[gpui_kit::test]
fn the_settings_say_how_a_project_is_marked(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let dot = format!("project-dot-{}", groups_of(&snapshot)[0].key);
    let (window, _) = open_window(cx, snapshot);
    for marks in [Marks::Color, Marks::Letter] {
        cx.update(|cx| settings::change(cx, |settings| settings.project_marks = marks));
        frame(cx, window);
        cx.update_window(window.into(), |_, window, _| {
            assert_eq!(window.try_find(dot.clone()).is_some(), marks == Marks::Color);
        })
        .unwrap();
    }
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
fn the_page_without_a_project_adds_one(cx: &mut TestAppContext) {
    let listed = snapshot_of("machines");
    let mut none = Snapshot::clone(&listed);
    none.state.projects.clear();
    none.state.sessions.clear();
    let vibestd = with_screens(&listed);
    let project = serde_json::to_value(&listed.state.projects[0].project).unwrap();
    let path = "/api/project/location";
    vibestd.data().answers.insert(format!("POST {path}"), project);
    let (window, _) = open_on(cx, &vibestd, Arc::new(none), no_start());
    click(cx, window, "add-first-project");
    cx.simulate_path_prompt_response(|_| Some(vec!["/work/new".into()]));
    frame(cx, window);
    assert_eq!(sent(&vibestd, path), [Some(json!({ "directory": "/work/new" }))]);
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
fn a_project_keeps_the_colour_chosen_in_its_menu(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (window, store) = open_window(cx, snapshot);
    // Up from no item goes to the last one, which archives it.
    choose(cx, window, &group.key, &["up", "up", "right", "enter"]);
    store.read_with(cx, |store, _| {
        assert_eq!(store.project_color(&group), Some(COLORS[0]));
        assert_eq!(store.saved()["projectColors"], json!({ (&group.key): COLORS[0] }));
    });
}

#[gpui_kit::test]
fn archiving_a_project_with_live_sessions_asks_once_before_its_first_machine(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot)
        .into_iter()
        .find(|group| group.members.len() > 1 && !group.sessions.is_empty())
        .expect("a project on two machines");
    let vibestd = with_screens(&snapshot);
    let ids = group.members.iter().map(|member| member.project.id());
    let paths: Vec<String> = ids
        .map(|id| {
            let path = format!("/api/project/{id}/archive");
            let archived = json!({
                "projectId": id,
                "archivedSessionIds": [],
                "keptWorktrees": [],
                "pausedAutomationIds": [],
            });
            vibestd.data().answers.insert(format!("POST {path}"), archived);
            path
        })
        .collect();
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    click(cx, window, format!("project-{}", group.key));
    // Up from no item goes to the last one.
    choose(cx, window, &group.key, &["up", "enter"]);
    until(cx, window, |window| window.try_find("ok").is_some());
    assert!(paths.iter().all(|path| sent(&vibestd, path).is_empty()));
    click(cx, window, "ok");
    frame(cx, window);
    for path in &paths {
        assert_eq!(sent(&vibestd, path), [Some(json!({ "force": true }))]);
    }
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

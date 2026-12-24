//! The start page and the menu that opens a session.

use std::sync::Arc;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Entity, TestAppContext, WindowHandle};
use serde_json::{Value, json};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::live::Snapshot;
use vibest_desktop::store::{Page, Store};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::project_tabs::{TabEntry, session_tab_key};

use crate::terminals::two_tabs;
use crate::{click, fixture, frame, groups_of, no_start, open_on, press, snapshot_from, snapshot_of, with_screens};

const LAUNCH: &str = "POST /api/session/launch";
const NOTES: &str = "GET /api/fs/read";
const STARTED: &str = "ses_000000000099FixtureFixture";

/// The machines fixture with a session that a launch started in this project.
fn once_started(project_id: &str) -> Arc<Snapshot> {
    let mut machines = fixture("machines");
    let steps = machines["steps"].as_array_mut().unwrap();
    for lists in steps.iter_mut().filter_map(|step| step.get_mut("lists")) {
        let sessions = lists["sessions"].as_array_mut().unwrap();
        let of_project = |session: &&Value| session["projectId"] == project_id;
        let Some(mut session) = sessions.iter().find(of_project).cloned() else {
            continue;
        };
        session["sessionId"] = STARTED.into();
        session["title"] = "started".into();
        sessions.push(session);
    }
    snapshot_from(&machines)
}

/// A vibestd that starts `STARTED`, and the window on the first project of the fixture.
fn open(cx: &mut TestAppContext) -> (FakeVibestd, ProjectGroup, WindowHandle<Root>, Entity<Store>) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let project_id = group.members[0].project.id();
    let vibestd = with_screens(&once_started(project_id));
    let launched = json!({
        "sessionId": STARTED, "projectId": project_id, "runtime": "hc", "terminal": { "address": "t99" },
        "location": "t99", "attach": null,
    });
    vibestd.data().answers.insert(LAUNCH.into(), launched);
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    frame(cx, window);
    (vibestd, group, window, store)
}

fn types(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input(text, cx))
        .unwrap();
}

fn shows(cx: &mut TestAppContext, window: WindowHandle<Root>, id: impl Into<String>) -> bool {
    let id = id.into();
    frame(cx, window);
    cx.update_window(window.into(), |_, window, _| window.try_find(id).is_some())
        .unwrap()
}

/// Where each launch went, and what it asked for.
fn asked(vibestd: &FakeVibestd) -> Vec<(Option<String>, Value)> {
    let asked = vibestd.asked(LAUNCH).into_iter();
    asked
        .map(|request| (request.target.environment_id, request.body.unwrap()))
        .collect()
}

fn launch_of(prompt: &str) -> Value {
    json!({ "harness": "pi", "harnessSession": "new", "runtime": "hc", "focus": false, "prompt": prompt })
}

#[gpui_kit::test]
fn a_task_starts_a_session_whose_tab_takes_the_start_pages_place(cx: &mut TestAppContext) {
    let (vibestd, group, window, store) = open(cx);
    let member = &group.members[0];
    press(cx, window, "cmd-t");
    types(cx, window, " fix the tests ");
    press(cx, window, "enter");
    frame(cx, window);
    let environment_id = member.place.environment_id.clone();
    assert_eq!(
        asked(&vibestd),
        [(Some(environment_id.clone()), launch_of("fix the tests"))]
    );
    assert!(shows(cx, window, "tab-start"), "it waits for the session to be listed");

    let listed = once_started(member.project.id());
    store.update(cx, |store, cx| store.set(listed, cx));
    assert!(!shows(cx, window, "tab-start"));
    let shown = store.read_with(cx, |store, _| store.tab().unwrap().key());
    assert_eq!(shown, session_tab_key(&environment_id, STARTED));
}

#[gpui_kit::test]
fn the_menu_starts_an_agent_with_its_number_and_leaves_the_tab_until_it_runs(cx: &mut TestAppContext) {
    let (vibestd, group, window, store) = open(cx);
    let before = store.read_with(cx, |store, _| store.tab().unwrap().key());
    click(cx, window, "new-session");
    assert!(shows(cx, window, "harness-pi"));
    press(cx, window, "1");
    assert!(!shows(cx, window, "harness-pi"));
    let mut launch = launch_of("");
    launch.as_object_mut().unwrap().remove("prompt");
    let environment_id = group.members[0].place.environment_id.clone();
    assert_eq!(asked(&vibestd), [(Some(environment_id.clone()), launch)]);
    let shown = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.tab().unwrap().key());
    assert_eq!(shown(cx), before);

    let listed = once_started(group.members[0].project.id());
    store.update(cx, |store, cx| store.set(listed, cx));
    assert_eq!(shown(cx), session_tab_key(&environment_id, STARTED));
}

#[gpui_kit::test]
fn a_refused_start_says_why_and_keeps_the_task(cx: &mut TestAppContext) {
    let (vibestd, _, window, store) = open(cx);
    let refusal = json!({ "_tag": "SessionLaunchError", "message": "pi is not on PATH" });
    vibestd.data().answers.insert(LAUNCH.into(), refusal);
    press(cx, window, "cmd-t");
    types(cx, window, "fix the tests");
    press(cx, window, "enter");
    assert!(shows(cx, window, "start-says"));
    store.read_with(cx, |store, _| assert!(store.starting().is_none()));
    click(cx, window, "start-send");
    frame(cx, window);
    let prompts: Vec<Value> = asked(&vibestd)
        .into_iter()
        .map(|(_, body)| body["prompt"].clone())
        .collect();
    assert_eq!(prompts, ["fix the tests", "fix the tests"]);
}

#[gpui_kit::test]
fn the_start_page_starts_on_the_machine_the_person_picks(cx: &mut TestAppContext) {
    let (vibestd, group, window, store) = open(cx);
    let there = group.members[1].place.environment_id.clone();
    let mut snapshot = Snapshot::clone(&snapshot_of("machines"));
    let here = group.members[0].place.environment_id.as_str();
    let state = &mut snapshot.state;
    let harnesses = state.harnesses.iter().find(|list| list.environment_id == here);
    let harnesses = harnesses.unwrap().harnesses.clone();
    let list = state.harnesses.iter_mut().find(|list| list.environment_id == there);
    list.unwrap().harnesses = harnesses;
    store.update(cx, |store, cx| store.set(Arc::new(snapshot), cx));
    press(cx, window, "cmd-t");
    frame(cx, window);
    click(cx, window, "start-place");
    click(cx, window, format!("machine-{there}"));
    types(cx, window, "fix the tests");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(asked(&vibestd), [(Some(there), launch_of("fix the tests"))]);
}

#[gpui_kit::test]
fn the_panel_follows_the_machine_the_person_picks(cx: &mut TestAppContext) {
    let (vibestd, group, window, store) = open(cx);
    let [here, there] = [0, 1].map(|at| group.members[at].place.environment_id.clone());
    vibestd.data().answers.insert(NOTES.into(), json!("# Plan"));
    store.update(cx, |store, cx| store.show_tab(PanelTab::Notes, cx));
    // The machine of the pages that ask vibestd, and the one of those that read a folder.
    let shown = |cx: &mut TestAppContext| {
        store.read_with(cx, |store, _| {
            let member = store.project().unwrap().member.place.environment_id.clone();
            (member, store.project_place().unwrap().place)
        })
    };
    press(cx, window, "cmd-t");
    frame(cx, window);
    click(cx, window, "start-place");
    click(cx, window, format!("machine-{there}"));
    frame(cx, window);
    let (member, place) = shown(cx);
    assert_eq!([&member, &place.environment_id], [&there, &there]);
    assert_eq!(place.wanted, group.members[1].project.project.directory);
    let notes = vibestd.asked(NOTES).pop().unwrap();
    assert_eq!(notes.target.environment_id, Some(there));

    press(cx, window, "cmd-w");
    let (member, place) = shown(cx);
    assert_eq!([&member, &place.environment_id], [&here, &here]);
}

#[gpui_kit::test]
fn each_project_keeps_its_own_draft(cx: &mut TestAppContext) {
    let (vibestd, group, window, store) = open(cx);
    let groups = store.read_with(cx, |store, _| store.groups().to_vec());
    let other = groups.iter().find(|other| other.tops.is_empty()).unwrap();
    press(cx, window, "cmd-t");
    types(cx, window, "first");
    click(cx, window, format!("project-{}", other.key));
    types(cx, window, "second");
    click(cx, window, format!("project-{}", group.key));
    press(cx, window, "cmd-t");
    frame(cx, window);
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(asked(&vibestd)[0].1["prompt"], "first");
}

#[gpui_kit::test]
fn a_project_without_a_session_opens_on_its_start_page_until_the_person_closes_it(cx: &mut TestAppContext) {
    let (_, _, window, store) = open(cx);
    let groups = store.read_with(cx, |store, _| store.groups().to_vec());
    let empty = groups.iter().find(|group| group.tops.is_empty()).unwrap();
    click(cx, window, format!("project-{}", empty.key));
    assert!(shows(cx, window, "tab-start"));
    click(cx, window, "close-tab-start");
    assert!(!shows(cx, window, "tab-start"));
    store.read_with(cx, |store, _| assert!(store.shows(PanelTab::Overview)));
    store.update(cx, |store, cx| store.set(store.snapshot().clone(), cx));
    assert!(
        !shows(cx, window, "tab-start"),
        "it stays closed while the lists are read again"
    );
    store.update(cx, |store, cx| store.open(Page::Project(empty.key.clone()), cx));
    assert!(shows(cx, window, "tab-start"));
}

#[gpui_kit::test]
fn a_start_page_that_comes_by_itself_leaves_the_keyboard_to_the_field_in_use(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let group = two_tabs(&snapshot);
    let vibestd = with_screens(&snapshot);
    // The issues ask for the sessions that ended.
    vibestd.data().otherwise = Some(json!({ "_tag": "SessionNotFoundError", "message": "it ended" }));
    let (window, store) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, "tab-issues");
    click(cx, window, "issues-search");
    let focused = |cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, cx| window.focused(cx))
            .unwrap()
    };
    let field = focused(cx).expect("the search has the keyboard");
    let mut ended = Snapshot::clone(&snapshot);
    let of_group = |session: &Session| group.sessions.iter().any(|other| other.key() == session.key());
    ended.state.sessions.retain(|session| !of_group(session));
    store.update(cx, |store, cx| {
        store.set(Arc::new(ended), cx);
        let shown = store.tab().unwrap().key();
        let mut tabs: Vec<String> = store.tabs(&group.key).iter().map(TabEntry::key).collect();
        tabs.sort_by_key(|tab| *tab == shown);
        for tab in tabs {
            store.close_tab(&group.key, &tab, cx);
        }
    });
    assert!(shows(cx, window, "tab-start"));
    assert_eq!(focused(cx), Some(field));
}

#[gpui_kit::test]
fn closing_the_start_page_goes_back_to_the_tab_before(cx: &mut TestAppContext) {
    let (_, _, window, store) = open(cx);
    let before = store.read_with(cx, |store, _| store.tab().unwrap().key());
    press(cx, window, "cmd-t");
    assert!(shows(cx, window, "tab-start"));
    press(cx, window, "cmd-w");
    assert!(!shows(cx, window, "tab-start"));
    assert_eq!(store.read_with(cx, |store, _| store.tab().unwrap().key()), before);
}

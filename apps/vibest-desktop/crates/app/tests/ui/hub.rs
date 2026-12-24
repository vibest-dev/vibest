//! Attention and Automation.

use std::sync::Arc;

use gpui_kit::component::WindowExt;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use serde_json::{Value, json};
use vibest_api::Target;
use vibest_api::types::{AttentionInfo, EnvironmentInfoStatus};
use vibest_desktop::fake::{FakeVibestd, page};
use vibest_desktop::live::Snapshot;
use vibest_desktop::model::ask_sections;
use vibest_desktop::store::{Page, open_asks};

use crate::{
    click, fixture, frame, groups_of, no_start, open_on, open_window, press, snapshot_from, snapshot_of, until,
    with_screens,
};

const RESOLVE: &str = "POST /api/attention/resolve";
const AUTOMATION: &str = "aut_000000000001TestTestTestTe";

#[gpui_kit::test]
fn attention_lists_every_open_request(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = groups_of(&snapshot);
    let open: Vec<String> = open_asks(&snapshot, &groups)
        .iter()
        .map(|a| a.ask.info.attention_id.to_string())
        .collect();
    assert!(open.len() > 1);
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("attention", cx);
        assert_eq!(store.read(cx).page(), &Page::Attention);
        for id in &open {
            assert!(window.try_find(format!("ask-{id}")).is_some(), "{id} is shown");
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_check_resolves_the_selected_request_and_it_leaves_the_list(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = groups_of(&snapshot);
    let asks = open_asks(&snapshot, &groups);
    let first = ask_sections(&asks)[0].asks[0].ask;
    let id = first.info.attention_id.to_string();
    let (environment_id, project_id) = (first.environment_id, first.info.project_id.as_str());
    let vibestd = FakeVibestd::default();
    let resolve = format!("{RESOLVE} {environment_id} {project_id}");
    vibestd.data().answers.insert(resolve, page(&json!([])));
    let (window, store) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("attention", cx);
        window.render_frame(cx);
        assert!(window.try_find(format!("ask-{id}")).is_some());
        window.click(format!("resolve-{id}"), cx);
        assert_eq!(store.read(cx).page(), &Page::Attention);
    })
    .unwrap();
    cx.run_until_parked();
    let asked: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|r| (r.target, r.body)).collect();
    let target = Target::project(environment_id, project_id);
    assert_eq!(asked, [(target, Some(json!({ "attentionId": id })))]);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(
            window.try_find(format!("ask-{id}")).is_none(),
            "the resolved item is gone"
        );
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_refused_resolve_shows_why_and_can_be_tried_again(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = groups_of(&snapshot);
    let asks = open_asks(&snapshot, &groups);
    let first = ask_sections(&asks)[0].asks[0].ask.info.attention_id.to_string();
    let vibestd = FakeVibestd::default();
    let refusal = json!({ "_tag": "AttentionNotFound", "message": "a1 is already resolved" });
    vibestd.data().answers.insert(RESOLVE.into(), refusal);
    let (window, _) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    let resolve = |window: &mut gpui_kit::Window, cx: &mut gpui_kit::App| {
        window.render_frame(cx);
        window.click(format!("resolve-{first}"), cx);
    };
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("attention", cx);
        resolve(window, cx);
    })
    .unwrap();
    cx.run_until_parked();
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert_eq!(window.notifications(cx).len(), 1, "the refusal shows");
        resolve(window, cx);
    })
    .unwrap();
    cx.run_until_parked();
    assert_eq!(vibestd.asked(RESOLVE).len(), 2, "the item can be resolved again");
}

#[gpui_kit::test]
fn a_disconnected_machines_request_stays_and_offers_no_answer(cx: &mut TestAppContext) {
    let mut snapshot = Arc::unwrap_or_clone(snapshot_of("attention"));
    for environment in &mut snapshot.state.environments {
        environment.status = EnvironmentInfoStatus::Unreachable;
    }
    let snapshot = Arc::new(snapshot);
    let groups = groups_of(&snapshot);
    let asks = open_asks(&snapshot, &groups);
    let ask_on = |local: bool| {
        asks.iter()
            .find(|a| (Some(a.ask.environment_id) == snapshot.state.local_environment_id.as_deref()) == local)
            .map(|a| a.ask.info.attention_id.to_string())
            .expect("a request on each machine")
    };
    let (here, there) = (ask_on(true), ask_on(false));
    let (window, _) = open_window(cx, snapshot.clone());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("attention", cx);
        for (id, answerable) in [(here, true), (there, false)] {
            window.render_frame(cx);
            window.click(format!("ask-{id}"), cx);
            window.render_frame(cx);
            assert_eq!(window.try_find(format!("resolve-{id}")).is_some(), answerable);
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_request_without_a_session_has_none_to_open(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = groups_of(&snapshot);
    let asks = open_asks(&snapshot, &groups);
    let id = ask_sections(&asks)[0].asks[0].ask.info.attention_id.to_string();
    let (window, _) = open_window(cx, snapshot.clone());
    click(cx, window, "attention");
    frame(cx, window);
    cx.update_window(window.into(), |_, window, _| {
        assert!(window.try_find(format!("ask-{id}")).is_some());
        assert!(window.try_find(format!("attention-open-{id}")).is_none());
    })
    .unwrap();
}

/// The focus fixture, whose one request asks from a session and has this form, on a vibestd that answers for both.
fn asking(form: &Value) -> (FakeVibestd, Arc<Snapshot>) {
    let mut fixture = fixture("focus");
    for asks in fixture["attention"].as_object_mut().unwrap().values_mut() {
        asks[0]["ui"] = json!({ "type": "a2ui", "source": "" });
    }
    let snapshot = snapshot_from(&fixture);
    let ask = &snapshot.attention.values().next().unwrap()[0];
    let id = ask.session_id.as_ref().unwrap().to_string();
    let session = &snapshot.state.sessions.iter().find(|s| s.id() == id).unwrap().session;
    let reply = json!({
        "executionId": 1, "outcome": "completed", "text": "Both branches are ready.", "failure": null, "endedAt": 1,
    });
    let vibestd = with_screens(&snapshot);
    vibestd.data().answers.extend([
        (
            format!("GET /api/session/{id}"),
            json!({ "session": session, "reply": reply }),
        ),
        (
            format!("GET /api/experimental/attention/{}/ui", ask.attention_id.as_str()),
            json!({ "type": "a2ui", "messages": [form] }),
        ),
        (RESOLVE.into(), page(&json!([]))),
    ]);
    (vibestd, snapshot)
}

#[gpui_kit::test]
fn a_form_answers_the_session_that_asks(cx: &mut TestAppContext) {
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention", "dataModel": {}, "components": [
        { "id": "root", "component": "Row", "children": ["main"] },
        { "id": "main", "component": "Button", "child": "label",
            "action": { "event": { "name": "reply", "userMessage": "Use main." } } },
        { "id": "label", "component": "Text", "text": "Use main" },
    ] } });
    let (vibestd, snapshot) = asking(&form);
    let ask = &snapshot.attention.values().next().unwrap()[0];
    let button = format!("att-{}-main", ask.attention_id.as_str());
    let (window, store) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    click(cx, window, "attention");
    until(cx, window, |window| window.try_find(button.clone()).is_some());
    click(cx, window, format!("attention-open-{}", ask.attention_id.as_str()));
    let opened = store.read_with(cx, |store, _| store.session().map(|s| s.id().to_string()));
    assert_eq!(opened, ask.session_id.as_ref().map(ToString::to_string));
    click(cx, window, "attention");
    click(cx, window, button);
    cx.run_until_parked();
    let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|r| r.body).collect();
    let answer = json!({ "attentionId": ask.attention_id, "message": "Use main." });
    assert_eq!(sent, [Some(answer)]);
}

#[gpui_kit::test]
fn a_form_that_could_not_be_read_is_read_again(cx: &mut TestAppContext) {
    let (vibestd, snapshot) = asking(&note());
    let id = snapshot.attention.values().next().unwrap()[0].attention_id.to_string();
    let read = format!("GET /api/experimental/attention/{id}/ui");
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "mac-mini does not answer" });
    let form = vibestd.data().answers.insert(read.clone(), refusal).unwrap();
    let (window, _) = open_on(cx, &vibestd, snapshot, no_start());
    click(cx, window, "attention");
    let again = format!("att-again-{id}");
    until(cx, window, |window| window.try_find(again.clone()).is_some());
    vibestd.data().answers.insert(read, form);
    click(cx, window, again);
    until(cx, window, |window| window.try_find(format!("att-{id}-note")).is_some());
}

#[gpui_kit::test]
fn a_form_is_filled_in_and_sent_with_the_keyboard(cx: &mut TestAppContext) {
    let options = json!([{ "label": "Plan A", "value": "a" }, { "label": "Plan B", "value": "b" }]);
    let reply = json!({ "@call": "formatString", "args": { "value": "Plan ${/plan}, keep ${/keep}" } });
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": { "note": "", "plan": [], "keep": false }, "components": [
            { "id": "root", "component": "Column", "children": ["note", "plan", "keep", "send"] },
            { "id": "note", "component": "TextField", "label": "Note", "value": { "@path": "/note" } },
            { "id": "plan", "component": "ChoicePicker", "options": options, "value": { "@path": "/plan" } },
            { "id": "keep", "component": "CheckBox", "label": "Keep the old table", "value": { "@path": "/keep" } },
            { "id": "send", "component": "Button", "child": "label",
                "action": { "event": { "name": "reply", "userMessage": reply } } },
            { "id": "label", "component": "Text", "text": "Send" },
        ] } });
    let (vibestd, snapshot) = asking(&form);
    let ask = snapshot.attention.values().next().unwrap()[0].clone();
    let note = format!("att-{}-note", ask.attention_id.as_str());
    let (window, _) = open_on(cx, &vibestd, snapshot, no_start());
    click(cx, window, "attention");
    until(cx, window, |window| window.try_find(note.clone()).is_some());
    click(cx, window, note);
    // From the line to write over Plan A to Plan B, then to the box, then to the button.
    for key in ["tab", "tab", "space", "tab", "space", "tab", "enter"] {
        press(cx, window, key);
    }
    cx.run_until_parked();
    let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|r| r.body).collect();
    let answer = json!({ "attentionId": ask.attention_id, "message": "Plan b, keep true" });
    assert_eq!(sent, [Some(answer)]);
}

/// A form with one line to write, which is sent as it stands.
fn note() -> Value {
    json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention", "dataModel": { "note": "" }, "components": [
        { "id": "root", "component": "Column", "children": ["note", "send"] },
        { "id": "note", "component": "TextField", "label": "Note", "value": { "@path": "/note" } },
        { "id": "send", "component": "Button", "child": "label",
            "action": { "event": { "name": "reply", "userMessage": { "@path": "/note" } } } },
        { "id": "label", "component": "Text", "text": "Send" },
    ] } })
}

/// The snapshot with these requests in place of its own.
fn with_asks(snapshot: &Snapshot, asks: Vec<AttentionInfo>) -> Arc<Snapshot> {
    let mut snapshot = snapshot.clone();
    *snapshot.attention.values_mut().next().unwrap() = asks;
    Arc::new(snapshot)
}

#[gpui_kit::test]
fn a_newer_request_leaves_the_form_that_is_being_filled_in(cx: &mut TestAppContext) {
    let (vibestd, snapshot) = asking(&note());
    let ask = snapshot.attention.values().next().unwrap()[0].clone();
    let part = |name: &str| format!("att-{}-{name}", ask.attention_id.as_str());
    let (window, store) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    click(cx, window, "attention");
    until(cx, window, |window| window.try_find(part("note")).is_some());
    click(cx, window, part("note"));
    cx.update_window(window.into(), |_, window, cx| window.input("Use main.", cx))
        .unwrap();
    let mut newer = json!(ask);
    newer["attentionId"] = json!("att_000000000001TestTestTestTe");
    newer["ui"] = Value::Null;
    let newer = serde_json::from_value(newer).unwrap();
    store.update(cx, |store, cx| {
        store.set(with_asks(&snapshot, vec![newer, ask.clone()]), cx)
    });
    frame(cx, window);
    click(cx, window, part("send"));
    cx.run_until_parked();
    let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|r| r.body).collect();
    let answer = json!({ "attentionId": ask.attention_id, "message": "Use main." });
    assert_eq!(sent, [Some(answer)]);
}

#[gpui_kit::test]
fn a_form_is_forgotten_once_its_request_closed_elsewhere(cx: &mut TestAppContext) {
    let (vibestd, snapshot) = asking(&note());
    let id = snapshot.attention.values().next().unwrap()[0].attention_id.to_string();
    let field = format!("att-{id}-note");
    let (window, store) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    click(cx, window, "attention");
    until(cx, window, |window| window.try_find(field.clone()).is_some());
    store.update(cx, |store, cx| store.set(with_asks(&snapshot, vec![]), cx));
    until(cx, window, |window| window.try_find(field.clone()).is_none());
    store.update(cx, |store, cx| store.set(snapshot, cx));
    until(cx, window, |window| window.try_find(field.clone()).is_some());
    let read = format!("GET /api/experimental/attention/{id}/ui");
    assert_eq!(vibestd.asked(&read).len(), 2, "it is read again");
}

#[gpui_kit::test]
fn an_automation_is_paused_resumed_and_run_and_leads_to_its_creator(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let creator = snapshot.state.sessions[0].clone();
    let (environment_id, project_id) = (creator.environment_id(), creator.session.project_id.as_str());
    let automation = |status: &str| {
        json!({
            "automationId": AUTOMATION, "name": "PR gate", "projectId": project_id,
            "actor": { "type": "session", "environmentId": environment_id, "sessionId": creator.id() },
            "trigger": { "type": "every", "every": "5m" }, "timeZone": "UTC",
            "action": { "type": "code", "code": "return { send: 'Merged' }", "codeArgs": { "pull": 7 } },
            "status": status, "nextDueAt": 4_000_000_000_000_u64, "runCount": 3, "failures": 0,
            "lastRunAt": 1, "lastOutcome": "fired", "lastOutput": "open", "state": { "seen": 1 },
            "createdAt": 1, "updatedAt": 1,
        })
    };
    let with = |status: &str| {
        let mut snapshot = Snapshot::clone(&snapshot);
        let listed = serde_json::from_value(automation(status)).unwrap();
        snapshot.automations.insert(environment_id.into(), vec![listed]);
        Arc::new(snapshot)
    };
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_on(cx, &vibestd, with("active"), no_start());
    click(cx, window, "automation");
    click(cx, window, format!("automation-{AUTOMATION}"));
    for (status, button, call) in [
        ("active", "pause", "pause"),
        ("paused", "resume", "resume"),
        ("active", "run", "run-now"),
    ] {
        store.update(cx, |store, cx| store.set(with(status), cx));
        let route = format!("POST /api/automation/{AUTOMATION}/{call}");
        vibestd.data().answers.insert(route.clone(), automation(status));
        click(cx, window, format!("automation-{button}-{AUTOMATION}"));
        cx.run_until_parked();
        let asked: Vec<_> = vibestd.asked(&route).into_iter().map(|r| r.target).collect();
        assert_eq!(asked, [Target::project(environment_id, project_id)], "{call}");
    }
    click(cx, window, format!("automation-open-{AUTOMATION}"));
    let opened = store.read_with(cx, |store, _| store.session().map(|s| s.id().to_string()));
    assert_eq!(opened.as_deref(), Some(creator.id()));
}

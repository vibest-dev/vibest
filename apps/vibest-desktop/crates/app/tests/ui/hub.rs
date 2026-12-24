//! Attention and Automation.

use std::sync::Arc;

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use serde_json::json;
use vibest_api::Target;
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::fake::{FakeVibestd, page};
use vibest_desktop::model::ask_sections;
use vibest_desktop::store::{Page, open_asks};

use crate::{groups_of, no_start, open_on, open_window, snapshot_of};

const RESOLVE: &str = "POST /api/attention/resolve";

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
        assert!(
            window.try_find(format!("refusal-{first}")).is_some(),
            "the refusal shows"
        );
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
fn open_session_is_offered_only_with_a_session_to_open(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = groups_of(&snapshot);
    let asks = open_asks(&snapshot, &groups);
    let first = ask_sections(&asks)[0].asks[0].ask.info.attention_id.to_string();
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("attention", cx);
        window.render_frame(cx);
        assert!(window.try_find(format!("ask-{first}")).is_some());
        assert!(window.try_find(format!("attention-open-{first}")).is_none());
    })
    .unwrap();
}

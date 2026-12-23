//! What needs the person: a session that asks or has finished, and what is used of the limits.

use std::sync::Arc;

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use serde_json::{Value, json};
use vibest_api::types::{SessionNeeds, UsagePageDataItem};
use vibest_desktop::live::Snapshot;
use vibest_desktop::store::Page;
use vibest_state::model::{AgentStatus, Session};

use crate::{frame, groups_of, no_start, open_on, open_window, press, snapshot_of, tab, until, with_screens};

/// The sessions of the fixture, all idle, where only these need something.
fn needing(needs: &[(&Session, SessionNeeds)]) -> Arc<Snapshot> {
    let mut snapshot = Arc::unwrap_or_clone(snapshot_of("machines"));
    for session in &mut snapshot.state.sessions {
        let said = needs.iter().find(|(each, _)| each.key() == session.key());
        session.session.needs = Some(said.map(|(_, needs)| *needs));
        session.status = AgentStatus::Idle;
    }
    Arc::new(snapshot)
}

#[gpui_kit::test]
fn a_key_goes_to_what_needs_the_person_one_after_the_other(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let elsewhere: Vec<&Session> = groups[1..].iter().flat_map(|group| &group.sessions).collect();
    let (finished, asks) = (elsewhere[0], elsewhere[1]);
    let snapshot = needing(&[(finished, SessionNeeds::Look), (asks, SessionNeeds::Answer)]);
    let question = snapshot.attention.values().flatten().next().unwrap();
    let question = format!("attention-open-{}", question.attention_id.as_str());
    let (window, store) = open_window(cx, snapshot);
    // The question without a session is older than the one of the session.
    for _ in 0..2 {
        press(cx, window, "cmd-j");
        until(cx, window, |window| window.try_find(question.clone()).is_some());
        assert!(store.read_with(cx, |store, _| *store.page() == Page::Attention));
        for session in [asks, finished] {
            press(cx, window, "cmd-j");
            frame(cx, window);
            let shown = store.read_with(cx, |store, _| store.session().map(Session::key));
            assert_eq!(shown, Some(session.key()));
        }
    }
}

#[gpui_kit::test]
fn a_finished_session_is_seen_once_it_is_on_screen_in_a_window_with_the_focus(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let sessions = &groups_of(&snapshot)[0].tops;
    let vibestd = with_screens(&snapshot);
    let seen = |session: &Session| format!("POST /api/session/{}/mark-seen", session.id());
    for session in sessions {
        let done = json!({ "sessionId": session.id() });
        vibestd.data().answers.insert(seen(session), done);
    }
    let finished = needing(&[(&sessions[0], SessionNeeds::Look), (&sessions[1], SessionNeeds::Look)]);
    let (window, store) = open_on(cx, &vibestd, finished.clone(), no_start());
    frame(cx, window);
    let shown = store.read_with(cx, |store, _| store.session().unwrap().key());
    let (on_screen, other) = match shown == sessions[0].key() {
        true => (&sessions[0], &sessions[1]),
        false => (&sessions[1], &sessions[0]),
    };
    assert!(vibestd.asked(&seen(on_screen)).is_empty(), "the window has no focus");
    cx.update_window(window.into(), |_, window, _| window.activate_window())
        .unwrap();
    frame(cx, window);
    store.update(cx, |store, cx| store.set(finished, cx));
    frame(cx, window);
    let asked = vibestd.asked(&seen(on_screen));
    assert_eq!(asked.len(), 1);
    assert_eq!(
        asked[0].target.environment_id.as_deref(),
        Some(on_screen.environment_id())
    );
    assert!(vibestd.asked(&seen(other)).is_empty(), "nobody has looked at the other");
    cx.update_window(window.into(), |_, window, cx| {
        window.click(tab(other), cx);
    })
    .unwrap();
    frame(cx, window);
    assert_eq!(vibestd.asked(&seen(other)).len(), 1);
}

#[gpui_kit::test]
fn the_used_limits_stand_at_the_foot_of_the_sidebar(cx: &mut TestAppContext) {
    let mut snapshot = Arc::unwrap_or_clone(snapshot_of("machines"));
    let here = snapshot.state.local_environment_id.clone().unwrap();
    let used = |harness: &str, limits: Value| -> UsagePageDataItem {
        let used = json!({
            "harness": harness, "provider": "", "account": { "type": "subscription" }, "limits": limits, "updatedAt": 1,
        });
        serde_json::from_value(used).unwrap()
    };
    let limit = |window: &str, percent: f64| json!({ "window": window, "percent": percent, "status": "available", "resetAt": 9 });
    let told = vec![
        used("claude", json!([limit("5h", 42.), limit("7d", 12.5)])),
        used("pi", json!([])),
    ];
    let (window, store) = open_window(cx, Arc::new(snapshot.clone()));
    let line = |harness: &str| format!("limits-{here}-{harness}-");
    let shown = |harness: &str, cx: &mut TestAppContext| {
        frame(cx, window);
        cx.update_window(window.into(), |_, window, _| {
            let line = window.try_find(line(harness))?;
            line.label().map(String::from)
        })
        .unwrap()
    };
    assert_eq!(shown("claude", cx), None);
    snapshot.usage.insert(here.clone(), told);
    store.update(cx, |store, cx| store.set(Arc::new(snapshot), cx));
    assert_eq!(shown("claude", cx).as_deref(), Some("Claude Code 5h 42% 7d 13%"));
    assert_eq!(shown("pi", cx), None);
}

//! What needs the person: a session that asks or has finished, and what is used of the limits.

use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use gpui_kit::base::Root;
use gpui_kit::component::WindowExt as _;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Entity, TestAppContext, WindowHandle};
use serde_json::{Value, json};
use vibest_api::types::{AttentionInfo, EnvironmentInfoStatus, SessionNeeds, UsagePageDataItem};
use vibest_desktop::live::{Snapshot, now};
use vibest_desktop::settings;
use vibest_desktop::store::{Page, Store};
use vibest_desktop::ui::overlay::peek;
use vibest_state::focus::{Attention, Needed, OpenAsk, needed};
use vibest_state::model::{AgentStatus, Session};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::split_layout::{Side, SplitLayout};

use crate::{click, frame, groups_of, no_start, open_on, open_window, press, read_of, snapshot_of};
use crate::{tab, until, with_screens};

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
    let question = format!("ask-{}", question.attention_id.as_str());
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
fn the_key_goes_on_from_the_pane_with_the_keyboard(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let (first, beside, elsewhere) = (&groups[0].tops[0], &groups[0].tops[1], &groups[1].tops[0]);
    let waiting = [first, beside, elsewhere];
    let mut snapshot = Arc::unwrap_or_clone(needing(&waiting.map(|session| (session, SessionNeeds::Answer))));
    snapshot.attention.clear();
    let (window, store) = open_window(cx, Arc::new(snapshot));
    let pane = |session: &Session| session_tab_key(session.environment_id(), session.id());
    store.update(cx, |store, cx| {
        store.open_session(first.environment_id(), first.id(), cx);
        let (tab, new) = (pane(first), pane(beside));
        // The second one fills the tab, which is named after the first.
        let split = |layout: &mut SplitLayout| {
            layout.split(&tab, Side::Right, &new);
            layout.toggle_zoom(&new);
        };
        store.change_splits(|splits| splits.change(&tab, split), cx);
    });
    let mut came: Vec<String> = vec![];
    for _ in waiting {
        press(cx, window, "cmd-j");
        frame(cx, window);
        store.read_with(cx, |store, _| {
            let layout = store.shown_layout().unwrap();
            assert!(layout.shown().iter().any(|(shown, _)| *shown == layout.focused()));
            came.push(layout.focused().to_string());
        });
    }
    came.sort();
    let mut all = waiting.map(pane);
    all.sort();
    assert_eq!(came, all);
}

#[test]
fn a_session_waits_since_its_oldest_question_and_not_on_a_machine_that_is_away() {
    let snapshot = snapshot_of("machines");
    let here = snapshot.state.local_environment_id.clone();
    let mut mains = snapshot
        .state
        .sessions
        .iter()
        .filter(|session| session.parent.is_none());
    let there = mains
        .clone()
        .find(|s| Some(s.environment_id()) != here.as_deref())
        .unwrap();
    // It was active later than this one, and has asked before that.
    let quiet = mains.find(|session| session.active_at() < there.active_at()).unwrap();
    let mut snapshot = Arc::unwrap_or_clone(needing(&[(there, SessionNeeds::Answer), (quiet, SessionNeeds::Answer)]));
    let groups = groups_of(&snapshot);
    let info = snapshot.attention.values().flatten().next().unwrap().clone();
    let asked = |at: f64| -> AttentionInfo {
        let mut info = serde_json::to_value(&info).unwrap();
        (info["sessionId"], info["createdAt"]) = (json!(there.id()), json!(at as i64));
        serde_json::from_value(info).unwrap()
    };
    let asks = [there.active_at(), quiet.active_at() - 1.].map(asked);
    let asks = asks.each_ref().map(|info| OpenAsk {
        ask: Attention {
            info,
            environment_id: there.environment_id(),
        },
        group: &groups[0],
    });
    let order = |snapshot: &Snapshot| -> Vec<String> {
        let all = needed(&snapshot.state, &groups, &asks)
            .into_iter()
            .map(|each| match each {
                Needed::Session(session) => session.key(),
                Needed::Ask(ask) => ask.info.attention_id.to_string(),
            });
        all.collect()
    };
    assert_eq!(order(&snapshot), [there.key(), quiet.key()]);
    let mut machines = snapshot.state.environments.iter_mut();
    let machine = machines.find(|machine| machine.environment_id.as_str() == there.environment_id());
    machine.unwrap().status = EnvironmentInfoStatus::Unreachable;
    assert_eq!(order(&snapshot), [quiet.key()]);
}

#[gpui_kit::test]
fn a_finished_session_is_not_seen_before_its_screen_is_there(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let session = &groups_of(&snapshot)[0].tops[0];
    let finished = needing(&[(session, SessionNeeds::Look)]);
    let vibestd = with_screens(&snapshot);
    let read = format!("{} {}", read_of(session), session.environment_id());
    let seen = format!("POST /api/session/{}/mark-seen", session.id());
    let done = json!({ "sessionId": session.id() });
    vibestd.data().answers.insert(seen.clone(), done);
    let refusal = json!({ "_tag": "RuntimeError", "message": "no answer yet" });
    let screen = vibestd.data().answers.insert(read.clone(), refusal).unwrap();
    let (window, store) = open_on(cx, &vibestd, finished.clone(), no_start());
    cx.update_window(window.into(), |_, window, _| window.activate_window())
        .unwrap();
    store.update(cx, |store, cx| {
        store.open_session(session.environment_id(), session.id(), cx);
    });
    frame(cx, window);
    frame(cx, window);
    assert!(!vibestd.asked(&read_of(session)).is_empty());
    assert!(vibestd.asked(&seen).is_empty(), "there is nothing to look at");

    vibestd.data().answers.insert(read, screen);
    let mut later = Snapshot::clone(&finished);
    let mut sessions = later.state.sessions.iter_mut();
    let listed = sessions.find(|each| each.key() == session.key()).unwrap();
    listed.session.active_at = serde_json::from_value(json!(session.active_at() as i64 + 1)).unwrap();
    store.update(cx, |store, cx| store.set(Arc::new(later), cx));
    until(cx, window, |_| vibestd.asked(&seen).len() == 1);
}

fn look_into(session: &Session, cx: &mut TestAppContext, window: WindowHandle<Root>, store: &Entity<Store>) {
    cx.update_window(window.into(), |_, window, cx| {
        let open = peek::OPEN.unwrap();
        open(store.clone(), session.environment_id(), session.id(), window, cx);
    })
    .unwrap();
    until(cx, window, |window| window.try_find("peek-close").is_some());
    frame(cx, window);
}

#[gpui_kit::test]
fn a_click_on_a_message_closes_the_look_into_another_session(cx: &mut TestAppContext) {
    let snapshot = needing(&[]);
    let groups = groups_of(&snapshot);
    let (other, finished) = (&groups[0].tops[0], &groups[1].tops[0]);
    let (window, store) = open_window(cx, snapshot);
    cx.update(|cx| settings::change(cx, |settings| settings.sounds = false));
    look_into(other, cx, window, &store);
    store.update(cx, |store, cx| {
        store.set(needing(&[(finished, SessionNeeds::Look)]), cx)
    });
    frame(cx, window);
    // It comes sliding in.
    cx.executor().advance_clock(Duration::from_secs(1));
    click(cx, window, "notification");
    until(cx, window, |window| window.try_find("peek-close").is_none());
    store.read_with(cx, |store, _| {
        assert_eq!(store.session().map(Session::key), Some(finished.key()));
    });
}

#[gpui_kit::test]
fn a_look_into_a_session_covers_the_panes_under_it(cx: &mut TestAppContext) {
    let snapshot = needing(&[]);
    let sessions = groups_of(&snapshot)[0].tops.clone();
    let vibestd = with_screens(&snapshot);
    let seen = |session: &Session| format!("POST /api/session/{}/mark-seen", session.id());
    for session in &sessions {
        let done = json!({ "sessionId": session.id() });
        vibestd.data().answers.insert(seen(session), done);
    }
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    cx.update_window(window.into(), |_, window, _| window.activate_window())
        .unwrap();
    cx.update(|cx| settings::change(cx, |settings| settings.sounds = false));
    let (under, over) = (&sessions[0], &sessions[1]);
    store.update(cx, |store, cx| {
        store.open_session(under.environment_id(), under.id(), cx)
    });
    frame(cx, window);
    look_into(over, cx, window, &store);

    let finished = needing(&[(under, SessionNeeds::Look), (over, SessionNeeds::Look)]);
    store.update(cx, |store, cx| store.set(finished, cx));
    until(cx, window, |_| vibestd.asked(&seen(over)).len() == 1);
    let told = cx.update_window(window.into(), |_, window, cx| window.notifications(cx).len());
    assert_eq!(told.unwrap(), 1, "only the one under it makes a message");
    assert!(vibestd.asked(&seen(under)).is_empty());
    // The message lies over the button.
    cx.update_window(window.into(), |_, window, cx| window.clear_notifications(cx))
        .unwrap();
    frame(cx, window);
    cx.executor().advance_clock(Duration::from_secs(1));
    frame(cx, window);
    click(cx, window, "peek-close");
    until(cx, window, |window| window.try_find("peek-close").is_none());
    until(cx, window, |_| vibestd.asked(&seen(under)).len() == 1);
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
    let limit = |window: &str, percent: f64, resets: i64| json!({ "window": window, "percent": percent, "status": "available", "resetAt": resets });
    let (window, store) = open_window(cx, Arc::new(snapshot.clone()));
    let (soon, later) = (now() + 3_000, now() + 86_400_000);
    let told = vec![
        used("claude", json!([limit("5h", 42., soon), limit("7d", 12.5, later)])),
        used("codex", json!([limit("5h", 100., soon)])),
        used("pi", json!([])),
    ];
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
    assert!(shown("codex", cx).is_some());
    assert_eq!(shown("pi", cx), None);

    // The window that has reset goes by itself, without news from vibestd.
    let drawn = Rc::new(Cell::new(false));
    let draws = drawn.clone();
    cx.update(|cx| cx.observe(&store, move |_, _| draws.set(true)).detach());
    std::thread::sleep(Duration::from_millis((soon - now()).max(0) as u64));
    cx.executor().advance_clock(Duration::from_secs(60));
    cx.run_until_parked();
    assert!(drawn.get());
    assert_eq!(shown("claude", cx).as_deref(), Some("Claude Code 7d 13%"));
    assert_eq!(shown("codex", cx), None);
}

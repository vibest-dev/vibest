//! The window in a headless GPUI test window, fed snapshots the connection loop makes from state fixtures played by a
//! fake vibestd: no vibestd, no ~/.vibest.

#[allow(dead_code, reason = "the terminal's own tests use the rest")]
#[path = "../../terminal/tests/fake_core/mod.rs"]
mod fake_core;

use std::os::unix::net::UnixListener;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use fake_core::FakeCore;
use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, Entity, TestAppContext, WindowHandle, px, size};
use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_api::Target;
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::fake::{FakeVibestd, page};
use vibest_desktop::live::{Live, Problem, Snapshot};
use vibest_desktop::model;
use vibest_desktop::terminal;
use vibest_desktop::ui::{Cores, Desktop, Page, Start, Tab};
use vibest_state::model::Session;
use vibest_terminal::hc;

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn snapshot_of(name: &str) -> Arc<Snapshot> {
    snapshot_from(&fixture(name))
}

/// What the connection loop shows once it has read every list of a fixture.
fn snapshot_from(fixture: &Value) -> Arc<Snapshot> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let vibestd = FakeVibestd::from_state_fixture(fixture);
        let (live, mut snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::new(Notify::new()));
        tokio::spawn(live.run());
        loop {
            snapshots.changed().await.unwrap();
            if snapshots.borrow().state.note.is_empty() {
                tokio::time::sleep(Duration::from_millis(20)).await;
                return snapshots.borrow().clone();
            }
        }
    })
}

const RESOLVE: &str = "POST /api/attention/resolve";

fn read_of(session: &Session) -> String {
    format!("GET /api/session/{}/read", session.id())
}

/// A vibestd that answers what the project page asks by itself: the screen of its selected session.
fn with_screens(snapshot: &Snapshot) -> FakeVibestd {
    let vibestd = FakeVibestd::default();
    let screens = snapshot.state.sessions.iter().map(|session| {
        let read = format!("{} {}", read_of(session), session.environment_id());
        (read, json!({ "text": "$ vibest ls" }))
    });
    vibestd.data().answers.extend(screens);
    vibestd
}

fn open(cx: &mut TestAppContext, snapshot: Arc<Snapshot>, start: Start) -> (WindowHandle<Root>, Entity<Desktop>) {
    open_on(cx, &with_screens(&snapshot), snapshot, start)
}

/// Opens the window on a vibestd that keeps what it is asked.
fn open_on(
    cx: &mut TestAppContext,
    vibestd: &FakeVibestd,
    snapshot: Arc<Snapshot>,
    start: Start,
) -> (WindowHandle<Root>, Entity<Desktop>) {
    cx.update(|cx| {
        gpui_kit::init(cx);
        terminal::init(cx);
    });
    let mut desktop = None;
    let window = cx.open_window(size(px(1200.), px(760.)), |window, cx| {
        let view = cx.new(|cx| Desktop::new(snapshot, start, vibestd.client(), Cores::new(|_| None), cx));
        desktop = Some(view.clone());
        Root::new(view, window, cx)
    });
    (window, desktop.unwrap())
}

fn no_start() -> Start {
    Arc::new(|| {})
}

#[gpui_kit::test]
fn the_sidebar_opens_a_project_merged_across_machines_and_its_tabs(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = model::groups(&snapshot);
    let merged = groups
        .iter()
        .find(|g| g.members.len() > 1)
        .expect("a project on two machines");
    assert_eq!(model::elsewhere(merged).as_deref(), Some("Also on mac-mini"));
    let key = merged.key.clone();
    let (window, desktop) = open(cx, snapshot, no_start());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{key}"), cx);
        assert_eq!(
            desktop.read(cx).page(),
            &Page::Project {
                key: key.clone(),
                tab: Tab::Overview
            }
        );
        window.click("tab-agents", cx);
        assert_eq!(
            desktop.read(cx).page(),
            &Page::Project {
                key: key.clone(),
                tab: Tab::Agents
            }
        );
        window.click("tab-issues", cx);
        assert_eq!(
            desktop.read(cx).page(),
            &Page::Project {
                key: key.clone(),
                tab: Tab::Issues
            }
        );
    })
    .unwrap();
}

#[gpui_kit::test]
fn attention_lists_every_open_request(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = model::groups(&snapshot);
    let open: Vec<String> = model::open_asks(&snapshot, &groups)
        .iter()
        .map(|a| a.ask.info.attention_id.to_string())
        .collect();
    assert!(open.len() > 1);
    let (window, desktop) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("attention", cx);
        assert_eq!(desktop.read(cx).page(), &Page::Attention);
        for id in &open {
            assert!(window.try_find(format!("ask-{id}")).is_some(), "{id} is shown");
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_check_resolves_the_selected_request_and_it_leaves_the_list(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = model::groups(&snapshot);
    let asks = model::open_asks(&snapshot, &groups);
    let first = model::ask_sections(&asks)[0].asks[0].ask;
    let id = first.info.attention_id.to_string();
    let (environment_id, project_id) = (first.environment_id, first.info.project_id.as_str());
    let vibestd = FakeVibestd::default();
    let resolve = format!("{RESOLVE} {environment_id} {project_id}");
    vibestd.data().answers.insert(resolve, page(&json!([])));
    let (window, desktop) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("attention", cx);
        window.render_frame(cx);
        assert!(window.try_find(format!("ask-{id}")).is_some());
        window.click(format!("resolve-{id}"), cx);
        assert_eq!(desktop.read(cx).page(), &Page::Attention);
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
fn a_disconnected_machines_request_stays_and_offers_no_answer(cx: &mut TestAppContext) {
    let mut snapshot = Arc::unwrap_or_clone(snapshot_of("attention"));
    for environment in &mut snapshot.state.environments {
        environment.status = EnvironmentInfoStatus::Unreachable;
    }
    let snapshot = Arc::new(snapshot);
    let groups = model::groups(&snapshot);
    let asks = model::open_asks(&snapshot, &groups);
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
fn the_issues_tab_shows_the_board_and_switches_to_the_list(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let key = model::groups(&snapshot)[0].key.clone();
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{key}"), cx);
        window.click("tab-issues", cx);
        window.render_frame(cx);
        assert!(window.try_find("issues-view").is_some());
        window.click("issues-view", cx);
        window.render_frame(cx);
        assert!(window.try_find("issues-view").is_some());
    })
    .unwrap();
}

fn open_window(cx: &mut TestAppContext, snapshot: Arc<Snapshot>) -> (WindowHandle<Root>, Entity<Desktop>) {
    open(cx, snapshot, no_start())
}

#[gpui_kit::test]
fn start_vibest_runs_once_from_the_not_running_banner(cx: &mut TestAppContext) {
    let started = Arc::new(AtomicUsize::new(0));
    let count = started.clone();
    let snapshot = Arc::new(Snapshot {
        problem: Some(Problem::NotRunning),
        ..Snapshot::default()
    });
    let (window, _) = open(
        cx,
        snapshot,
        Arc::new(move || {
            count.fetch_add(1, Ordering::Relaxed);
        }),
    );
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("start-vibest", cx);
    })
    .unwrap();
    assert_eq!(started.load(Ordering::Relaxed), 1);
}

#[gpui_kit::test]
fn a_refusal_shows_what_to_run(cx: &mut TestAppContext) {
    let snapshot = Arc::new(Snapshot {
        problem: Some(Problem::Refused {
            message: "vibest is newer than this app.".into(),
            action: Some("vibest upgrade".into()),
        }),
        ..Snapshot::default()
    });
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("refused").is_some());
        assert!(window.try_find("start-vibest").is_none());
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_title_bar_toggle_hides_and_shows_the_sidebar(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let first = format!("project-{}", model::groups(&snapshot)[0].key);
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_some());
        window.click("toggle-sidebar", cx);
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_none());
        assert!(window.try_find("attention").is_none());
        window.click("toggle-sidebar", cx);
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_some());
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_new_snapshot_redraws_the_window(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let first = format!("project-{}", model::groups(&snapshot)[0].key);
    let (window, desktop) = open_on(cx, &with_screens(&snapshot), Arc::default(), no_start());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_none());
        assert!(window.try_find("tab-overview").is_none());
        desktop.update(cx, |desktop, cx| desktop.set(snapshot.clone(), cx));
        window.render_frame(cx);
        assert!(window.try_find(first.clone()).is_some());
        assert!(window.try_find("tab-overview").is_some());
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_first_snapshot_reads_the_selected_session_screen(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    open_on(cx, &vibestd, snapshot, no_start());
    cx.run_until_parked();
    assert!(
        vibestd.data().requests.iter().any(|r| r.path.ends_with("/read")),
        "the home page reads its first session's screen without another event"
    );
}

#[gpui_kit::test]
fn a_disconnected_machines_screen_is_read_once_it_is_back(cx: &mut TestAppContext) {
    let back = snapshot_of("machines");
    let mut gone = Snapshot::clone(&back);
    for environment in &mut gone.state.environments {
        environment.status = EnvironmentInfoStatus::Unreachable;
    }
    let groups = model::groups(&back);
    let (group, there) = groups
        .iter()
        .find_map(|g| g.tops.iter().find(|s| !s.local).map(|s| (g, s)))
        .expect("a session on another machine");
    let vibestd = with_screens(&back);
    let (window, desktop) = open_on(cx, &vibestd, Arc::new(gone), no_start());
    let read = read_of(there);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{}", group.key), cx);
        window.render_frame(cx);
        window.click(format!("session-tab-{}", there.key()), cx);
    })
    .unwrap();
    cx.run_until_parked();
    assert!(
        vibestd.asked(&read).is_empty(),
        "nothing is read from a disconnected machine"
    );
    cx.update_window(window.into(), |_, _, cx| {
        desktop.update(cx, |desktop, cx| desktop.set(back.clone(), cx));
    })
    .unwrap();
    cx.run_until_parked();
    assert_eq!(vibestd.asked(&read).len(), 1, "the screen is read after the reconnect");
}

#[gpui_kit::test]
fn a_refused_resolve_shows_why_and_can_be_tried_again(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = model::groups(&snapshot);
    let asks = model::open_asks(&snapshot, &groups);
    let first = model::ask_sections(&asks)[0].asks[0].ask.info.attention_id.to_string();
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
fn open_session_is_offered_only_with_a_session_to_open(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = model::groups(&snapshot);
    let asks = model::open_asks(&snapshot, &groups);
    let first = model::ask_sections(&asks)[0].asks[0].ask.info.attention_id.to_string();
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

/// The focus fixture with every session in this terminal.
fn snapshot_in(terminal: impl Fn(&Value) -> Value) -> Arc<Snapshot> {
    let mut fixture = fixture("focus");
    for step in fixture["steps"].as_array_mut().unwrap() {
        let sessions = step.pointer_mut("/lists/sessions").and_then(Value::as_array_mut);
        for session in sessions.into_iter().flatten() {
            session["terminal"] = terminal(&session["terminal"]);
        }
    }
    snapshot_from(&fixture)
}

fn until(cx: &mut TestAppContext, window: WindowHandle<Root>, done: impl Fn(&gpui_kit::Window) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        cx.executor().advance_clock(Duration::from_millis(50));
        cx.run_until_parked();
        let done = cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            done(window)
        });
        if done.unwrap() {
            return;
        }
        assert!(Instant::now() < deadline, "the window never got there");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[gpui_kit::test]
fn a_session_in_herdr_core_is_live_and_a_tab_switch_lets_it_go(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let socket = std::env::temp_dir().join(format!("vibest-desktop-hc-{}.sock", std::process::id()));
    let _ = std::fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let attached = Arc::new(AtomicU32::new(0));
    let count = attached.clone();
    let core = std::thread::spawn(move || {
        FakeCore::serve(listener.accept().unwrap().0, &[], move |request| {
            assert_eq!(request["method"], "terminal.attach");
            let channel = count.fetch_add(1, Ordering::Relaxed) + 1;
            Ok(json!({"channel": channel, "terminal": {"title": "zsh"}}))
        })
    });
    let snapshot = snapshot_in(|terminal| {
        let mut terminal = terminal.clone();
        terminal["target"]["socket"] = json!(socket);
        terminal
    });
    let groups = model::groups(&snapshot);
    let group = groups
        .iter()
        .find(|g| g.tops.len() > 1)
        .expect("a project with two tabs");
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{}", group.key), cx);
    })
    .unwrap();
    let live =
        |window: &gpui_kit::Window| window.try_find("live-terminal").is_some() && window.try_find("terminal").is_none();
    until(cx, window, live);
    let core = core.join().unwrap();
    let next = |wanted: u8| {
        loop {
            let (channel, kind, payload) = core.received();
            if kind == wanted {
                return (channel, payload);
            }
        }
    };

    let shown = attached.load(Ordering::Relaxed);
    cx.update_window(window.into(), |_, window, cx| {
        window.click("live-terminal", cx);
        window.press("x", cx);
        window.press("escape", cx);
    })
    .unwrap();
    assert_eq!(next(hc::DATA), (shown, b"x".to_vec()));
    assert_eq!(next(hc::DATA), (shown, b"\x1b".to_vec()));

    cx.update_window(window.into(), |_, window, cx| {
        window.click(format!("session-tab-{}", group.tops[1].key()), cx);
        window.render_frame(cx);
    })
    .unwrap();
    assert_eq!(next(hc::CLOSE).0, shown);
    until(cx, window, live);
    cx.update_window(window.into(), |_, window, cx| window.press("z", cx))
        .unwrap();
    assert_eq!(next(hc::DATA), (attached.load(Ordering::Relaxed), b"z".to_vec()));
    let _ = std::fs::remove_file(&socket);
}

#[gpui_kit::test]
fn a_session_elsewhere_shows_its_last_screen_and_why_it_is_not_live(cx: &mut TestAppContext) {
    let in_herdr = snapshot_in(|_| json!({"runtime": "herdr", "target": {"pane": "w1:p1"}}));
    let environment = in_herdr.state.local_environment_id.clone().unwrap();
    let elsewhere = snapshot_in(|terminal| {
        let mut terminal = terminal.clone();
        terminal["environmentId"] = json!(environment);
        terminal
    });
    let (window, desktop) = open_on(cx, &with_screens(&in_herdr), in_herdr, no_start());
    let shown = |window: &gpui_kit::Window| {
        window.try_find("terminal").is_some()
            && window.try_find("terminal-not-live").is_some()
            && window.try_find("live-terminal").is_none()
    };
    until(cx, window, shown);
    desktop.update(cx, |desktop, cx| desktop.set(elsewhere, cx));
    until(cx, window, shown);
}

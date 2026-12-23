//! The window in a headless GPUI test window, fed snapshots the connection loop makes from state fixtures played by a
//! fake vibestd: no vibestd, no ~/.vibest.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, Entity, TestAppContext, WindowHandle, point, px, size};
use serde_json::json;
use tokio::sync::Notify;
use vibest_api::Target;
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::fake::{FakeVibestd, page};
use vibest_desktop::live::{Live, Problem, Snapshot};
use vibest_desktop::model;
use vibest_desktop::style::{
    CARD_BORDER, EDGE, GAP, LIGHTS_INSET, MAIN_MIN, PANEL_MIN, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH,
};
use vibest_desktop::ui::{Desktop, Page, Start, Tab};
use vibest_state::model::Session;

/// What the connection loop shows once it has read every list of a fixture.
fn snapshot_of(name: &str) -> Arc<Snapshot> {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let fixture = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let vibestd = FakeVibestd::from_state_fixture(&fixture);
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
    cx.update(gpui_kit::init);
    let mut desktop = None;
    let window = cx.open_window(size(px(1200.), px(760.)), |window, cx| {
        let view = cx.new(|cx| Desktop::new(snapshot, start, vibestd.client(), cx));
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
fn a_page_takes_the_hidden_sidebars_room_and_leaves_the_traffic_lights_theirs(cx: &mut TestAppContext) {
    let left = |window: &gpui_kit::Window, id: &'static str| f32::from(window.find(id).bounds().left());
    let snapshot = snapshot_of("machines");
    let (window, desktop) = open_window(cx, snapshot.clone());
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("toggle-sidebar", cx);
        for page in [
            Page::Home,
            Page::Attention,
            Page::Automation,
            Page::Project {
                key: "gone".into(),
                tab: Tab::Overview,
            },
        ] {
            desktop.update(cx, |desktop, cx| desktop.open(page, cx));
            window.render_frame(cx);
            assert_eq!(left(window, "page"), EDGE);
            assert_eq!(left(window, "toggle-sidebar"), EDGE + LIGHTS_INSET);
        }
        let refused = Snapshot {
            problem: Some(Problem::Refused {
                message: "vibest is newer than this app.".into(),
                action: None,
            }),
            ..Snapshot::clone(&snapshot)
        };
        desktop.update(cx, |desktop, cx| desktop.set(Arc::new(refused), cx));
        window.render_frame(cx);
        assert_eq!(left(window, "refused"), EDGE + LIGHTS_INSET);
        assert_eq!(left(window, "toggle-sidebar"), EDGE + CARD_BORDER + EDGE);
    })
    .unwrap();
}

#[gpui_kit::test]
fn dragging_the_room_between_panes_resizes_them_within_the_layouts_limits(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert_eq!(window.find("page").bounds().left(), px(EDGE + SIDEBAR_WIDTH + GAP));
        let mut drag = |edge: &'static str, x: f32| {
            let from = window.find(edge).bounds().center();
            window.drag(from, point(px(x), from.y), cx);
            window.render_frame(cx);
            (window.find("page").bounds(), window.find(edge).bounds())
        };
        for (x, width) in [(10., SIDEBAR_MIN), (900., SIDEBAR_MAX), (300., 300. - EDGE)] {
            assert_eq!(drag("sidebar-edge", x).0.left(), px(EDGE + width + GAP));
        }
        let (page, least) = drag("panel-edge", 310.);
        assert_eq!(least.size.width, px(GAP));
        let (_, most) = drag("panel-edge", 1190.);
        let between = f32::from(page.size.width - (most.left() - least.left()));
        assert!((between - (MAIN_MIN + GAP + PANEL_MIN)).abs() < 1.);
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_narrow_window_keeps_the_panels_buttons_and_a_wide_one_brings_the_chosen_widths_back(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    let mut at = |width: f32, sidebar: Option<f32>| {
        cx.simulate_window_resize(window.into(), size(px(width), px(760.)));
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            if let Some(sidebar) = sidebar {
                let from = window.find("sidebar-edge").bounds().center();
                window.drag(from, point(px(EDGE + sidebar), from.y), cx);
                window.render_frame(cx);
            }
            for button in ["panel-full", "panel-full", "hide-panel", "show-panel"] {
                let bounds = window.find(button).bounds();
                assert!(bounds.right() <= px(width - EDGE), "{button} at {width}: {bounds:?}");
                window.click(button, cx);
                window.render_frame(cx);
            }
            assert!(window.try_find("panel-edge").is_some());
            f32::from(window.find("page").bounds().left()) - EDGE - GAP
        })
        .unwrap()
    };
    let beside = |width: f32| width - 2. * EDGE - 2. * GAP - MAIN_MIN - PANEL_MIN;
    assert_eq!(at(900., None), SIDEBAR_MIN);
    assert_eq!(at(1200., None), SIDEBAR_WIDTH);
    assert_eq!(at(1200., Some(SIDEBAR_MAX)), SIDEBAR_MAX);
    assert_eq!(at(1024., None), beside(1024.));
    assert_eq!(at(900., None), SIDEBAR_MIN);
    assert_eq!(at(1200., None), SIDEBAR_MAX);
    assert_eq!(at(1024., Some(SIDEBAR_MAX)), beside(1024.));
}

#[gpui_kit::test]
fn the_panel_in_full_screen_leads_back_to_the_conversation(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let session = format!("session-tab-{}", model::groups(&snapshot)[0].tops[0].key());
    let (window, desktop) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        let mut after = |id: &'static str| {
            window.render_frame(cx);
            window.click(id, cx);
            window.render_frame(cx);
            let shown = |id: &str| window.try_find(id.to_string()).is_some();
            (shown(&session), shown("tab-chat"), shown("tab-agents"))
        };
        assert_eq!(after("panel-full"), (false, true, true));
        assert_eq!(after("tab-chat"), (true, true, true));
        assert_eq!(after("tab-agents"), (false, true, true));
        assert_eq!(after("panel-full"), (true, false, true));
        assert_eq!(after("hide-panel"), (true, false, false));
        assert_eq!(after("show-panel"), (true, false, true));
        assert!(matches!(
            desktop.read(cx).page(),
            Page::Project { tab: Tab::Agents, .. }
        ));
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

//! The window in a headless GPUI test window, fed snapshots the connection loop makes from state fixtures played by a
//! fake vibestd: no vibestd, no ~/.vibest.

#[allow(dead_code, reason = "the terminal's own tests use the rest")]
#[path = "../../terminal/tests/fake_core/mod.rs"]
mod fake_core;

use std::os::unix::net::UnixListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use fake_core::FakeCore;
use gpui_kit::base::Root;
use gpui_kit::component::{Theme, ThemeMode};
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, ElementId, Entity, TestAppContext, WindowHandle, point, px, size};
use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_api::Target;
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::fake::{FakeVibestd, page};
use vibest_desktop::live::{Live, Problem, RETRY, Snapshot};
use vibest_desktop::model;
use vibest_desktop::style::{
    CARD_BORDER, EDGE, GAP, LIGHTS_INSET, MAIN_MIN, PANEL_MIN, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH,
};
use vibest_desktop::terminal;
use vibest_desktop::theme::DARK;
use vibest_desktop::ui::{Cores, Desktop, Page, Start, Tab};
use vibest_state::groups::{ProjectGroup, group_agents};
use vibest_state::model::Session;
use vibest_terminal::hc;
use vibest_terminal::place::Place;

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
        assert!((between - (MAIN_MIN + GAP + PANEL_MIN)).abs() < 2. * CARD_BORDER);
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_overview_leads_to_agents_and_issues(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let (window, desktop) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        for (jump, to) in [("overview-agents", Tab::Agents), ("overview-issues", Tab::Issues)] {
            window.render_frame(cx);
            window.click("tab-overview", cx);
            window.render_frame(cx);
            window.click(jump, cx);
            assert!(matches!(desktop.read(cx).page(), Page::Project { tab, .. } if *tab == to));
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn agents_lists_those_under_the_open_conversation(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = model::groups(&snapshot).remove(0);
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("tab-agents", cx);
        for top in &group.tops {
            window.render_frame(cx);
            window.click(format!("session-tab-{}", top.key()), cx);
            window.render_frame(cx);
            let under = group_agents(&group, top);
            assert!(!under.is_empty());
            for session in &group.sessions {
                let shown = window.try_find(format!("agent-{}", session.key())).is_some();
                assert_eq!(shown, under.contains(session), "{}", session.key());
            }
        }
    })
    .unwrap();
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

/// The terminal and the size of every attach a core was asked for. The first gets channel 1, the next one 2.
type Attaches = Arc<Mutex<Vec<(String, u64, u64)>>>;

/// The focus fixture with every session in a herdr-core on a socket of its own. `refusal` answers the attaches it is
/// not ready for, by their number. The cores that answer there arrive one for each of `connections`.
fn on_core(
    name: &str,
    connections: usize,
    refusal: fn(usize) -> Option<Value>,
) -> (Arc<Snapshot>, Attaches, mpsc::Receiver<FakeCore>) {
    let socket = std::env::temp_dir().join(format!("vibest-{name}-{}.sock", std::process::id()));
    let _ = std::fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let snapshot = snapshot_in(|terminal| {
        let mut terminal = terminal.clone();
        terminal["target"]["socket"] = json!(socket);
        terminal
    });
    let attaches = Attaches::default();
    let asked = attaches.clone();
    let (connected, cores) = mpsc::channel();
    std::thread::spawn(move || {
        for _ in 0..connections {
            let (stream, _) = listener.accept().unwrap();
            let asked = asked.clone();
            let core = FakeCore::serve(stream, &["size_control"], move |request| {
                assert_eq!(request["method"], "terminal.attach");
                let to = &request["params"];
                let size = |side: &str| to[side].as_u64().unwrap();
                let mut asked = asked.lock().unwrap();
                asked.push((to["terminal"].as_str().unwrap().into(), size("cols"), size("rows")));
                match refusal(asked.len()) {
                    Some(error) => Err(error),
                    None => Ok(json!({"channel": asked.len(), "size_control": true, "terminal": {"title": "zsh"}})),
                }
            });
            let _ = connected.send(core);
        }
        let _ = std::fs::remove_file(socket);
    });
    (snapshot, attaches, cores)
}

fn two_tabs(snapshot: &Snapshot) -> ProjectGroup {
    let mut groups = model::groups(snapshot).into_iter();
    groups.find(|g| g.tops.len() > 1).expect("a project with two tabs")
}

fn tab(session: &Session) -> String {
    format!("session-tab-{}", session.key())
}

fn place(session: &Session) -> Place {
    Cores::new(|_| None).place(&session.session).unwrap().unwrap()
}

fn click(cx: &mut TestAppContext, window: WindowHandle<Root>, id: impl Into<ElementId>) {
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(id, cx);
    })
    .unwrap();
}

fn asked_for(attaches: &Attaches, session: &Session) -> bool {
    let address = place(session).address;
    attaches
        .lock()
        .unwrap()
        .iter()
        .any(|(terminal, ..)| *terminal == address)
}

fn press(cx: &mut TestAppContext, window: WindowHandle<Root>, key: &str) {
    cx.update_window(window.into(), |_, window, cx| window.press(key, cx))
        .unwrap();
}

/// Draws a frame, and lets what waits for it run on.
fn frame(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    cx.executor().advance_clock(Duration::from_millis(50));
    cx.run_until_parked();
    cx.update_window(window.into(), |_, window, cx| window.render_frame(cx))
        .unwrap();
}

fn until(cx: &mut TestAppContext, window: WindowHandle<Root>, done: impl Fn(&gpui_kit::Window) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        frame(cx, window);
        if cx.update_window(window.into(), |_, window, _| done(window)).unwrap() {
            return;
        }
        assert!(Instant::now() < deadline, "the window never got there");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Lets the window try its cores again, more than once.
fn retries(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    for _ in 0..3 {
        cx.executor().advance_clock(RETRY);
        frame(cx, window);
    }
}

fn live(window: &gpui_kit::Window) -> bool {
    window.try_find("live-terminal").is_some() && window.try_find("terminal").is_none()
}

#[gpui_kit::test]
fn a_session_in_herdr_core_is_live_and_stays_attached_until_its_tab_goes(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, cores) = on_core("tabs", 1, |_| None);
    let group = two_tabs(&snapshot);
    let (first, second) = (&group.tops[0], &group.tops[1]);
    let (window, desktop) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    click(cx, window, format!("project-{}", group.key));
    until(cx, window, |window| live(window) && asked_for(&attaches, first));
    let core = cores.recv().unwrap();
    let channel = |session: &Session| {
        let address = place(session).address;
        let attaches = attaches.lock().unwrap();
        let attach = attaches.iter().position(|(terminal, ..)| *terminal == address);
        attach.expect("an attach for the session") as u32 + 1
    };
    let next = |session: &Session, wanted: u8| {
        loop {
            let (from, kind, payload) = core.received();
            if (from, kind) == (channel(session), wanted) {
                return payload;
            }
            assert_ne!(kind, hc::CLOSE, "channel {from} is let go");
        }
    };

    click(cx, window, "live-terminal");
    frame(cx, window);
    assert_eq!(next(first, hc::FOCUS), [1]);
    press(cx, window, "x");
    press(cx, window, "escape");
    assert_eq!(next(first, hc::DATA), b"x");
    assert_eq!(next(first, hc::DATA), b"\x1b");

    click(cx, window, tab(second));
    until(cx, window, |window| live(window) && asked_for(&attaches, second));
    assert_eq!(next(first, hc::FOCUS), [0]);
    assert_eq!(next(second, hc::FOCUS), [1], "a chosen tab decides the size");
    press(cx, window, "y");
    assert_eq!(next(second, hc::DATA), b"y");

    let attached = attaches.lock().unwrap().len();
    click(cx, window, tab(first));
    until(cx, window, live);
    press(cx, window, "z");
    assert_eq!(next(first, hc::DATA), b"z");
    assert_eq!(
        attaches.lock().unwrap().len(),
        attached,
        "the first tab was attached all along"
    );

    cx.update(|cx| Theme::change(ThemeMode::Dark, None, cx));
    let dark = format!("#{:06x}", DARK.background.0 >> 8);
    let mut untold = vec![channel(first), channel(second)];
    while !untold.is_empty() {
        let (from, kind, payload) = core.received();
        if kind == hc::FACTS && serde_json::from_slice::<Value>(&payload).unwrap()["bg"] == json!(dark) {
            untold.retain(|channel| *channel != from);
        }
    }

    let mut gone = (*snapshot).clone();
    gone.state.sessions.retain(|session| session.key() != first.key());
    desktop.update(cx, |desktop, cx| desktop.set(Arc::new(gone), cx));
    frame(cx, window);
    until(cx, window, live);
    next(first, hc::CLOSE);
}

#[gpui_kit::test]
fn a_terminal_behind_the_full_panel_is_not_attached(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, _cores) = on_core("full", 1, |_| None);
    let groups = model::groups(&snapshot);
    let other = groups[1..]
        .iter()
        .find(|g| !g.tops.is_empty())
        .expect("a second project");
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    let asked = || attaches.lock().unwrap().len();
    until(cx, window, |_| asked() == 1);

    click(cx, window, "panel-full");
    click(cx, window, format!("project-{}", other.key));
    for _ in 0..20 {
        frame(cx, window);
    }
    assert_eq!(asked(), 1, "nobody sees the second project's terminal");

    click(cx, window, "panel-full");
    until(cx, window, |_| asked() == 2);
    let attaches = attaches.lock().unwrap();
    assert_eq!(attaches[0].1, attaches[1].1, "both get the size of the same pane");
    assert_ne!((attaches[1].1, attaches[1].2), (80, 24));
}

#[gpui_kit::test]
fn a_terminal_the_core_cannot_reach_yet_says_so_and_goes_live_later(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, _, _cores) = on_core("reach", 1, |attach| {
        let refusal = json!({"code": -32000, "message": "mini is away", "data": {"kind": "unavailable"}});
        (attach == 1).then_some(refusal)
    });
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    until(cx, window, |window| {
        window.try_find("terminal").is_some() && window.try_find("terminal-not-live").is_some()
    });
    until(cx, window, live);
}

#[gpui_kit::test]
fn a_hidden_terminal_comes_back_once_its_tab_shows_again(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, cores) = on_core("hidden", 2, |_| None);
    let group = two_tabs(&snapshot);
    let (first, second) = (&group.tops[0], &group.tops[1]);
    let widths = |session: &Session| {
        let address = place(session).address;
        let attaches = attaches.lock().unwrap();
        let of_session = attaches.iter().filter(|(terminal, ..)| *terminal == address);
        of_session.map(|(_, cols, _)| *cols).collect::<Vec<_>>()
    };
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    click(cx, window, format!("project-{}", group.key));
    until(cx, window, |_| widths(first).len() == 1);
    click(cx, window, tab(second));
    until(cx, window, |_| widths(second).len() == 1);

    drop(cores.recv().unwrap());
    until(cx, window, |_| widths(second).len() == 2);
    retries(cx, window);
    assert_eq!(widths(first).len(), 1, "nobody sees the first terminal");

    cx.simulate_window_resize(window.into(), size(px(1400.), px(760.)));
    click(cx, window, tab(first));
    until(cx, window, |_| widths(first).len() == 2);
    let widths = widths(first);
    assert!(widths[1] > widths[0], "it has the size its pane has now: {widths:?}");
}

#[gpui_kit::test]
fn a_terminal_left_before_its_core_answers_starts_nothing(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, cores) = on_core("left", 1, |_| None);
    let group = two_tabs(&snapshot);
    let (first, second) = (&group.tops[0], &group.tops[1]);
    let socket = place(first).socket;
    let away = socket.with_extension("away");
    std::fs::rename(&socket, &away).unwrap();
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, tab(first));
    until(cx, window, |window| window.try_find("terminal-not-live").is_some());
    click(cx, window, tab(second));
    frame(cx, window);

    std::fs::rename(&away, &socket).unwrap();
    until(cx, window, live);
    retries(cx, window);
    let asked: Vec<_> = attaches.lock().unwrap().iter().map(|a| a.0.clone()).collect();
    assert_eq!(asked, [place(second).address]);
    press(cx, window, "x");
    let core = cores.recv().unwrap();
    let typed = std::iter::repeat_with(|| core.received()).find(|(_, kind, _)| *kind == hc::DATA);
    assert_eq!(typed.unwrap(), (1, hc::DATA, b"x".to_vec()));
}

#[gpui_kit::test]
fn a_late_terminal_leaves_the_keyboard_where_it_went_meanwhile(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, _, _cores) = on_core("late", 1, |_| None);
    let group = two_tabs(&snapshot);
    let socket = place(&group.tops[0]).socket;
    let away = socket.with_extension("away");
    std::fs::rename(&socket, &away).unwrap();
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, tab(&group.tops[0]));
    until(cx, window, |window| window.try_find("terminal-not-live").is_some());
    let field = cx.update(|cx| cx.focus_handle());
    cx.update_window(window.into(), |_, window, cx| window.focus(&field, cx))
        .unwrap();

    std::fs::rename(&away, &socket).unwrap();
    until(cx, window, live);
    assert!(
        cx.update_window(window.into(), |_, window, _| field.is_focused(window))
            .unwrap()
    );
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

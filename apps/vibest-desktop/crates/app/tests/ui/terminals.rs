//! The terminal of the tab on screen: live from a fake herdr-core, else the session's last screen.

#[allow(dead_code, reason = "the terminal's own tests use the rest")]
#[path = "../../../terminal/tests/fake_core/mod.rs"]
mod fake_core;

use std::os::unix::net::UnixListener;
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use fake_core::FakeCore;
use gpui_kit::base::Root;
use gpui_kit::component::{Theme, ThemeMode};
use gpui_kit::test::TestWindowExt;
use gpui_kit::{
    AppContext as _, Bounds, ClipboardItem, Entity, Modifiers, Pixels, Point, TestAppContext, VisualTestContext,
    Window, WindowHandle, point, px, size,
};
use serde_json::{Value, json};
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::exec::{Exec, Output};
use vibest_desktop::live::{RETRY, Snapshot};
use vibest_desktop::store::{PanelMode, Store, pane_of};
use vibest_desktop::terminals;
use vibest_desktop::theme::DARK;
use vibest_desktop::ui::live_terminal::Cores;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::project_tabs::{TabEntry, session_tab_key, terminal_tab_key};
use vibest_state::terminal_tabs::labels;
use vibest_terminal::hc;
use vibest_terminal::place::Place;

use crate::palette::find;
use crate::{
    click, fixture, frame, groups_of, no_start, open, open_on, open_on_core, open_window, press, read_of,
    snapshot_from, snapshot_of, tab, until, with_screens,
};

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
pub type Attaches = Arc<Mutex<Vec<(String, u64, u64)>>>;

/// The focus fixture with every session in a herdr-core on a socket of its own. `refusal` answers the attaches it is
/// not ready for, by their number. The cores that answer there arrive one for each of `connections`.
pub fn on_core(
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

pub fn two_tabs(snapshot: &Snapshot) -> ProjectGroup {
    let mut groups = groups_of(snapshot).into_iter();
    groups.find(|g| g.tops.len() > 1).expect("a project with two tabs")
}

fn place(session: &Session) -> Place {
    Cores::new(|_| None).place(&session.session).unwrap().unwrap()
}

/// The channel of a session's terminal, once the core was asked for it.
pub fn channel(attaches: &Attaches, session: &Session) -> Option<u32> {
    let address = place(session).address;
    let attaches = attaches.lock().unwrap();
    let at = attaches.iter().position(|(terminal, ..)| *terminal == address)?;
    Some(at as u32 + 1)
}

fn asked_for(attaches: &Attaches, session: &Session) -> bool {
    channel(attaches, session).is_some()
}

#[gpui_kit::test]
fn the_last_text_of_a_session_stays_once_it_ended(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = two_tabs(&snapshot);
    let (session, key) = (&group.tops[0], pane_of(&group.tops[0]));
    let (window, store) = open_window(cx, snapshot.clone());
    let shows = |cx: &mut TestAppContext| {
        frame(cx, window);
        store.read_with(cx, |store, _| assert_eq!(store.tab().unwrap().key(), key));
        cx.update_window(window.into(), |_, window, _| window.try_find("terminal").is_some())
            .unwrap()
    };
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, tab(session));
    until(cx, window, |window| window.try_find("terminal").is_some());
    let mut ended = Snapshot::clone(&snapshot);
    ended.state.sessions.retain(|other| other.key() != session.key());
    store.update(cx, |store, cx| store.set(Arc::new(ended), cx));
    assert!(shows(cx));
    store.update(cx, |store, cx| store.put_away(&group.key, &key, cx));
    frame(cx, window);
    store.update(cx, |store, cx| store.select_tab(&group.key, &key, cx));
    assert!(shows(cx), "it was put away and taken back");
}

/// Lets the window try its cores again, more than once.
fn retries(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    for _ in 0..3 {
        cx.executor().advance_clock(RETRY);
        frame(cx, window);
    }
}

pub fn live(window: &Window) -> bool {
    window.try_find("live-terminal").is_some() && window.try_find("terminal").is_none()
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
    let groups = groups_of(&back);
    let (group, there) = groups
        .iter()
        .find_map(|g| g.tops.iter().find(|s| !s.local).map(|s| (g, s)))
        .expect("a session on another machine");
    let vibestd = with_screens(&back);
    let (window, store) = open_on(cx, &vibestd, back.clone(), no_start());
    let read = read_of(there);
    click(cx, window, format!("project-{}", group.key));
    store.update(cx, |store, cx| store.set(Arc::new(gone), cx));
    click(cx, window, tab(there));
    cx.run_until_parked();
    assert!(
        vibestd.asked(&read).is_empty(),
        "nothing is read from a disconnected machine"
    );
    store.update(cx, |store, cx| store.set(back.clone(), cx));
    cx.run_until_parked();
    assert_eq!(vibestd.asked(&read).len(), 1, "the screen is read after the reconnect");
}

#[gpui_kit::test]
fn a_session_in_herdr_core_is_live_and_stays_attached_until_its_tab_goes(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, cores) = on_core("tabs", 1, |_| None);
    let group = two_tabs(&snapshot);
    let (first, second) = (&group.tops[0], &group.tops[1]);
    let (window, store) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    click(cx, window, format!("project-{}", group.key));
    until(cx, window, |window| live(window) && asked_for(&attaches, first));
    let core = cores.recv().unwrap();
    let channel = |session: &Session| channel(&attaches, session).expect("an attach for the session");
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
    store.update(cx, |store, cx| store.set(Arc::new(gone), cx));
    frame(cx, window);
    let ended = pane_of(first);
    store.read_with(cx, |store, _| {
        assert!(store.has_ended(&ended));
        assert_eq!(store.tab().unwrap().key(), ended, "it stays until the person closes it");
    });
    until(cx, window, live);
    click(cx, window, format!("close-tab-{ended}"));
    frame(cx, window);
    until(cx, window, live);
    assert_eq!(
        tab(second),
        store.read_with(cx, |store, _| format!("tab-{}", store.tab().unwrap().key()))
    );
    next(first, hc::CLOSE);
}

#[gpui_kit::test]
fn a_terminal_behind_the_full_panel_is_not_attached(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let (snapshot, attaches, _cores) = on_core("full", 1, |_| None);
    let groups = groups_of(&snapshot);
    let other = groups[1..]
        .iter()
        .find(|g| !g.tops.is_empty())
        .expect("a second project");
    let (window, store) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    let asked = || attaches.lock().unwrap().len();
    until(cx, window, |_| asked() == 1);

    store.update(cx, |store, cx| store.set_panel_mode(PanelMode::Panel, cx));
    click(cx, window, format!("project-{}", other.key));
    for _ in 0..20 {
        frame(cx, window);
    }
    assert_eq!(asked(), 1, "nobody sees the second project's terminal");

    store.update(cx, |store, cx| store.set_panel_mode(PanelMode::Split, cx));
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
    click(cx, window, "tab-issues");
    click(cx, window, "issues-search");
    let focused = |cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, cx| window.focused(cx))
            .unwrap()
    };
    let field = focused(cx).expect("the search has the keyboard");

    std::fs::rename(&away, &socket).unwrap();
    until(cx, window, live);
    assert_eq!(focused(cx), Some(field));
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
    let (window, store) = open_on(cx, &with_screens(&in_herdr), in_herdr, no_start());
    let shown = |window: &Window| {
        window.try_find("terminal").is_some()
            && window.try_find("terminal-not-live").is_some()
            && window.try_find("live-terminal").is_none()
    };
    until(cx, window, shown);
    store.update(cx, |store, cx| store.set(elsewhere, cx));
    until(cx, window, shown);
}

const EVENTS: u32 = 100;

pub fn socket_of(name: &str) -> String {
    let file = format!("vibest-{name}-{}.sock", std::process::id());
    std::env::temp_dir().join(file).to_string_lossy().into_owned()
}

pub fn shell(address: &str, labels: &Value) -> Value {
    json!({
        "address": address, "state": "live", "created_ms": 1, "cwd": "/", "labels": labels, "pid": 1, "title": "",
        "foreground": { "pid": 1, "name": "-zsh", "argv": ["-zsh"], "cwd": "/" }
    })
}

/// What a core was asked for: the method and its parameters.
type Calls = Arc<Mutex<Vec<(String, Value)>>>;

pub fn asked(calls: &Calls, method: &str) -> Vec<Value> {
    let calls = calls.lock().unwrap();
    let of_method = calls.iter().filter(|(asked, _)| asked == method);
    of_method.map(|(_, params)| params.clone()).collect()
}

/// The channel of a terminal: the first attach got 1, the next one 2.
pub fn channel_of(calls: &Calls, address: &str) -> Option<u32> {
    let attaches = asked(calls, "terminal.attach");
    let at = attaches.iter().position(|attach| attach["terminal"] == address)?;
    Some(at as u32 + 1)
}

/// The herdr-core of this computer, at `socket_of(name)`. It has these terminals; those it is asked to run are t90, t91…
pub fn default_core(name: &str, mut terminals: Vec<Value>) -> (Calls, mpsc::Receiver<FakeCore>) {
    let socket = socket_of(name);
    let _ = std::fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let calls = Calls::default();
    let asked = calls.clone();
    let (connected, cores) = mpsc::channel();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let (mut attached, mut ran) = (0, 90..);
        let core = FakeCore::serve(stream, &["size_control"], move |request| {
            let (method, params) = (request["method"].as_str().unwrap(), &request["params"]);
            asked.lock().unwrap().push((method.into(), params.clone()));
            match method {
                "events.subscribe" => Ok(json!({ "channel": EVENTS, "seq": 0, "terminals": terminals })),
                "terminal.run" => Ok(shell(&format!("t{}", ran.next().unwrap()), &params["labels"])),
                "terminal.kill" => {
                    let mut ended = shell(params["terminal"].as_str().unwrap(), &json!({}));
                    ended["state"] = "finished".into();
                    Ok(ended)
                }
                "terminal.label" => {
                    let mut listed = terminals.iter_mut();
                    let of = listed.find(|listed| listed["address"] == params["terminal"]).unwrap();
                    for (name, value) in params["labels"].as_object().unwrap() {
                        of["labels"][name] = value.clone();
                    }
                    Ok(of.clone())
                }
                "terminal.attach" => {
                    attached += 1;
                    Ok(json!({ "channel": attached, "size_control": true, "terminal": { "title": "zsh" } }))
                }
                _ => Err(json!({ "code": -32601, "message": method })),
            }
        });
        let _ = connected.send(core);
        let _ = std::fs::remove_file(socket);
    });
    (calls, cores)
}

fn tell(core: &FakeCore, kind: &str, terminal: &str, data: Value) {
    let event = json!({ "type": kind, "terminal": terminal, "data": data, "seq": 1 });
    let line = format!("{}\n", json!({ "jsonrpc": "2.0", "method": "event", "params": event }));
    core.send(EVENTS, hc::DATA, line.as_bytes());
}

/// Lets the window run until the store has got there.
pub fn until_store(
    cx: &mut TestAppContext,
    window: WindowHandle<Root>,
    store: &Entity<Store>,
    done: impl Fn(&Store) -> bool,
) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !store.read_with(cx, |store, _| done(store)) {
        assert!(Instant::now() < deadline, "the store never got there");
        frame(cx, window);
    }
}

/// The terminal on this channel gets the keyboard, and what the person types.
pub fn types_into(cx: &mut TestAppContext, window: WindowHandle<Root>, core: &FakeCore, key: &str, channel: u32) {
    let focused = (channel, hc::FOCUS, vec![1]);
    until(cx, window, |_| core.arrived().contains(&focused));
    types(cx, window, core, key, channel);
}

/// What the person types goes to the terminal on this channel.
pub fn types(cx: &mut TestAppContext, window: WindowHandle<Root>, core: &FakeCore, key: &str, channel: u32) {
    press(cx, window, key);
    let typed = std::iter::repeat_with(|| core.received()).find(|(_, kind, _)| *kind == hc::DATA);
    assert_eq!(typed.unwrap(), (channel, hc::DATA, key.as_bytes().to_vec()));
}

#[gpui_kit::test]
fn a_projects_terminal_opens_beside_its_sessions_and_asks_before_it_ends_a_program(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let (calls, core) = default_core("plain", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("plain")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let session = place(&group.tops[0]).address;
    until(cx, window, |window| {
        live(window) && channel_of(&calls, &session).is_some()
    });
    let core = core.recv().unwrap();

    cx.update_window(window.into(), |_, window, cx| {
        terminals::open(&store, &group.key, None, None, window, cx);
    })
    .unwrap();
    until(cx, window, |window| live(window) && channel_of(&calls, "t90").is_some());
    let run = asked(&calls, "terminal.run").remove(0);
    assert_eq!(run["cwd"], home.project.project.directory.as_str());
    assert_eq!(run["labels"], labels(home.project.id()));
    let shown = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.tab().unwrap().key());
    let key = terminal_tab_key(&home.place.environment_id, "t90");
    assert_eq!(shown(cx), key);
    types_into(cx, window, &core, "x", channel_of(&calls, "t90").unwrap());

    let vim = json!({ "pid": 2, "name": "vim", "argv": ["vim"], "cwd": "/tmp" });
    tell(&core, "foreground", "t90", vim);
    let runs_vim = |store: &Store| store.terminals().and_then(|core| core.program("t90")) == Some("vim");
    until_store(cx, window, &store, runs_vim);
    click(cx, window, format!("close-tab-{key}"));
    until(cx, window, |window| window.try_find("ok").is_some());
    assert!(asked(&calls, "terminal.kill").is_empty());
    click(cx, window, "ok");
    until(cx, window, |window| window.try_find(format!("tab-{key}")).is_none());
    assert_eq!(asked(&calls, "terminal.kill"), [json!({ "terminal": "t90" })]);
    assert_eq!(format!("tab-{}", shown(cx)), tab(&group.tops[0]));
    types_into(cx, window, &core, "y", channel_of(&calls, &session).unwrap());
}

#[gpui_kit::test]
fn a_projects_terminals_are_found_again_and_their_tab_goes_with_exit(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let (calls, core) = default_core("again", vec![shell("t90", &labels(home.project.id()))]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("again")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let key = terminal_tab_key(&home.place.environment_id, "t90");
    let tab = format!("tab-{key}");
    until(cx, window, |window| window.try_find(tab.clone()).is_some());
    store.update(cx, |store, cx| store.select_tab(&group.key, &key, cx));
    until(cx, window, |window| live(window) && channel_of(&calls, "t90").is_some());

    let exit = json!({ "reason": "exited", "exit_code": 0 });
    let core = core.recv().unwrap();
    tell(&core, "finished", "t90", exit);
    until(cx, window, |window| window.try_find(tab.clone()).is_none());
}

pub fn bounds(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &str) -> Bounds<Pixels> {
    let id = id.to_string();
    cx.update_window(window.into(), |_, window, _| window.find(id).bounds())
        .unwrap()
}

fn drag(cx: &mut TestAppContext, window: WindowHandle<Root>, from: Point<Pixels>, to: Point<Pixels>) {
    cx.update_window(window.into(), |_, window, cx| window.drag(from, to, cx))
        .unwrap();
    frame(cx, window);
}

#[gpui_kit::test]
fn a_tab_is_split_arranged_and_goes_on_as_the_terminal_that_is_left(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let (calls, core) = default_core("split", vec![shell("t80", &labels(home.project.id()))]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("split")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let [first, second] = ["t80", "t90"].map(|id| terminal_tab_key(&home.place.environment_id, id));
    let [left, right] = [&first, &second].map(|key| format!("pane-{key}"));
    until(cx, window, |window| window.try_find(format!("tab-{first}")).is_some());
    store.update(cx, |store, cx| store.select_tab(&group.key, &first, cx));
    until(cx, window, |_| channel_of(&calls, "t80").is_some());
    let core = core.recv().unwrap();
    types_into(cx, window, &core, "a", channel_of(&calls, "t80").unwrap());

    press(cx, window, "cmd-d");
    until(cx, window, |_| channel_of(&calls, "t90").is_some());
    assert_eq!(asked(&calls, "terminal.run")[0]["cwd"], "/");
    let whole = bounds(cx, window, &left).union(&bounds(cx, window, &right));
    let share = |pane: Bounds<Pixels>| {
        let from = pane.origin - whole.origin;
        let (width, height) = (whole.size.width, whole.size.height);
        let shares = [
            from.x / width,
            from.y / height,
            pane.size.width / width,
            pane.size.height / height,
        ];
        shares.map(|share| (share * 10.).round() as i32)
    };
    assert_eq!(share(bounds(cx, window, &left)), [0, 0, 5, 10]);
    assert_eq!(share(bounds(cx, window, &right)), [5, 0, 5, 10]);
    let own_tab = |window: &Window| window.try_find(format!("tab-{second}")).is_some();
    assert!(!cx.update_window(window.into(), |_, window, _| own_tab(window)).unwrap());
    types_into(cx, window, &core, "b", channel_of(&calls, "t90").unwrap());
    press(cx, window, "cmd-alt-left");
    frame(cx, window);
    types_into(cx, window, &core, "c", channel_of(&calls, "t80").unwrap());

    press(cx, window, "f2");
    until(cx, window, |window| window.try_find("ok").is_some());
    cx.update_window(window.into(), |_, window, cx| window.input("build server", cx))
        .unwrap();
    press(cx, window, "enter");
    until(cx, window, |window| window.try_find("ok").is_none());
    store.read_with(cx, |store, _| assert_eq!(store.tab().unwrap().label(), "build server"));
    types(cx, window, &core, "n", channel_of(&calls, "t80").unwrap());

    let edge = bounds(cx, window, "pane-edge-0").center();
    let to = point(whole.left() + whole.size.width * 0.7, edge.y);
    let groups = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.groups().as_ptr());
    let before = groups(cx);
    drag(cx, window, edge, to);
    assert_eq!(share(bounds(cx, window, &left)), [0, 0, 7, 10]);
    assert_eq!(groups(cx), before, "the projects are not worked out again");

    press(cx, window, "cmd-shift-enter");
    until(cx, window, |window| window.try_find(right.clone()).is_none());
    assert_eq!(share(bounds(cx, window, &left)), [0, 0, 10, 10]);
    press(cx, window, "cmd-shift-enter");
    until(cx, window, |window| window.try_find(right.clone()).is_some());

    let (own, other) = (bounds(cx, window, &left), bounds(cx, window, &right));
    let grip = point(own.center().x, own.top() + px(9.));
    drag(cx, window, grip, point(other.center().x, other.bottom() - px(20.)));
    assert_eq!(share(bounds(cx, window, &right)), [0, 0, 10, 5]);
    assert_eq!(share(bounds(cx, window, &left)), [0, 5, 10, 5]);

    store.update(cx, |store, _| {
        let (splits, saved) = (store.splits().clone(), store.saved());
        store.restore(saved);
        assert_eq!(*store.splits(), splits);
    });

    tell(&core, "finished", "t80", json!({ "reason": "exited", "exit_code": 0 }));
    until(cx, window, own_tab);
    assert_eq!(share(bounds(cx, window, &right)), [0, 0, 10, 10]);
    types_into(cx, window, &core, "d", channel_of(&calls, "t90").unwrap());
}

#[gpui_kit::test]
fn the_files_follow_a_shell_and_are_dragged_into_it(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let (calls, core) = default_core("files", vec![shell("t80", &labels(home.project.id()))]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("files")));
    // The shell is in "/".
    let exec = Exec::fake(|command| match command.argv.last().map(String::as_str) {
        Some("/") => Output {
            code: Some(0),
            stdout: b"f\0to do.txt\0".into(),
            ..Output::default()
        },
        _ => Output::default(),
    });
    let (window, store) = open(cx, &with_screens(&snapshot), snapshot, no_start(), here, exec);
    let key = terminal_tab_key(&home.place.environment_id, "t80");
    until(cx, window, |window| window.try_find(format!("tab-{key}")).is_some());
    store.update(cx, |store, cx| {
        store.select_tab(&group.key, &key, cx);
        store.show_tab(PanelTab::Files, cx);
    });
    let file = "file-to do.txt";
    until(cx, window, |window| {
        live(window) && channel_of(&calls, "t80").is_some() && window.try_find(file).is_some()
    });
    let core = core.recv().unwrap();
    let [from, to] = [file, "live-terminal"].map(|id| bounds(cx, window, id).center());
    drag(cx, window, from, to);
    let typed = std::iter::repeat_with(|| core.received()).find(|(_, kind, _)| *kind == hc::DATA);
    assert_eq!(typed.unwrap().2, b"'/to do.txt' ");
}

#[gpui_kit::test]
fn a_commit_goes_to_the_repository_the_shell_is_in(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let (calls, core) = default_core("commit", vec![shell("t80", &labels(home.project.id()))]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("commit")));
    // The repository /beside is not in the project. Its hook refuses the first commit.
    let ran = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
    let runs = ran.clone();
    let project = home.project.project.repositories[0].path.clone();
    let exec = Exec::fake(move |command| {
        let folder = command.cwd.as_deref().unwrap_or_default();
        let is = |word: &str| command.argv.iter().any(|arg| arg == word);
        let refuses = |why: &str| Output {
            code: Some(128),
            stderr: why.into(),
            ..Output::default()
        };
        let (repository, file) = match folder.strip_prefix("/beside") {
            Some(_) => ("/beside", "beside.rs"),
            None if folder == project => (folder, "project.rs"),
            None => return refuses("fatal: not a git repository (or any of the parent directories): .git"),
        };
        let step = command.argv.get(1).map_or("", String::as_str);
        if ["add", "commit", "reset"].contains(&step) {
            let mut runs = runs.lock().unwrap();
            runs.push((step.into(), folder.into()));
            let commits = runs.iter().filter(|(step, _)| step == "commit").count();
            if step == "commit" && commits == 1 {
                return refuses("lint: no test");
            }
        }
        let text = if is("--show-toplevel") {
            format!("{repository}\n")
        } else if is("worktree") {
            format!("worktree {repository}\nHEAD aaa\nbranch refs/heads/main\n")
        } else if is("refs/heads") {
            "main\n".into()
        } else if is("for-each-ref") {
            "refs/heads/main\t\n".into()
        } else if is("--name-status") && !is("--cached") {
            format!("M\0{file}\0")
        } else if is("--numstat") && !is("--cached") {
            format!("1\t1\t{file}\0")
        } else {
            String::new()
        };
        Output {
            code: Some(0),
            stdout: text.into_bytes(),
            ..Output::default()
        }
    });
    let (window, store) = open(cx, &with_screens(&snapshot), snapshot, no_start(), here, exec);
    let key = terminal_tab_key(&home.place.environment_id, "t80");
    until(cx, window, |window| window.try_find(format!("tab-{key}")).is_some());
    store.update(cx, |store, cx| {
        store.select_tab(&group.key, &key, cx);
        store.show_tab(PanelTab::Overview, cx);
    });
    until(cx, window, |_| channel_of(&calls, "t80").is_some());
    let core = core.recv().unwrap();
    let goes_to = |folder: &str| {
        let zsh = json!({ "pid": 1, "name": "-zsh", "argv": ["-zsh"], "cwd": folder });
        tell(&core, "foreground", "t80", zsh);
    };
    let shows = |window: &Window, id: &str| window.try_find(id.to_string()).is_some();

    goes_to("/beside/src");
    until(cx, window, |window| shows(window, "context-changes"));
    click(cx, window, "context-changes");
    until(cx, window, |window| shows(window, "change-Unstaged-beside.rs"));
    click(cx, window, "commit-message");
    cx.update_window(window.into(), |_, window, cx| window.input("Say hello", cx))
        .unwrap();
    press(cx, window, "enter");
    until(cx, window, |window| shows(window, "commit-problem"));
    // The message is still there, and every change is taken again.
    press(cx, window, "enter");
    until(cx, window, |window| {
        !shows(window, "commit-problem") && ran.lock().unwrap().len() == 5
    });
    let steps = ["add", "commit", "reset", "add", "commit"].map(|step| (step.to_string(), "/beside".to_string()));
    assert_eq!(*ran.lock().unwrap(), steps);

    goes_to("/nowhere");
    until(cx, window, |window| {
        let note = window.try_find("changes-note");
        note.is_some_and(|note| note.label() == Some("Not a git checkout")) && !shows(window, "commit-message")
    });
    goes_to(&home.project.project.directory);
    until(cx, window, |window| shows(window, "change-Unstaged-project.rs"));
}

#[gpui_kit::test]
fn a_shell_beside_a_session_closes_without_its_tab(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (calls, core) = default_core("beside", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("beside")));
    let (window, _) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let session = place(&group.tops[0]).address;
    until(cx, window, |_| channel_of(&calls, &session).is_some());
    click(cx, window, tab(&group.tops[0]));
    let core = core.recv().unwrap();
    types_into(cx, window, &core, "a", channel_of(&calls, &session).unwrap());

    press(cx, window, "cmd-shift-d");
    until(cx, window, |_| channel_of(&calls, "t90").is_some());
    types_into(cx, window, &core, "b", channel_of(&calls, "t90").unwrap());
    press(cx, window, "cmd-shift-w");
    let shell = terminal_tab_key(&group.members[0].place.environment_id, "t90");
    until(cx, window, |window| {
        window.try_find(format!("pane-{shell}")).is_none() && window.try_find(tab(&group.tops[0])).is_some()
    });
    assert_eq!(asked(&calls, "terminal.kill"), [json!({ "terminal": "t90" })]);
    frame(cx, window);
    types_into(cx, window, &core, "c", channel_of(&calls, &session).unwrap());
}

/// The machines fixture, after a change to the sessions that each machine lists.
fn machines(change: impl Fn(&mut Vec<Value>)) -> Arc<Snapshot> {
    let mut fixture = fixture("machines");
    for step in fixture["steps"].as_array_mut().unwrap() {
        let sessions = step.pointer_mut("/lists/sessions").and_then(Value::as_array_mut);
        sessions.into_iter().for_each(&change);
    }
    snapshot_from(&fixture)
}

pub const STARTED: &str = "ses_000000000080FixtureFixture";
const HELPER: &str = "ses_000000000081FixtureFixture";

/// The machines fixture with a session of this project that was started in a terminal. It works in a folder of its own and
/// has a helper.
pub fn once_started(project: &str, terminal: &str) -> Arc<Snapshot> {
    machines(|sessions| {
        let main = |session: &&Value| session["projectId"] == project && session["parentSessionId"].is_null();
        let Some(mut started) = sessions.iter().find(main).cloned() else {
            return;
        };
        started["sessionId"] = STARTED.into();
        started["directory"] = "/work/started".into();
        started["terminal"]["target"]["address"] = terminal.into();
        let mut helper = started.clone();
        helper["sessionId"] = HELPER.into();
        helper["parentSessionId"] = STARTED.into();
        helper["terminal"] = Value::Null;
        sessions.extend([started, helper]);
    })
}

/// The person starts a session in a terminal of this project.
fn start_session(cx: &mut TestAppContext, store: &Entity<Store>, core: &FakeCore, project: &str, terminal: &str) {
    let mut named = labels(project);
    named["vibest.session"] = STARTED.into();
    tell(core, "labels", terminal, json!({ "labels": named }));
    store.update(cx, |store, cx| store.set(once_started(project, terminal), cx));
}

#[gpui_kit::test]
fn go_to_gives_a_session_the_keyboard_beside_a_shell_that_fills_the_tab(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = machines(|sessions| {
        let mut mains = sessions.iter_mut();
        if let Some(main) = mains.find(|session| session["terminal"]["target"]["address"] == "t1") {
            main["title"] = "the agent".into();
        }
    });
    let agent = groups_of(&snapshot).remove(0).tops.remove(0);
    let pane = format!("pane-{}", session_tab_key(agent.environment_id(), agent.id()));
    let (calls, core) = default_core("beside-shell", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("beside-shell")));
    let (window, _) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    until(cx, window, |_| channel_of(&calls, "t1").is_some());
    let core = core.recv().unwrap();
    types_into(cx, window, &core, "a", channel_of(&calls, "t1").unwrap());
    press(cx, window, "cmd-d");
    until(cx, window, |_| channel_of(&calls, "t90").is_some());
    types_into(cx, window, &core, "b", channel_of(&calls, "t90").unwrap());

    press(cx, window, "cmd-shift-enter");
    until(cx, window, |window| window.try_find(pane.clone()).is_none());
    find(cx, window, "cmd-p", "the agent");
    until(cx, window, |window| window.try_find(pane.clone()).is_some());
    types(cx, window, &core, "c", channel_of(&calls, "t1").unwrap());
}

#[gpui_kit::test]
fn the_panel_follows_the_session_of_the_pane_with_the_keyboard(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (project, agent) = (group.members[0].project.id(), &group.tops[0]);
    let (calls, core) = default_core("followed", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("followed")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot.clone(), no_start(), here);
    until(cx, window, |_| channel_of(&calls, "t1").is_some());
    let core = core.recv().unwrap();
    types_into(cx, window, &core, "a", channel_of(&calls, "t1").unwrap());
    // The conversation, its helpers, and the folder of Files and Changes.
    let followed = |cx: &mut TestAppContext| {
        store.read_with(cx, |store, _| {
            let helpers = store.project().unwrap().agents.iter();
            let folder = store.project_place().unwrap().place.wanted;
            let helpers: Vec<String> = helpers.map(|card| card.session.id().to_string()).collect();
            (store.session().unwrap().id().to_string(), helpers, folder)
        })
    };
    let of_agent = followed(cx);
    assert_eq!((of_agent.0.as_str(), of_agent.2.as_str()), (agent.id(), "/work"));
    assert!(!of_agent.1.is_empty());

    press(cx, window, "cmd-d");
    until(cx, window, |_| channel_of(&calls, "t90").is_some());
    types_into(cx, window, &core, "b", channel_of(&calls, "t90").unwrap());
    assert_eq!(followed(cx), of_agent, "a shell is about the session beside it");

    start_session(cx, &store, &core, project, "t90");
    let of_started = (
        STARTED.to_string(),
        vec![HELPER.to_string()],
        "/work/started".to_string(),
    );
    until_store(cx, window, &store, |store| {
        store.session().is_some_and(|session| session.id() == STARTED)
    });
    assert_eq!(followed(cx), of_started);
    press(cx, window, "cmd-alt-left");
    assert_eq!(followed(cx), of_agent);
    press(cx, window, "cmd-alt-right");
    assert_eq!(followed(cx), of_started);
}

#[gpui_kit::test]
fn a_session_started_in_a_terminal_takes_over_its_tab(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let ours = labels(home.project.id());
    let (calls, core) = default_core("started", vec![shell("t80", &ours), shell("t81", &ours)]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("started")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let terminal = terminal_tab_key(&home.place.environment_id, "t80");
    until(cx, window, |window| {
        window.try_find(format!("tab-{terminal}")).is_some()
    });
    store.update(cx, |store, cx| store.select_tab(&group.key, &terminal, cx));
    until(cx, window, |_| channel_of(&calls, "t80").is_some());
    let (core, channel) = (core.recv().unwrap(), channel_of(&calls, "t80").unwrap());
    types_into(cx, window, &core, "a", channel);
    let row = |cx: &mut TestAppContext| {
        let keys = |store: &Store| store.tabs(&group.key).iter().map(TabEntry::key).collect::<Vec<_>>();
        store.read_with(cx, |store, _| keys(store))
    };
    let before = row(cx);

    start_session(cx, &store, &core, home.project.id(), "t80");
    let session = session_tab_key(&home.place.environment_id, STARTED);
    until_store(cx, window, &store, |store| {
        store.tab().is_some_and(|tab| tab.key() == session)
    });
    let taken = before.iter().map(|key| if *key == terminal { &session } else { key });
    assert_eq!(row(cx), taken.cloned().collect::<Vec<_>>());
    frame(cx, window);
    types(cx, window, &core, "b", channel);
    let attaches = asked(&calls, "terminal.attach");
    let attaches = attaches.iter().filter(|to| to["terminal"] == "t80");
    assert_eq!(attaches.count(), 1, "the terminal on screen stays as it is");
}

#[gpui_kit::test]
fn close_extra_tabs_ends_the_terminals_of_a_project_after_a_question(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let ours = labels(home.project.id());
    let (calls, core) = default_core("extra", vec![shell("t80", &ours), shell("t81", &ours)]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("extra")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let tabs = ["t80", "t81"].map(|id| format!("tab-{}", terminal_tab_key(&home.place.environment_id, id)));
    until(cx, window, |window| {
        tabs.iter().all(|tab| window.try_find(tab.clone()).is_some())
    });
    let core = core.recv().unwrap();
    let vim = json!({ "pid": 2, "name": "vim", "argv": ["vim"], "cwd": "/tmp" });
    tell(&core, "foreground", "t80", vim);
    let runs_vim = |store: &Store| store.terminals().and_then(|core| core.program("t80")) == Some("vim");
    until_store(cx, window, &store, runs_vim);

    cx.update_window(window.into(), |_, window, cx| {
        window.right_click(format!("project-{}", group.key), cx);
    })
    .unwrap();
    until(cx, window, |window| window.try_find("popup-menu").is_some());
    for key in ["up", "up", "enter"] {
        press(cx, window, key);
    }
    until(cx, window, |window| window.try_find("ok").is_some());
    assert!(asked(&calls, "terminal.kill").is_empty());
    click(cx, window, "ok");
    until(cx, window, |window| {
        tabs.iter().all(|tab| window.try_find(tab.clone()).is_none())
    });
    // Each is asked for on its own, so either comes first.
    let mut killed = asked(&calls, "terminal.kill");
    killed.sort_by_key(|call| call["terminal"].to_string());
    assert_eq!(killed, ["t80", "t81"].map(|id| json!({ "terminal": id })));
}

#[gpui_kit::test]
fn the_address_of_another_sessions_terminal_opens_a_look_into_it(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (calls, core) = default_core("named", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("named")));
    let (window, _) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let session = place(&group.tops[0]).address;
    until(cx, window, |window| {
        live(window) && channel_of(&calls, &session).is_some()
    });
    let core = core.recv().unwrap();
    core.send(channel_of(&calls, &session).unwrap(), hc::DATA, b"t7 waits for you");

    let on_address = bounds(cx, window, "live-terminal").origin + point(px(10.), px(12.));
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut looks = false;
    while !looks {
        assert!(Instant::now() < deadline, "the look never opened");
        VisualTestContext::from_window(window.into(), cx).simulate_click(on_address, Modifiers::command());
        frame(cx, window);
        let open = |window: &Window| window.try_find("peek-open").is_some();
        looks = cx.update_window(window.into(), |_, window, _| open(window)).unwrap();
    }
    until(cx, window, |_| channel_of(&calls, "t7").is_some());
}

#[gpui_kit::test]
fn the_menu_of_a_terminal_starts_with_paste_while_nothing_is_selected(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (calls, core) = default_core("menu", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("menu")));
    let (window, _) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let session = place(&group.tops[0]).address;
    until(cx, window, |window| {
        live(window) && channel_of(&calls, &session).is_some()
    });
    let core = core.recv().unwrap();
    cx.write_to_clipboard(ClipboardItem::new_string("pasted".into()));
    cx.update_window(window.into(), |_, window, cx| window.right_click("live-terminal", cx))
        .unwrap();
    until(cx, window, |window| window.try_find("popup-menu").is_some());
    press(cx, window, "down");
    press(cx, window, "enter");
    let typed = std::iter::repeat_with(|| core.received()).find(|(_, kind, _)| *kind == hc::DATA);
    assert_eq!(typed.unwrap().2, b"pasted");
}

#[gpui_kit::test]
fn the_menu_closes_the_only_pane_of_a_helper(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let id = "ses_000000000002FixtureFixture";
    let snapshot = machines(|sessions| {
        for session in sessions.iter_mut().filter(|session| session["sessionId"] == id) {
            session["terminal"] = json!({ "runtime": "hc", "target": { "address": "t5" } });
        }
    });
    let group = groups_of(&snapshot).remove(0);
    let helper = group.sessions.iter().find(|session| session.id() == id).unwrap();
    let (calls, _core) = default_core("helper", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("helper")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    store.update(cx, |store, cx| store.open_session(helper.environment_id(), id, cx));
    until(cx, window, |window| live(window) && channel_of(&calls, "t5").is_some());
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.right_click("live-terminal", cx))
        .unwrap();
    until(cx, window, |window| window.try_find("popup-menu").is_some());
    // The last line of the menu.
    press(cx, window, "up");
    press(cx, window, "enter");
    until(cx, window, |window| {
        window.try_find(tab(helper)).is_none() && window.try_find(tab(&group.tops[0])).is_some()
    });
    assert!(asked(&calls, "terminal.kill").is_empty());
}

#[gpui_kit::test]
fn a_program_gets_the_right_clicks_once_a_person_says_so(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (calls, core) = default_core("clicks", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("clicks")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let session = place(&group.tops[0]).address;
    until(cx, window, |window| {
        live(window) && channel_of(&calls, &session).is_some()
    });
    let core = core.recv().unwrap();
    // The program takes the mouse.
    core.send(
        channel_of(&calls, &session).unwrap(),
        hc::DATA,
        b"\x1b[?1000h\x1b[?1006h",
    );
    until(cx, window, |_| {
        core.arrived().iter().any(|(_, kind, _)| *kind == hc::CREDIT)
    });
    let right_click = |cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, cx| window.right_click("live-terminal", cx))
            .unwrap();
    };
    right_click(cx);
    until(cx, window, |window| window.try_find("popup-menu").is_some());
    // The last line of the menu.
    press(cx, window, "up");
    press(cx, window, "enter");
    let chosen = |store: &Store| store.kept::<Vec<String>>("rightClicksToProgram");
    until_store(cx, window, &store, |store| chosen(store) == Some(vec![session.clone()]));
    frame(cx, window);
    right_click(cx);
    let clicked = std::iter::repeat_with(|| core.received()).find(|(_, kind, _)| *kind == hc::DATA);
    assert!(clicked.unwrap().2.starts_with(b"\x1b[<2;"));
}

#[gpui_kit::test]
fn without_a_herdr_core_the_pane_gives_the_command_that_helps(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    until(cx, window, |window| window.try_find("copy-command").is_some());
    click(cx, window, "copy-command");
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(
        copied.as_deref(),
        Some("curl -fsSL https://releases.herdr.dev/core/install.sh | sh")
    );
}

//! The terminal of the tab on screen: live from a fake herdr-core, else the session's last screen.

#[allow(dead_code, reason = "the terminal's own tests use the rest")]
#[path = "../../../terminal/tests/fake_core/mod.rs"]
mod fake_core;

use std::os::unix::net::UnixListener;
use std::sync::{Arc, Mutex, mpsc};

use fake_core::FakeCore;
use gpui_kit::base::Root;
use gpui_kit::component::{Theme, ThemeMode};
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext, Window, WindowHandle, px, size};
use serde_json::{Value, json};
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::live::{RETRY, Snapshot};
use vibest_desktop::theme::DARK;
use vibest_desktop::ui::live_terminal::Cores;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;
use vibest_terminal::hc;
use vibest_terminal::place::Place;

use crate::{
    click, fixture, frame, groups_of, no_start, open_on, press, read_of, snapshot_from, snapshot_of, tab, until,
    with_screens,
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
    let mut groups = groups_of(snapshot).into_iter();
    groups.find(|g| g.tops.len() > 1).expect("a project with two tabs")
}

fn place(session: &Session) -> Place {
    Cores::new(|_| None).place(&session.session).unwrap().unwrap()
}

fn asked_for(attaches: &Attaches, session: &Session) -> bool {
    let address = place(session).address;
    attaches
        .lock()
        .unwrap()
        .iter()
        .any(|(terminal, ..)| *terminal == address)
}

/// Lets the window try its cores again, more than once.
fn retries(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    for _ in 0..3 {
        cx.executor().advance_clock(RETRY);
        frame(cx, window);
    }
}

fn live(window: &Window) -> bool {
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
    store.update(cx, |store, cx| store.set(Arc::new(gone), cx));
    frame(cx, window);
    until(cx, window, live);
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
    let (window, _) = open_on(cx, &with_screens(&snapshot), snapshot.clone(), no_start());
    let asked = || attaches.lock().unwrap().len();
    until(cx, window, |_| asked() == 1);

    click(cx, window, "panel-full");
    click(cx, window, format!("project-{}", other.key));
    for _ in 0..20 {
        frame(cx, window);
    }
    assert_eq!(asked(), 1, "nobody sees the second project's terminal");

    click(cx, window, "panel-restore");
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

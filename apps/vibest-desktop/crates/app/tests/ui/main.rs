//! The window in a headless GPUI test window, fed snapshots the connection loop makes from state fixtures played by a
//! fake vibestd: no vibestd, no ~/.vibest. A module for each area, and here what they share.

mod changes;
mod feedback;
mod files;
mod hidden;
mod hub;
mod keys;
mod library;
mod machines;
mod motion;
mod needs;
mod overlay;
mod palette;
mod panel;
mod peek;
mod pulls;
mod saved;
mod settings;
mod shell;
mod sidebar;
mod start;
mod tabs;
mod terminals;

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, ElementId, Entity, TestAppContext, Window, WindowHandle, px, size};
use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::keys::Keys;
use vibest_desktop::live::{Live, Snapshot};
use vibest_desktop::store::Store;
use vibest_desktop::terminal;
use vibest_desktop::ui::live_terminal::Cores;
use vibest_desktop::ui::shell::{Shell, Start};
use vibest_state::groups::{ProjectGroup, project_groups};
use vibest_state::model::Session;
use vibest_state::project_tabs::session_tab_key;

pub fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

pub fn snapshot_of(name: &str) -> Arc<Snapshot> {
    snapshot_from(&fixture(name))
}

/// What the connection loop shows once it has read every list of a fixture.
pub fn snapshot_from(fixture: &Value) -> Arc<Snapshot> {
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
                // The other lists come right after.
                let more = Duration::from_millis(20);
                while let Ok(Ok(())) = tokio::time::timeout(more, snapshots.changed()).await {}
                return snapshots.borrow().clone();
            }
        }
    })
}

pub fn groups_of(snapshot: &Snapshot) -> Vec<ProjectGroup> {
    project_groups(&snapshot.state)
}

/// The tab of a session.
pub fn tab(session: &Session) -> String {
    format!("tab-{}", session_tab_key(session.environment_id(), session.id()))
}

pub fn read_of(session: &Session) -> String {
    format!("GET /api/session/{}/read", session.id())
}

/// A vibestd that answers what the project page asks by itself: the screen of its selected session.
pub fn with_screens(snapshot: &Snapshot) -> FakeVibestd {
    let vibestd = FakeVibestd::default();
    let screens = snapshot.state.sessions.iter().map(|session| {
        let read = format!("{} {}", read_of(session), session.environment_id());
        (read, json!({ "text": "$ vibest ls" }))
    });
    vibestd.data().answers.extend(screens);
    vibestd
}

pub fn no_start() -> Start {
    Arc::new(|| {})
}

/// Opens the window, and gives the store it shows.
pub fn open_window(cx: &mut TestAppContext, snapshot: Arc<Snapshot>) -> (WindowHandle<Root>, Entity<Store>) {
    open_on(cx, &with_screens(&snapshot), snapshot, no_start())
}

/// Opens the window on a vibestd that keeps what it is asked.
pub fn open_on(
    cx: &mut TestAppContext,
    vibestd: &FakeVibestd,
    snapshot: Arc<Snapshot>,
    start: Start,
) -> (WindowHandle<Root>, Entity<Store>) {
    open_on_core(cx, vibestd, snapshot, start, Cores::new(|_| None))
}

/// Opens the window on the herdr-core that `cores` finds.
pub fn open_on_core(
    cx: &mut TestAppContext,
    vibestd: &FakeVibestd,
    snapshot: Arc<Snapshot>,
    start: Start,
    cores: Cores,
) -> (WindowHandle<Root>, Entity<Store>) {
    open(cx, vibestd, snapshot, start, cores, Exec::fake(|_| Output::default()))
}

/// Opens the window on machines whose programs answer with `exec`. Nothing in it moves; tests/ui/motion.rs turns that on.
pub fn open_with(
    cx: &mut TestAppContext,
    vibestd: &FakeVibestd,
    snapshot: Arc<Snapshot>,
    start: Start,
    exec: Exec,
) -> (WindowHandle<Root>, Entity<Store>) {
    open(cx, vibestd, snapshot, start, Cores::new(|_| None), exec)
}

fn open(
    cx: &mut TestAppContext,
    vibestd: &FakeVibestd,
    snapshot: Arc<Snapshot>,
    start: Start,
    cores: Cores,
    exec: Exec,
) -> (WindowHandle<Root>, Entity<Store>) {
    cx.update(|cx| {
        gpui_kit::init(cx);
        terminal::init(cx);
        vibest_desktop::keys::install(&Keys::new(), cx);
        cx.set_reduce_motion(true);
    });
    let mut shown = None;
    let window = cx.open_window(size(px(1200.), px(760.)), |window, cx| {
        let store = cx.new(|_| Store::new(snapshot, vibestd.client(), cores, exec));
        shown = Some(store.clone());
        let shell = cx.new(|cx| Shell::new(store, start, window, cx));
        Root::new(shell, window, cx)
    });
    (window, shown.unwrap())
}

/// Machines whose programs answer with `answer`, and how many of the commands that ran were `such` ones.
pub fn counted(
    answer: impl Fn(&Command) -> Output + Send + Sync + 'static,
    such: impl Fn(&Command) -> bool + Send + Sync + 'static,
) -> (Exec, Arc<AtomicUsize>) {
    let count = Arc::new(AtomicUsize::new(0));
    let counted = count.clone();
    let exec = Exec::fake(move |command| {
        if such(command) {
            count.fetch_add(1, Ordering::Relaxed);
        }
        answer(command)
    });
    (exec, counted)
}

#[track_caller]
pub fn click(cx: &mut TestAppContext, window: WindowHandle<Root>, id: impl Into<ElementId>) {
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(id, cx);
    })
    .unwrap();
}

#[track_caller]
pub fn press(cx: &mut TestAppContext, window: WindowHandle<Root>, key: &str) {
    cx.update_window(window.into(), |_, window, cx| window.press(key, cx))
        .unwrap();
}

/// Draws a frame, and lets what waits for it run on.
pub fn frame(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    cx.executor().advance_clock(Duration::from_millis(50));
    cx.run_until_parked();
    cx.update_window(window.into(), |_, window, cx| window.render_frame(cx))
        .unwrap();
}

#[track_caller]
pub fn until(cx: &mut TestAppContext, window: WindowHandle<Root>, done: impl Fn(&Window) -> bool) {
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

//! `vibest-desktop` watches the local vibestd; `vibest-desktop --fixture <file>` plays a state fixture
//! (packages/state/fixtures/*.json) instead, with no vibestd.

use std::sync::Arc;

use gpui_kit::{AppContext, Bounds, TitlebarOptions, WindowBounds, WindowOptions, point, px, size};
use tokio::sync::{Notify, mpsc, watch};
use vibest_desktop::api::{Api, Call, Calls, Client, serve};
use vibest_desktop::assets::AppAssets;
use vibest_desktop::fake::FakeApi;
use vibest_desktop::live::{Live, RETRY, Snapshot};
use vibest_desktop::style;
use vibest_desktop::ui::{Desktop, Start, TITLE_BAR};

fn fixture() -> Option<serde_json::Value> {
    let args: Vec<String> = std::env::args().collect();
    let at = args.iter().position(|a| a == "--fixture")?;
    let path = args.get(at + 1).expect("--fixture <file>");
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut fixture = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"));
    vibest_desktop::fake::as_of(&mut fixture, vibest_desktop::live::now());
    Some(fixture)
}

type Snapshots = watch::Receiver<Arc<Snapshot>>;

fn follow<A: Api + Clone + 'static>(
    api: A,
    wake: Arc<Notify>,
    calls: mpsc::UnboundedReceiver<Call>,
    publish: std::sync::mpsc::Sender<Snapshots>,
) {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");
    let (live, snapshots) = Live::new(api.clone(), RETRY, wake);
    let automations = live.reread_automations();
    publish.send(snapshots).expect("the window waits for the snapshots");
    let local = tokio::task::LocalSet::new();
    local.spawn_local(serve(api, calls, automations));
    runtime.block_on(local.run_until(live.run()));
}

/// Runs the connection loop and the window's calls on their own thread: its snapshots, and where to send calls.
fn connect(fixture: Option<serde_json::Value>, wake: Arc<Notify>) -> (Snapshots, Calls) {
    let (publish, snapshots) = std::sync::mpsc::channel();
    let (calls, receive) = mpsc::unbounded_channel();
    std::thread::spawn(move || match fixture {
        Some(fixture) => follow(
            FakeApi::from_state_fixture(&fixture).expect("a state fixture"),
            wake,
            receive,
            publish,
        ),
        None => follow(
            Client::new(Client::default_socket().expect("HOME or VIBEST_HOME is set")),
            wake,
            receive,
            publish,
        ),
    });
    (snapshots.recv().expect("the connection loop starts"), calls)
}

fn starter(fixture: bool, wake: Arc<Notify>) -> Start {
    Arc::new(move || {
        if fixture {
            return;
        }
        let wake = wake.clone();
        std::thread::spawn(move || {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
            let _ = std::process::Command::new(shell)
                .args(["-lc", "vibest server start"])
                .status();
            wake.notify_one();
        });
    })
}

fn main() {
    let fixture = fixture();
    let wake = Arc::new(Notify::new());
    let start = starter(fixture.is_some(), wake.clone());
    let (snapshots, calls) = connect(fixture, wake);
    gpui_kit::application().with_assets(AppAssets).run(move |cx| {
        gpui_kit::init(cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds::centered(
                None,
                size(px(1200.), px(760.)),
                cx,
            ))),
            // The content runs under a transparent title bar; the traffic lights sit in the sidebar's top row
            // (ui::TITLE_BAR high), level with the panes' header rows.
            titlebar: Some(TitlebarOptions {
                title: Some("vibest".into()),
                appears_transparent: true,
                traffic_light_position: Some(point(px(15.), px(TITLE_BAR - 34. / 2. - 7.))),
            }),
            // ui::drag_area moves and zooms the window itself; AppKit must not do it a second time.
            app_owns_titlebar_drag: true,
            ..Default::default()
        };
        gpui_kit::open_window(options, cx, move |window, cx| {
            style::apply(window, cx);
            cx.new(|cx| {
                let desktop = Desktop::watch(snapshots, start, calls, cx);
                cx.observe_window_activation(window, |desktop: &mut Desktop, window, _| {
                    if window.is_window_active() {
                        desktop.activated();
                    }
                })
                .detach();
                desktop
            })
        })
        .detach();
        cx.on_window_closed(|cx, _| cx.quit()).detach();
    });
}

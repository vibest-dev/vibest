//! `vibest-desktop` watches the local vibestd; `vibest-desktop --fixture <file>` plays a state fixture
//! (packages/state/fixtures/*.json) instead, with no vibestd.

use std::sync::Arc;

use gpui_kit::{AppContext, Bounds, TitlebarOptions, WindowBounds, WindowOptions, point, px, size};
use tokio::sync::{Notify, watch};
use vibest_api::{Client, Socket};
use vibest_desktop::assets::{self, AppAssets};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::live::{Live, RETRY, Snapshot};
use vibest_desktop::style;
use vibest_desktop::terminal;
use vibest_desktop::ui::{Cores, Desktop, Start, TITLE_BAR};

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

/// Runs the connection loop on its own thread: its snapshots, and the client the window calls vibestd with.
fn connect(fixture: Option<serde_json::Value>, wake: Arc<Notify>) -> (Snapshots, Client) {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");
    let client = match fixture {
        Some(fixture) => {
            let vibestd = FakeVibestd::from_state_fixture(&fixture);
            vibestd.data().otherwise = Some(serde_json::json!({
                "_tag": "NoAnswer",
                "message": "The fixture has no answer to this.",
            }));
            vibestd.client()
        }
        None => {
            let path = Socket::default_path().expect("HOME or VIBEST_HOME is set");
            Client::new(Socket::new(path, runtime.handle().clone()))
        }
    };
    let (live, snapshots) = Live::new(client.clone(), RETRY, wake);
    std::thread::spawn(move || runtime.block_on(live.run()));
    (snapshots, client)
}

fn starter(fixture: bool, wake: Arc<Notify>) -> Start {
    Arc::new(move || {
        if fixture {
            return;
        }
        let wake = wake.clone();
        std::thread::spawn(move || {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
            // Interactive too: zsh reads ~/.zshrc only then, and started from the Finder the app has no other PATH.
            let _ = std::process::Command::new(shell)
                .args(["-lic", "vibest server start"])
                .stdin(std::process::Stdio::null())
                .status();
            wake.notify_one();
        });
    })
}

fn main() {
    let fixture = fixture();
    let wake = Arc::new(Notify::new());
    let start = starter(fixture.is_some(), wake.clone());
    // A fixture names terminals that are not on this machine's core.
    let cores = Cores::new(match fixture {
        Some(_) => |_| None,
        None => |name| std::env::var(name).ok(),
    });
    let (snapshots, client) = connect(fixture, wake);
    gpui_kit::application().with_assets(AppAssets).run(move |cx| {
        gpui_kit::init(cx);
        cx.text_system()
            .add_fonts(assets::fonts())
            .expect("the bundled fonts load");
        terminal::init(cx);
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
            cx.new(|cx| Desktop::watch(snapshots, start, client, cores, cx))
        })
        .detach();
        cx.on_window_closed(|cx, _| cx.quit()).detach();
    });
}

//! `vibest-desktop` watches the local vibestd; `vibest-desktop --fixture <file>` plays a state fixture
//! (packages/state/fixtures/*.json) instead, with no vibestd.

use std::fs::File;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use gpui_kit::{AppContext, TitlebarOptions, WindowOptions};
use tokio::sync::{Notify, watch};
use vibest_api::{Client, Socket};
use vibest_desktop::assets::{self, AppAssets};
use vibest_desktop::exec::{Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::keys;
use vibest_desktop::live::{Live, RETRY, Snapshot};
use vibest_desktop::saved::{self, Saved};
use vibest_desktop::settings;
use vibest_desktop::store::Store;
use vibest_desktop::style;
use vibest_desktop::terminal;
use vibest_desktop::ui::live_terminal::Cores;
use vibest_desktop::ui::shell::{Shell, Start, TRAFFIC_LIGHTS};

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

/// Runs a line in the person's shell and answers what it wrote as errors; when it fails, the end of that.
fn shell(line: &str) -> Result<String, String> {
    let var = |name| std::env::var(name).unwrap_or_default();
    let shell = Some(var("SHELL")).filter(|shell| !shell.is_empty());
    // A file, for a pipe would stay open as long as a server that the line starts.
    // One for each line: starting vibest and looking for herdr-core can run at the same time.
    static LINES: AtomicU32 = AtomicU32::new(0);
    let line_number = LINES.fetch_add(1, Ordering::Relaxed);
    let said = std::env::temp_dir().join(format!("vibest-desktop-{}-{line_number}.log", std::process::id()));
    let log = File::create(&said).map_err(|error| error.to_string())?;
    // Interactive too: zsh reads ~/.zshrc only then, and started from the Finder the app has no other PATH.
    let status = Command::new(shell.as_deref().unwrap_or("/bin/sh"))
        .args(["-lic", line])
        // Where herdr-core installs itself, which a shell need not know.
        .env("PATH", format!("{}:{}/.local/bin", var("PATH"), var("HOME")))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(log)
        .status();
    let wrote = std::fs::read_to_string(&said).unwrap_or_default();
    let _ = std::fs::remove_file(said);
    if status.map_err(|error| error.to_string())?.success() {
        return Ok(wrote);
    }
    let wrote: Vec<&str> = wrote.lines().filter(|line| !line.trim().is_empty()).collect();
    Err(wrote[wrote.len().saturating_sub(3)..].join("\n"))
}

fn starter(fixture: bool, wake: Arc<Notify>) -> Start {
    Arc::new(move || {
        if fixture {
            return;
        }
        let wake = wake.clone();
        std::thread::spawn(move || {
            let _ = shell("vibest server start");
            wake.notify_one();
        });
    })
}

fn main() {
    let fixture = fixture();
    let wake = Arc::new(Notify::new());
    let start = starter(fixture.is_some(), wake.clone());
    // A fixture names terminals and folders that are not on this machine.
    let played = fixture.is_some();
    let cores = match played {
        true => Cores::new(|_| None),
        false => Cores::new(|name| std::env::var(name).ok()).with_shell(shell),
    };
    let exec = match played {
        true => Exec::fake(|_| Output::default()),
        false => Exec::core(cores.clone()),
    };
    let (snapshots, client) = connect(fixture, wake);
    gpui_kit::application().with_assets(AppAssets).run(move |cx| {
        gpui_kit::init(cx);
        cx.text_system()
            .add_fonts(assets::fonts())
            .expect("the bundled fonts load");
        terminal::init(cx);
        // A fixture leaves the person's own files alone.
        let folder = saved::folder().filter(|_| !played);
        settings::files::start(folder.clone(), cx);
        cx.on_action(|_: &keys::Hide, cx| cx.hide());
        cx.on_action(|_: &keys::HideOthers, cx| cx.hide_other_apps());
        cx.on_action(|_: &keys::ShowAll, cx| cx.unhide_other_apps());
        cx.on_action(|_: &keys::CloseWindow, cx| cx.hide());
        cx.on_action(|_: &keys::Restart, cx| cx.restart());
        cx.on_action(|_: &keys::Quit, cx| cx.quit());
        let file = folder.map(|folder| folder.join("state.json"));
        let mut state = file.as_deref().map_or_else(Saved::new, saved::read);
        let (bounds, display_id) = saved::window_bounds(&mut state, cx);
        let options = WindowOptions {
            window_bounds: Some(bounds),
            display_id,
            // The content runs under a transparent title bar, the traffic lights level with the panes' header rows.
            titlebar: Some(TitlebarOptions {
                title: Some("vibest".into()),
                appears_transparent: true,
                traffic_light_position: Some(TRAFFIC_LIGHTS),
            }),
            // ui::parts::drag_area moves and zooms the window itself; AppKit must not do it a second time.
            app_owns_titlebar_drag: true,
            ..Default::default()
        };
        gpui_kit::open_window(options, cx, move |window, cx| {
            style::apply(window, cx);
            let store = cx.new(|cx| {
                let mut store = Store::watch(snapshots, client, cores, exec, cx);
                store.restore(state);
                store
            });
            if let Some(file) = file {
                saved::keep(&store, file, window, cx);
            }
            // Closing the window hides the app; what runs in it goes on. Cmd-Q quits.
            window.on_window_should_close(cx, |_, cx| {
                cx.hide();
                false
            });
            cx.new(|cx| Shell::new(store, start, window, cx))
        })
        .detach();
    });
}

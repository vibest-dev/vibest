//! From apps/vibest-desktop/crates/app/src/main.rs; changed: without the window, and what cannot start says why.
//!
//! Starts the client: the thread that watches vibestd, or plays a state fixture (packages/state/fixtures/*.json) with no
//! vibestd, and the store that the window shows. The `programs` of a fixture answer in place of git and the others, its
//! `core` are the terminals that herdr-core lists, its `terminals` are what the programs in them wrote, by address, its
//! `settings` stand for settings.json, and its `state` for the state.json that an earlier window left. Its `kept` names the
//! file that is read and kept in place of state.json.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_api::{Client, Socket};
use vibest_terminal::place::run_user;

use crate::bundled::{BundledVibest, SystemHost, VibestHost, short_reason};
use crate::cores::Cores;
use crate::exec::{self, Exec};
use crate::fake::{self, FakeVibestd};
use crate::live::{Live, RETRY, now};
use crate::saved;
use crate::settings::Settings;
use crate::settings::files::Files;
use crate::store::Store;
use crate::work::{Wake, Work, blocking};

/// What the window is made of. A fixture leaves the person's own files alone.
pub struct Started {
    /// The window as it was when the app was closed.
    pub store: Store,
    /// Where the window was; None at the first start.
    pub place: Option<saved::Place>,
    /// Keeps state.json from now on.
    pub keeper: Option<saved::Keeper>,
    /// Client data folder (`$VIBEST_HOME/desktop`) in live mode; None in fixtures/plays.
    pub cache_dir: Option<PathBuf>,
    /// The settings, the keys and the themes.
    pub files: Files,
    /// Starts vibest on this computer; the store hears whether it is installed, and says why when it does not start.
    pub start_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
    /// Updates Vibest on this computer the way it was installed and restarts vibestd without interrupting agents; the
    /// store hears how it went.
    pub update_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
    /// Triggers an immediate check for newly installed coding agents (e.g. when the window regains focus).
    pub check_harnesses: Arc<dyn Fn() + Send + Sync>,
}

/// `wake` is called from other threads when `Store::poll` or a job has something new. The text of an error is for the
/// person who started the app.
pub fn start(fixture: Option<&Path>, wake: Wake) -> Result<Started, String> {
    match fixture {
        Some(fixture) => played(fixture, wake),
        None => live(wake),
    }
}

/// Starts the client against vibestd on this computer, without referencing fixture playback.
pub fn live(wake: Wake) -> Result<Started, String> {
    let cores = Cores::with_run_user(|name| std::env::var(name).ok(), run_user()).with_shell(shell);
    let exec = Exec::core(cores.clone());
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    let path = Socket::default_path().ok_or("Neither HOME nor VIBEST_HOME is set.")?;
    let client = Client::new(Socket::new(path, runtime.handle().clone()));
    let folder = saved::folder();
    let state = folder.as_ref().map(|folder| folder.join("state.json"));
    let saved = state
        .as_deref()
        .map(saved::read)
        .filter(|saved| !saved.is_empty())
        .unwrap_or_default();
    let again = Arc::new(Notify::new());
    let host: Arc<dyn VibestHost> = Arc::new(SystemHost::new(BundledVibest::discover(), all_of_shell));
    let start_vibest: Arc<dyn Fn(&Store) + Send + Sync> = {
        let again = again.clone();
        Arc::new(move |store: &Store| {
            let again = again.clone();
            let start = blocking(move || {
                let is_installed = shell("command -v vibest").is_ok();
                let started = is_installed.then(|| shell("vibest server start"));
                again.notify_one();
                started
            });
            let said = store.after(start, |store, started| {
                store.is_installed = started.is_some();
                if let Some(Err(why)) = started {
                    store.fail("Couldn't start vibest", why);
                }
            });
            said.detach();
        })
    };
    let update_vibest: Arc<dyn Fn(&Store) + Send + Sync> = {
        let host = host.clone();
        let again = again.clone();
        Arc::new(move |store: &Store| {
            let host = host.clone();
            store.follow_update(again.clone(), blocking(move || host.update_and_restart()));
        })
    };
    Ok(open(
        Parts {
            client,
            cores,
            exec,
            runtime,
            again,
            host: Some(host),
            folder,
            state,
            saved,
            wake,
            start_vibest,
            update_vibest,
        },
        |_, _| {},
    ))
}

/// Starts the client against a parsed state fixture JSON value (from `packages/state/fixtures/` or
/// `crates/state/fixtures/`), returning both [`Started`] and the played [`FakeVibestd`].
pub fn played_value(mut fixture: Value, wake: Wake) -> Result<(Started, FakeVibestd), String> {
    fake::as_of(&mut fixture, now());
    let cores = Cores::new(|_| None).played(fixture["answers"].clone());
    let exec = Exec::played(&fixture["programs"]);
    let recorded = Some(serde_json::from_value(fixture["terminals"].clone()).unwrap_or_default());
    let listed = fixture.get("core").filter(|listed| listed.is_array()).cloned();
    let settings = fixture
        .get("settings")
        .map(|settings| Settings::parse(&settings.to_string()))
        .transpose()?;
    let state = fixture["kept"].as_str().map(PathBuf::from);
    let left = fixture["state"].as_object().cloned();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    vibestd.data().otherwise = Some(json!({
        "_tag": "NoAnswer",
        "message": "The fixture has no answer to this.",
    }));
    let client = vibestd.client();
    let saved = state
        .as_deref()
        .map(saved::read)
        .filter(|saved| !saved.is_empty())
        .or(left)
        .unwrap_or_default();
    let again = Arc::new(Notify::new());
    let start_vibest: Arc<dyn Fn(&Store) + Send + Sync> = Arc::new(|_| {});
    let update_vibest = play_update(vibestd.clone(), exec.clone(), again.clone());
    let started = open(
        Parts {
            client,
            cores,
            exec,
            runtime,
            again,
            host: None,
            folder: None,
            state,
            saved,
            wake,
            start_vibest,
            update_vibest,
        },
        |store, files| {
            if let Some(settings) = settings {
                files.change(|usual| *usual = settings);
            }
            store.recorded = recorded;
            if let Some(listed) = listed {
                store.play_terminals(&listed);
            }
        },
    );
    Ok((started, vibestd))
}

fn played(fixture: &Path, wake: Wake) -> Result<Started, String> {
    played_value(read_fixture(fixture)?, wake).map(|(started, _)| started)
}

/// An update in a fixture: what its program `vibest upgrade` answers. When that worked, vibestd goes, and comes back with
/// the answers that the fixture has `after` it, and the events it began with.
fn play_update(vibestd: FakeVibestd, exec: Exec, again: Arc<Notify>) -> Arc<dyn Fn(&Store) + Send + Sync> {
    let began = vibestd.data().streams.front().cloned();
    Arc::new(move |store: &Store| {
        let upgrade = exec.run(exec::Command::new(None, None, &["vibest", "upgrade"]));
        let (vibestd, began) = (vibestd.clone(), began.clone());
        store.follow_update(again.clone(), async move {
            let upgrade = upgrade.await?;
            if !upgrade.ok() {
                return Err(short_reason(&upgrade.stderr));
            }
            {
                let mut data = vibestd.data();
                data.comes_after(&["vibest upgrade"]);
                data.streams.extend(began);
            }
            vibestd.hang_up();
            // The window hears that it went before it looks for the new one.
            tokio::time::sleep(Duration::from_millis(100)).await;
            Ok(())
        });
    })
}

struct Parts {
    client: Client,
    cores: Cores,
    exec: Exec,
    runtime: tokio::runtime::Runtime,
    again: Arc<Notify>,
    host: Option<Arc<dyn VibestHost>>,
    folder: Option<PathBuf>,
    state: Option<PathBuf>,
    saved: saved::Saved,
    wake: Wake,
    start_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
    update_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
}

fn open(parts: Parts, configure: impl FnOnce(&mut Store, &mut Files)) -> Started {
    let Parts {
        client,
        cores,
        exec,
        runtime,
        again,
        host,
        folder,
        state,
        mut saved,
        wake,
        start_vibest,
        update_vibest,
    } = parts;
    let (mut live, snapshots) = Live::new(client.clone(), RETRY, again);
    if let Some(host) = host {
        live = live.with_host(host);
    }
    let check_harnesses = live.check_harnesses();
    let check_harnesses: Arc<dyn Fn() + Send + Sync> = Arc::new(move || check_harnesses.notify_one());
    let (news, asks) = (live.news(), live.asks());
    let work = Work::new(runtime.handle().clone(), wake);
    std::thread::spawn(move || runtime.block_on(live.run()));
    let back_up = !saved.is_empty() && !saved.contains_key("sidebar");
    let place = saved::take_place(&mut saved);
    let cache_dir = folder.clone();
    let mut files = Files::new(folder, &work);
    let mut store = Store::new(snapshots, client, cores, exec, work);
    store.follow_news(news);
    store.follow_asks(asks);
    configure(&mut store, &mut files);
    store.set_pictures_dir(state.as_deref().map(saved::pictures_dir));
    let keeper = state.map(|file| saved::Keeper::new(file, back_up, &saved));
    store.restore(saved);
    Started {
        store,
        place,
        keeper,
        cache_dir,
        files,
        start_vibest,
        update_vibest,
        check_harnesses,
    }
}

pub fn read_fixture(fixture: &Path) -> Result<Value, String> {
    let wrong = |error: &dyn std::fmt::Display| format!("{}: {error}", fixture.display());
    let text = std::fs::read_to_string(fixture).map_err(|error| wrong(&error))?;
    serde_json::from_str(&text).map_err(|error| wrong(&error))
}

/// Runs a line in the person's shell and answers what it wrote as errors; when it fails, the end of that.
fn shell(line: &str) -> Result<String, String> {
    all_of_shell(line).map_err(|wrote| {
        let wrote: Vec<&str> = wrote.lines().filter(|line| !line.trim().is_empty()).collect();
        wrote[wrote.len().saturating_sub(3)..].join("\n")
    })
}

/// Runs a line in the person's shell and answers all that it wrote as errors, also when it fails.
fn all_of_shell(line: &str) -> Result<String, String> {
    let var = |name| std::env::var(name).unwrap_or_default();
    let shell = Some(var("SHELL")).filter(|shell| !shell.is_empty());
    // A file, for a pipe would stay open as long as a server that the line starts.
    // One for each line: starting vibest and looking for herdr-core can run at the same time.
    static LINES: AtomicU32 = AtomicU32::new(0);
    let line_number = LINES.fetch_add(1, Ordering::Relaxed);
    let said = std::env::temp_dir().join(format!("vibest-desktop-{}-{line_number}.log", std::process::id()));
    let log = File::create(&said).map_err(|error| error.to_string())?;
    // Interactive too: zsh reads ~/.zshrc only then, and started from the Finder the app has no other PATH.
    // Separate flags so fish (which rejects `-c` bundled after `-li`) accepts them along with zsh, bash and sh.
    let status = Command::new(shell.as_deref().unwrap_or("/bin/sh"))
        .args(["-l", "-i", "-c", line])
        // Where herdr-core installs itself, which a shell need not know.
        .env("PATH", format!("{}:{}/.local/bin", var("PATH"), var("HOME")))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(log)
        .status();
    let wrote = std::fs::read_to_string(&said).unwrap_or_default();
    std::fs::remove_file(said).ok();
    match status.map_err(|error| error.to_string())?.success() {
        true => Ok(wrote),
        false => Err(wrote),
    }
}

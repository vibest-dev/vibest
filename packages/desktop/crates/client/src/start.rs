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

use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_api::{Client, Socket};

use crate::bundled::{BundledVibest, SystemHost, VibestHost};
use crate::cores::Cores;
use crate::exec::Exec;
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
    /// The settings, the keys and the themes.
    pub files: Files,
    /// Starts vibest on this computer; the store hears whether it is installed, and says why when it does not start.
    pub start_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
    /// Updates an `install.sh` Vibest installation from the app bundle and restarts vibestd without interrupting agents.
    pub update_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
    /// Triggers an immediate check for newly installed coding agents (e.g. when the window regains focus).
    pub check_harnesses: Arc<dyn Fn() + Send + Sync>,
}

/// `wake` is called from other threads when `Store::poll` or a job has something new. The text of an error is for the
/// person who started the app.
pub fn start(fixture: Option<&Path>, wake: Wake) -> Result<Started, String> {
    let fixture = fixture.map(read).transpose()?;
    // A fixture names terminals and folders that are not on this machine.
    let played = fixture.is_some();
    let cores = match &fixture {
        Some(fixture) => Cores::new(|_| None).played(fixture["answers"].clone()),
        None => Cores::new(|name| std::env::var(name).ok()).with_shell(shell),
    };
    let exec = match &fixture {
        Some(fixture) => Exec::played(&fixture["programs"]),
        None => Exec::core(cores.clone()),
    };
    let recorded = fixture
        .as_ref()
        .map(|fixture| serde_json::from_value(fixture["terminals"].clone()).unwrap_or_default());
    let listed = fixture.as_ref().and_then(|fixture| fixture.get("core"));
    let listed = listed.filter(|listed| listed.is_array()).cloned();
    let settings = fixture.as_ref().and_then(|fixture| fixture.get("settings"));
    let settings = settings.map(|settings| Settings::parse(&settings.to_string()));
    let settings = settings.transpose()?;
    let kept = fixture.as_ref().and_then(|fixture| fixture["kept"].as_str());
    let kept = kept.map(PathBuf::from);
    let left = fixture
        .as_ref()
        .and_then(|fixture| fixture["state"].as_object().cloned());
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build();
    let runtime = runtime.map_err(|error| error.to_string())?;
    let client = match fixture {
        Some(fixture) => {
            let vibestd = FakeVibestd::from_state_fixture(&fixture);
            vibestd.data().otherwise = Some(json!({
                "_tag": "NoAnswer",
                "message": "The fixture has no answer to this.",
            }));
            vibestd.client()
        }
        None => {
            let path = Socket::default_path().ok_or("Neither HOME nor VIBEST_HOME is set.")?;
            Client::new(Socket::new(path, runtime.handle().clone()))
        }
    };
    let again = Arc::new(Notify::new());
    let host: Option<Arc<dyn VibestHost>> =
        (!played).then(|| Arc::new(SystemHost::new(BundledVibest::discover(), shell)) as Arc<dyn VibestHost>);
    let (mut live, snapshots) = Live::new(client.clone(), RETRY, again.clone());
    if let Some(host) = host.clone() {
        live = live.with_host(host);
    }
    let check_harnesses = live.check_harnesses();
    let check_harnesses: Arc<dyn Fn() + Send + Sync> = Arc::new(move || check_harnesses.notify_one());
    let (news, asks) = (live.news(), live.asks());
    let work = Work::new(runtime.handle().clone(), wake);
    std::thread::spawn(move || runtime.block_on(live.run()));
    let folder = saved::folder().filter(|_| !played);
    let state = kept.or_else(|| folder.as_ref().map(|folder| folder.join("state.json")));
    let saved = state.as_deref().map(saved::read).filter(|saved| !saved.is_empty());
    let mut saved = saved.or(left).unwrap_or_default();
    let back_up = !saved.is_empty() && !saved.contains_key("sidebar");
    let place = saved::take_place(&mut saved);
    let mut files = Files::new(folder, &work);
    if let Some(settings) = settings {
        files.change(|usual| *usual = settings);
    }
    let mut store = Store::new(snapshots, client, cores, exec, work);
    store.follow_news(news);
    store.asks = asks;
    store.recorded = recorded;
    if let Some(listed) = listed {
        store.play_terminals(&listed);
    }
    store.restore(saved);
    Ok(Started {
        store,
        place,
        keeper: state.map(|file| saved::Keeper::new(file, back_up)),
        files,
        start_vibest: Arc::new({
            let again = again.clone();
            move |store: &Store| {
                if played {
                    return;
                }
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
            }
        }),
        update_vibest: Arc::new(move |store: &Store| {
            let Some(host) = host.clone() else {
                return;
            };
            let again = again.clone();
            let update = blocking(move || {
                let result = host.update_and_restart();
                again.notify_one();
                result
            });
            let said = store.after(update, |store, result| {
                store.updating_vibest = false;
                if let Err(why) = result {
                    store.fail("Couldn't update vibest", why);
                }
            });
            said.detach();
        }),
        check_harnesses,
    })
}

fn read(fixture: &Path) -> Result<Value, String> {
    let wrong = |error: &dyn std::fmt::Display| format!("{}: {error}", fixture.display());
    let text = std::fs::read_to_string(fixture).map_err(|error| wrong(&error))?;
    let mut fixture = serde_json::from_str(&text).map_err(|error| wrong(&error))?;
    fake::as_of(&mut fixture, now());
    Ok(fixture)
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
    std::fs::remove_file(said).ok();
    if status.map_err(|error| error.to_string())?.success() {
        return Ok(wrote);
    }
    let wrote: Vec<&str> = wrote.lines().filter(|line| !line.trim().is_empty()).collect();
    Err(wrote[wrote.len().saturating_sub(3)..].join("\n"))
}

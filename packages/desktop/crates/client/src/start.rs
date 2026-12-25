//! From apps/vibest-desktop/crates/app/src/main.rs; changed: without the window, and what cannot start says why.
//!
//! Starts the client: the thread that watches vibestd, or plays a state fixture (packages/state/fixtures/*.json) with no
//! vibestd, and the store that the window shows. The `programs` of a fixture answer in place of git and the others, its
//! `core` are the terminals that herdr-core lists, its `terminals` are what the programs in them wrote, by address, and
//! its `settings` stand for settings.json.

use std::fs::File;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_api::{Client, Socket};

use crate::cores::Cores;
use crate::exec::Exec;
use crate::fake::{self, FakeVibestd};
use crate::live::{Live, RETRY, now};
use crate::saved::{self, Saved};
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
    let walk = fixture.as_ref().is_some_and(|fixture| fixture["walk"] == true);
    let exec = match &fixture {
        Some(_) if walk => walk_files(),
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
    let (live, snapshots) = Live::new(client.clone(), RETRY, again.clone());
    let news = live.news();
    let work = Work::new(runtime.handle().clone(), wake);
    std::thread::spawn(move || runtime.block_on(live.run()));
    let folder = saved::folder().filter(|_| !played);
    let state = folder.as_ref().map(|folder| folder.join("state.json"));
    let mut saved = state.as_deref().map_or_else(Saved::new, saved::read);
    let place = saved::take_place(&mut saved);
    let mut files = Files::new(folder, &work);
    if let Some(settings) = settings {
        files.change(|usual| *usual = settings);
    }
    let mut store = Store::new(snapshots, client, cores, exec, work);
    store.follow_news(news);
    store.recorded = recorded;
    if let Some(listed) = listed {
        store.play_terminals(&listed);
    }
    store.restore(saved);
    Ok(Started {
        store,
        place,
        keeper: state.map(saved::Keeper::new),
        files,
        start_vibest: Arc::new(move |store: &Store| {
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
        }),
    })
}

// Walk branch only: an isolated fixture with real file reads, the local search and a recording editor.
fn walk_files() -> Exec {
    use crate::exec::Output;
    let dir = std::path::PathBuf::from(std::env::var_os("D").unwrap());
    let out = std::path::PathBuf::from(std::env::var_os("OUT").unwrap());
    Exec::fake(move |command| {
        let ok = |stdout: Vec<u8>| Output {
            code: Some(0),
            stdout,
            ..Output::default()
        };
        let argv = &command.argv;
        match argv[0].as_str() {
            "/usr/bin/osascript" => {
                let mut apps = json!({});
                if cfg!(target_os = "macos") {
                    let found = Command::new(&argv[0]).args(&argv[1..]).output().unwrap();
                    std::fs::write(out.join("installed.json"), &found.stdout).unwrap();
                    std::fs::write(out.join("discovery.log"), &found.stderr).unwrap();
                    apps = serde_json::from_slice(&found.stdout).unwrap_or(json!({}));
                }
                apps["dev.zed.Zed"] = json!("/Fixture/Zed.app");
                apps["com.microsoft.VSCode"] = json!("/Fixture/VS Code.app");
                ok(apps.to_string().into_bytes())
            }
            "/Fixture/Zed.app/Contents/MacOS/cli" | "open" => {
                std::fs::write(out.join("launch.json"), json!(argv).to_string()).unwrap();
                ok(vec![])
            }
            "sh" if argv.get(3).is_some_and(|arg| arg == "files") && Path::new(&argv[4]).starts_with(&dir) => {
                let read = Command::new("sh").args(&argv[1..]).output().unwrap();
                Output {
                    code: read.status.code(),
                    stdout: read.stdout,
                    ..Output::default()
                }
            }
            "git" if command.cwd.as_ref().is_some_and(|cwd| Path::new(cwd).starts_with(&dir)) => {
                let read = Command::new("git")
                    .current_dir(command.cwd.as_ref().unwrap())
                    .args(&argv[1..])
                    .output()
                    .unwrap();
                Output {
                    code: read.status.code(),
                    stdout: read.stdout,
                    ..Output::default()
                }
            }
            _ => Output {
                code: Some(1),
                ..Output::default()
            },
        }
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

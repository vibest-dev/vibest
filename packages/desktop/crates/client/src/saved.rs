//! From apps/vibest-desktop/crates/app/src/saved.rs; changed: the window gives its place as numbers, and a tick stands for the timer.
//!
//! state.json: the window as it was when the app was closed. It holds one value for each name, so that a value nobody can
//! read any more takes nothing else with it.

use std::collections::{BTreeMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use vibest_state::composer::Letter;
use vibest_state::groups::ProjectGroup;
use vibest_state::identity::{Field, ProjectKey, by_project};
use vibest_state::panel_state::{PanelState, Panels};

use crate::store::Store;
use crate::work::Job;

/// The values of state.json by name.
pub type Saved = Map<String, Value>;

const WINDOW: &str = "window";
/// The window of the first start.
pub const FIRST: (f32, f32) = (1200., 760.);
/// How long a normal change waits for more of them.
const SETTLE: Duration = Duration::from_millis(400);
/// How long comment typing waits before writing `state.json`.
const TYPING_DELAY: Duration = Duration::from_millis(600);
/// Minimum interval between consecutive `state.json` writes while typing comments.
const TYPING_INTERVAL: Duration = Duration::from_secs(1);

/// The client's own files: `desktop` in the vibest home.
pub(crate) fn folder() -> Option<PathBuf> {
    Some(vibest_api::home()?.join("desktop"))
}

/// Folder beside `state.json` holding saved bare mark screenshots (unique per state file so parallel plays stay isolated).
pub fn pictures_dir(state_file: &Path) -> PathBuf {
    if state_file.file_name().and_then(|name| name.to_str()) == Some("state.json") {
        state_file.parent().unwrap_or(Path::new(".")).join("comment-pictures")
    } else {
        state_file.with_extension("pictures")
    }
}

fn picture_path(dir: &Path, file: &str) -> Option<PathBuf> {
    let mut parts = Path::new(file).components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(name)), None) => Some(dir.join(name)),
        _ => None,
    }
}

pub(crate) fn read_picture(dir: &Path, file: &str) -> Option<Vec<u8>> {
    std::fs::read(picture_path(dir, file)?).ok()
}

fn write_picture(dir: &Path, file: &str, bytes: &[u8]) -> std::io::Result<()> {
    let Some(path) = picture_path(dir, file) else {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "invalid picture filename",
        ));
    };
    std::fs::create_dir_all(dir)?;
    let new = path.with_extension("png.new");
    std::fs::write(&new, bytes)?;
    std::fs::rename(new, path)
}

fn remove_picture(dir: &Path, file: &str) {
    if let Some(path) = picture_path(dir, file) {
        std::fs::remove_file(path).ok();
        std::fs::remove_dir(dir).ok();
    }
}

fn page_picture_files(saved: &Saved) -> HashSet<String> {
    let Some(Value::Object(reviews)) = saved.get("pageReviews") else {
        return HashSet::new();
    };
    let mut files = HashSet::new();
    for review in reviews.values() {
        let comments = review.get("comments").and_then(Value::as_array).into_iter().flatten();
        let writing = review.get("writing").into_iter();
        for comment in comments.chain(writing) {
            if let Some(file) = comment
                .get("picture")
                .and_then(|pic| pic.get("file"))
                .and_then(Value::as_str)
            {
                files.insert(file.to_owned());
            }
        }
    }
    files
}

/// Nothing when there is no file yet.
pub fn read(file: &Path) -> Saved {
    let text = std::fs::read(file).unwrap_or_default();
    serde_json::from_slice(&text).unwrap_or_default()
}

fn write(file: &Path, saved: &Saved, back_up: bool) -> std::io::Result<()> {
    if back_up {
        // The save replaces the file by rename; the old contents stay under this name.
        if let Err(error) = std::fs::hard_link(file, file.with_extension("before-sidebar.json"))
            && error.kind() != std::io::ErrorKind::AlreadyExists
        {
            return Err(error);
        }
    }
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }
    // Renamed into place, so that the file is never half written.
    let new = file.with_extension("json.new");
    std::fs::write(&new, serde_json::to_vec_pretty(saved)?)?;
    std::fs::rename(new, file)
}

/// Takes the value of this name out; None when it is not there, or is not what the name stands for.
pub(crate) fn take<T: DeserializeOwned>(saved: &mut Saved, name: &str) -> Option<T> {
    serde_json::from_value(saved.remove(name)?).ok()
}

pub(crate) fn records<T: Serialize>(map: &BTreeMap<ProjectKey, T>) -> Value {
    Value::Array(
        map.iter()
            .map(|(project, value)| json!({ "project": project, "value": value }))
            .collect(),
    )
}

pub(crate) fn by_project<T: DeserializeOwned>(saved: &mut Saved, name: &str) -> BTreeMap<ProjectKey, T> {
    saved
        .remove(name)
        .and_then(|value| by_project::deserialize(value).ok())
        .unwrap_or_default()
}

/// Before the sidebar, project choices and unsent words were JSON object properties.
/// Look them up as machines report in; never try to split an old property name.
#[derive(Default)]
pub(crate) struct Recovery {
    panels: BTreeMap<String, PanelState>,
    colors: BTreeMap<String, String>,
    unsent: BTreeMap<String, String>,
}

impl Recovery {
    pub fn take(saved: &mut Saved) -> Self {
        if saved.contains_key("sidebar") {
            return Self::default();
        }
        saved.remove("agentFolds");
        let panels: BTreeMap<String, PanelState> = take(saved, "panels").unwrap_or_default();
        Self {
            panels,
            colors: take(saved, "projectColors").unwrap_or_default(),
            unsent: take(saved, "unsent").unwrap_or_default(),
        }
    }

    pub fn recover(
        &mut self,
        group: &ProjectGroup,
        panels: &mut Panels,
        colors: &mut BTreeMap<ProjectKey, String>,
        returned: &mut Vec<(Field, Letter)>,
    ) {
        if self.panels.is_empty() && self.colors.is_empty() && self.unsent.is_empty() {
            return;
        }
        let key = match &group.key {
            ProjectKey::Repositories { repositories } => repositories.join("+"),
            ProjectKey::Folder {
                environment_id,
                directory,
            } => format!("environment:{environment_id}:{directory}"),
        };
        if let ProjectKey::Repositories { repositories } = &group.key
            && repositories.len() == 1
        {
            if let Some(panel) = self.panels.remove(&key) {
                panels.entry(group.key.clone()).or_insert(panel);
            }
            if let Some(color) = self.colors.remove(&key) {
                colors.entry(group.key.clone()).or_insert(color);
            }
        }
        if let Some(text) = self.unsent.remove(&format!("start:{key}")) {
            returned.push((
                Field::Start {
                    project: group.key.clone(),
                },
                Letter { text, files: vec![] },
            ));
        }
        if !self.unsent.is_empty() {
            for session in group.listed() {
                if let Some(text) =
                    self.unsent
                        .remove(&format!("session:{}:{}", session.environment_id(), session.id()))
                {
                    returned.push((Field::Message { row: session.key() }, Letter { text, files: vec![] }));
                }
            }
        }
    }
}

/// Where the window was. In full screen, where it goes when it leaves that.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub full_screen: bool,
    /// The display it was on, by its UUID.
    pub display: Option<String>,
}

/// Takes out where the window was; None at the first start.
pub(crate) fn take_place(saved: &mut Saved) -> Option<Place> {
    take(saved, WINDOW)
}

/// Writes the view and the window's place to the file, a moment after a change and when the app quits.
pub struct Keeper {
    file: PathBuf,
    back_up: bool,
    written: Saved,
    known_pictures: HashSet<String>,
    waiting: Option<Job<()>>,
    waiting_typing: bool,
    last_write: Option<tokio::time::Instant>,
}

impl Keeper {
    pub fn new(file: PathBuf, back_up: bool, initial: &Saved) -> Self {
        Self {
            back_up,
            file,
            written: Saved::new(),
            known_pictures: page_picture_files(initial),
            waiting: None,
            waiting_typing: false,
            last_write: None,
        }
    }

    /// For each tick, told whether the store or the window's place changed in it, and whether only comment typing
    /// changed (held back to `TYPING_DELAY` / `TYPING_INTERVAL` like chat drafts).
    pub fn tick(&mut self, changed: bool, typing_only: bool, store: &Store, place: &Place) {
        if changed {
            if typing_only {
                if self.waiting.is_none() {
                    let now = tokio::time::Instant::now();
                    let due = match self.last_write {
                        Some(last) => (now + TYPING_DELAY).max(last + TYPING_INTERVAL),
                        None => now + TYPING_DELAY,
                    };
                    self.waiting = Some(store.work().after(due.saturating_duration_since(now)));
                    self.waiting_typing = true;
                }
            } else if self.waiting.is_none() || self.waiting_typing {
                self.waiting = Some(store.work().after(SETTLE));
                self.waiting_typing = false;
            }
        }
        if self.waiting.as_mut().is_some_and(|wait| wait.take().is_some()) {
            self.write(store, place);
        }
    }

    pub fn is_settled(&self) -> bool {
        self.waiting.is_none()
    }

    /// Writes it now, as the app closes, loses focus with pending edits, or quits.
    pub fn write(&mut self, store: &Store, place: &Place) {
        self.waiting = None;
        self.waiting_typing = false;
        let mut saved = store.saved();
        saved.insert(WINDOW.into(), json!(place));
        let wanted = page_picture_files(&saved);
        let dir = pictures_dir(&self.file);
        for file in &wanted {
            if !self.known_pictures.contains(file)
                && let Some(bytes) = store.page_picture_bytes(file)
                && write_picture(&dir, file, &bytes).is_ok()
            {
                self.known_pictures.insert(file.clone());
            }
        }
        // The next change tries again when it fails.
        if saved != self.written && write(&self.file, &saved, self.back_up).is_ok() {
            self.back_up = false;
            self.written = saved;
            self.last_write = Some(tokio::time::Instant::now());
            let stale: Vec<String> = self
                .known_pictures
                .iter()
                .filter(|file| !wanted.contains(*file))
                .cloned()
                .collect();
            for file in stale {
                remove_picture(&dir, &file);
                self.known_pictures.remove(&file);
            }
        }
    }
}

#[test]
fn replacing_the_old_state_keeps_the_original_words_once() -> std::io::Result<()> {
    let dir = std::env::temp_dir().join(format!("vibest-sidebar-{}", std::process::id()));
    std::fs::create_dir(&dir)?;
    let file = dir.join("state.json");
    let old = br#"{"unsent":{"start:away":"Finish the review"}}"#;
    std::fs::write(&file, old)?;
    let mut saved = Saved::new();
    saved.insert("sidebar".into(), json!({"open":true}));
    write(&file, &saved, true)?;
    saved.insert("page".into(), json!("home"));
    write(&file, &saved, true)?;
    assert_eq!(std::fs::read(dir.join("state.before-sidebar.json"))?, old);
    assert_eq!(read(&file), saved);
    std::fs::remove_dir_all(dir)
}

#[tokio::test]
async fn unsent_drafts_written_to_state_file_come_back_after_restart() -> std::io::Result<()> {
    use std::sync::Arc;
    use tokio::sync::watch;
    use vibest_state::composer::Unsent;
    use vibest_state::identity::RowId;

    use crate::cores::Cores;
    use crate::exec::Exec;
    use crate::fake::FakeVibestd;
    use crate::live::Snapshot;
    use crate::work::Work;

    let dir = std::env::temp_dir().join(format!("vibest-drafts-{}", std::process::id()));
    std::fs::remove_dir_all(&dir).ok();
    std::fs::create_dir(&dir)?;
    let file = dir.join("state.json");
    let place = Place {
        x: 0.,
        y: 0.,
        width: FIRST.0,
        height: FIRST.1,
        full_screen: false,
        display: None,
    };

    let make_store = || {
        let (_, snapshots) = watch::channel(Arc::new(Snapshot::default()));
        let work = Work::new(tokio::runtime::Handle::current(), Arc::new(|| {}));
        Store::new(
            snapshots,
            FakeVibestd::default().client(),
            Cores::new(|_| None),
            Exec::played(&json!([])),
            work,
        )
    };

    let open = Field::Message {
        row: RowId::session("here", "open"),
    };
    let closed = Field::Message {
        row: RowId::session("here", "closed"),
    };
    let expected = vec![
        Unsent {
            field: open,
            words: "Hold the rye loaf update".into(),
            files: vec![PathBuf::from("/tmp/poster.png")],
        },
        Unsent {
            field: closed,
            words: "Check the allergens".into(),
            files: vec![],
        },
    ];

    let mut before = make_store();
    for draft in &expected {
        before.keep_draft(draft.clone());
    }
    let mut keeper = Keeper::new(file.clone(), false, &Saved::new());
    keeper.write(&before, &place);

    let mut after = make_store();
    after.restore(read(&file));
    assert_eq!(after.unsent().len(), expected.len());
    for draft in &expected {
        assert_eq!(after.draft(&draft.field), Some(draft));
    }

    for draft in &expected {
        after.forget_draft(&draft.field);
    }
    keeper.write(&after, &place);
    let mut cleared = make_store();
    cleared.restore(read(&file));
    assert!(cleared.unsent().is_empty());
    assert!(!read(&file).contains_key("unsent"));

    std::fs::remove_dir_all(dir)
}

#[tokio::test(start_paused = true)]
async fn typing_comments_holds_back_state_json_writes_to_pause_and_interval() -> std::io::Result<()> {
    use std::sync::Arc;
    use tokio::sync::watch;
    use vibest_state::comments::Comment;

    use crate::cores::Cores;
    use crate::exec::Exec;
    use crate::fake::FakeVibestd;
    use crate::live::Snapshot;
    use crate::work::Work;

    let dir = std::env::temp_dir().join(format!("vibest-typing-hold-{}", std::process::id()));
    std::fs::remove_dir_all(&dir).ok();
    std::fs::create_dir(&dir)?;
    let file = dir.join("state.json");
    let place = Place {
        x: 0.,
        y: 0.,
        width: FIRST.0,
        height: FIRST.1,
        full_screen: false,
        display: None,
    };

    let (_, snapshots) = watch::channel(Arc::new(Snapshot::default()));
    let work = Work::new(tokio::runtime::Handle::current(), Arc::new(|| {}));
    let mut store = Store::new(
        snapshots,
        FakeVibestd::default().client(),
        Cores::new(|_| None),
        Exec::played(&json!([])),
        work,
    );
    let key = "doc\0\0/work/index.html";
    store.write_comment(key, Comment::on_page("index.html".into(), 1, [10.0, 10.0]));

    let mut keeper = Keeper::new(file.clone(), false, &Saved::new());
    let start = tokio::time::Instant::now();

    // First keystroke goes into Store immediately, but state.json waits 600 ms.
    store.keep_comment_words(key, "H");
    assert_eq!(store.review(key).unwrap().writing.as_ref().unwrap().text, "H");
    keeper.tick(true, true, &store, &place);
    tokio::time::sleep(Duration::from_millis(500)).await;
    store.keep_comment_words(key, "Hello");
    keeper.tick(true, true, &store, &place);
    assert!(!file.exists(), "must not write before 600 ms pause");

    // At 600 ms, state.json writes once with the latest words already in Store.
    tokio::time::sleep(Duration::from_millis(100)).await;
    tokio::task::yield_now().await;
    assert_eq!(tokio::time::Instant::now() - start, Duration::from_millis(600));
    keeper.tick(false, false, &store, &place);
    assert!(file.exists(), "must write at 600 ms pause");
    assert_eq!(
        read(&file)["pageReviews"][key]["writing"]["text"].as_str(),
        Some("Hello")
    );

    // Next edit waits for the 1 s minimum interval since the previous write (t = 1.6 s).
    tokio::time::sleep(Duration::from_millis(100)).await;
    store.keep_comment_words(key, "Hello world");
    keeper.tick(true, true, &store, &place);
    tokio::time::sleep(Duration::from_millis(700)).await;
    keeper.tick(false, false, &store, &place);
    assert_eq!(
        read(&file)["pageReviews"][key]["writing"]["text"].as_str(),
        Some("Hello"),
        "must hold back until 1 s interval"
    );

    tokio::time::sleep(Duration::from_millis(200)).await;
    tokio::task::yield_now().await;
    assert_eq!(tokio::time::Instant::now() - start, Duration::from_millis(1600));
    keeper.tick(false, false, &store, &place);
    assert_eq!(
        read(&file)["pageReviews"][key]["writing"]["text"].as_str(),
        Some("Hello world")
    );

    // Close / quit flushes immediately without waiting for the interval.
    store.keep_comment_words(key, "Hello world!");
    keeper.tick(true, true, &store, &place);
    keeper.write(&store, &place);
    assert_eq!(
        read(&file)["pageReviews"][key]["writing"]["text"].as_str(),
        Some("Hello world!")
    );

    std::fs::remove_dir_all(dir)
}

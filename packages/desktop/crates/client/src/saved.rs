//! From apps/vibest-desktop/crates/app/src/saved.rs; changed: the window gives its place as numbers, and a tick stands for the timer.
//!
//! state.json: the window as it was when the app was closed. It holds one value for each name, so that a value nobody can
//! read any more takes nothing else with it.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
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
/// How long a change waits for more of them.
const SETTLE: Duration = Duration::from_millis(400);

/// The prototype's own files: the installed app beside it keeps `desktop` in the vibest home, of which only the look is
/// taken over at the first start.
pub(crate) fn folder() -> Option<PathBuf> {
    let home = vibest_api::home()?;
    let own = home.join("desktop-prototype");
    take_look(&home.join("desktop"), &own);
    Some(own)
}

/// The settings and themes of the person, once: a copy that does not come about leaves the usual look.
fn take_look(from: &Path, own: &Path) {
    let has_own = own.join("settings.json").exists();
    if has_own || std::fs::create_dir_all(own.join("themes")).is_err() {
        return;
    }
    let themes = std::fs::read_dir(from.join("themes")).into_iter().flatten().flatten();
    for theme in themes {
        std::fs::copy(theme.path(), own.join("themes").join(theme.file_name())).ok();
    }
    std::fs::copy(from.join("settings.json"), own.join("settings.json")).ok();
}

/// Nothing when there is no file yet.
pub(crate) fn read(file: &Path) -> Saved {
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
    waiting: Option<Job<()>>,
}

impl Keeper {
    pub(crate) fn new(file: PathBuf, back_up: bool) -> Self {
        Self {
            back_up,
            file,
            written: Saved::new(),
            waiting: None,
        }
    }

    /// For each tick, told whether the store or the window's place changed in it.
    pub fn tick(&mut self, changed: bool, store: &Store, place: &Place) {
        if changed && self.waiting.is_none() {
            self.waiting = Some(store.work().start(async { tokio::time::sleep(SETTLE).await }));
        }
        if self.waiting.as_mut().is_some_and(|wait| wait.take().is_some()) {
            self.write(store, place);
        }
    }

    pub fn is_settled(&self) -> bool {
        self.waiting.is_none()
    }

    /// Writes it now, as the app quits.
    pub fn write(&mut self, store: &Store, place: &Place) {
        self.waiting = None;
        let mut saved = store.saved();
        saved.insert(WINDOW.into(), json!(place));
        // The next change tries again when it fails.
        if saved != self.written && write(&self.file, &saved, self.back_up).is_ok() {
            self.back_up = false;
            self.written = saved;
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
    let mut keeper = Keeper::new(file.clone(), false);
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

#[test]
fn the_look_is_taken_over_once() -> std::io::Result<()> {
    let home = std::env::temp_dir().join(format!("vibest-client-look-{}", std::process::id()));
    let (from, own) = (home.join("desktop"), home.join("desktop-prototype"));
    std::fs::create_dir_all(from.join("themes"))?;
    std::fs::write(from.join("settings.json"), "{}")?;
    std::fs::write(from.join("themes/mine.json"), "{}")?;
    std::fs::write(from.join("state.json"), "{}")?;
    take_look(&from, &own);
    assert!(own.join("themes/mine.json").exists() && !own.join("state.json").exists());
    std::fs::write(own.join("settings.json"), r#"{ "zoom": 1.2 }"#)?;
    take_look(&from, &own);
    assert_eq!(
        std::fs::read_to_string(own.join("settings.json"))?,
        r#"{ "zoom": 1.2 }"#
    );
    assert_eq!(std::fs::read_to_string(from.join("settings.json"))?, "{}");
    std::fs::remove_dir_all(home)
}

//! From apps/vibest-desktop/crates/app/src/ui/panel/notes.rs; changed: a job that the window's tick takes.
//!
//! The notes.md of the project on screen.

use vibest_api::{Error, Location, Target};
use vibest_state::model::is_disconnected;
use vibest_state::panel_tabs::PanelTab;

use crate::store::Store;
use crate::work::Job;

/// What was asked for: the environment and the project, when that changed last, and whether its machine is away.
type Asked = (String, String, i64, bool);

/// Reads the notes each time their page is shown, and when the project changed.
#[derive(Default)]
pub struct Notes {
    /// None while the page is not shown.
    asked: Option<Asked>,
    reading: Option<Job<Result<String, Error>>>,
    /// The notes read last and the project they are of; empty when it has none.
    text: Option<(String, String)>,
    version: u64,
    has_failed: bool,
}

fn wanted(store: &Store) -> Option<Asked> {
    let member = &store.project().filter(|_| store.shows(PanelTab::Notes))?.member;
    let environment_id = member.place.environment_id.clone();
    let is_away = is_disconnected(&store.snapshot().state, &environment_id);
    let project_id = member.project.id().to_string();
    Some((environment_id, project_id, member.project.changed_at, is_away))
}

impl Notes {
    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        self.asked != wanted(store) || self.reading.as_ref().is_some_and(Job::is_ready)
    }

    pub fn poll(&mut self, store: &Store) {
        let wanted = wanted(store);
        if self.asked != wanted {
            self.has_failed = false;
            self.reading = wanted.as_ref().map(|asked| read(store, asked));
            self.asked = wanted;
        }
        let read = self.reading.as_mut().and_then(Job::take);
        let Some(((_, project_id, ..), read)) = self.asked.clone().zip(read) else {
            return;
        };
        match read {
            Ok(text) => {
                self.version = crate::prose_files::next_revision();
                self.text = Some((project_id, text));
            }
            Err(Error::Api { tag, .. }) if tag == "FileNotFound" => {
                self.version = crate::prose_files::next_revision();
                self.text = Some((project_id, String::new()));
            }
            Err(_) => self.has_failed = true,
        }
    }

    /// Monotonic counter incremented each time notes are read.
    pub fn version(&self) -> u64 {
        self.version
    }

    /// The notes of a project as they were read last; None until they were.
    pub fn of(&self, project_id: &str) -> Option<&str> {
        let (of, text) = self.text.as_ref()?;
        (of == project_id).then_some(text)
    }

    /// Whether they could not be read the last time.
    pub fn has_failed(&self) -> bool {
        self.has_failed
    }
}

fn read(store: &Store, (environment_id, project_id, ..): &Asked) -> Job<Result<String, Error>> {
    let client = store.client().clone();
    let (target, folder) = (
        Target::environment(environment_id),
        Location::Folder(project_id.clone()),
    );
    store.work().start(async move {
        let bytes = client.fs_read(&target, &folder, "notes.md").await?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    })
}

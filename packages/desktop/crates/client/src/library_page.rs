//! From apps/vibest-desktop/crates/app/src/ui/panel/library.rs at c1ba40413; changed: only what reads the folder, as jobs
//! that `poll` takes.
//!
//! What the Library page shows: what a person reads in the folder of the project.

use std::collections::HashMap;

use vibest_api::{Client, Error, Location, Target};
use vibest_state::file_meta::{PROJECT_FILES, markdown_document};
use vibest_state::library::{LibraryEntry, library_entries, recent_files};
use vibest_state::panel_tabs::{FileProject, PanelFile, PanelTab};
use vibest_state::worktrees::out_of_reach;

use crate::files_page::no_folder;
use crate::preview::is_markdown;
use crate::store::Store;
use crate::work::Job;

/// The most a Markdown file may hold to be read for its preview.
const PREVIEW_BYTES: u64 = 1024 * 1024;
const PREVIEW_CHARS: usize = 120;

/// The project whose folder is shown.
#[derive(Clone, PartialEq)]
struct Project {
    environment_id: String,
    project_id: String,
    /// The machine of herdr-core; None for this computer.
    on: Option<String>,
    label: String,
}

#[derive(Default)]
struct Found {
    /// The path of the project's folder.
    directory: String,
    entries: Vec<LibraryEntry>,
}

type Previews = HashMap<String, String>;

#[derive(Default)]
pub struct LibraryPage {
    /// The page is on screen.
    is_shown: bool,
    project: Option<Project>,
    found: Found,
    /// The title or the first words of the newest documents, by path.
    previews: Previews,
    message: String,
    /// The message is why the folder could not be read.
    has_failed: bool,
    reading: Option<Job<Result<Found, Error>>>,
    previewing: Option<Job<Previews>>,
}

/// The project whose folder can be read; None without one.
fn wanted(store: &Store) -> Option<Project> {
    let member = &store.project()?.member;
    let is_near = !out_of_reach(&member.place);
    is_near.then_some(Project {
        environment_id: member.place.environment_id.clone(),
        project_id: member.project.id().into(),
        on: member.place.machine.clone(),
        label: store.group()?.label.clone(),
    })
}

impl LibraryPage {
    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        let is_shown = store.shows(PanelTab::Library);
        self.is_shown != is_shown
            || (is_shown && self.project != wanted(store))
            || self.reading.as_ref().is_some_and(Job::is_ready)
            || self.previewing.as_ref().is_some_and(Job::is_ready)
    }

    /// Reads the folder of the project each time the page comes on screen.
    pub fn poll(&mut self, store: &Store) {
        let was_shown = std::mem::replace(&mut self.is_shown, store.shows(PanelTab::Library));
        if self.is_shown {
            let project = wanted(store);
            let is_new = self.project != project;
            if is_new {
                *self = LibraryPage {
                    is_shown: true,
                    project,
                    ..LibraryPage::default()
                };
            }
            if is_new || !was_shown {
                self.refresh(store);
            }
        }
        match self.reading.as_mut().and_then(Job::take) {
            Some(Ok(found)) => {
                self.has_failed = false;
                self.message = if found.entries.is_empty() {
                    "No project files yet."
                } else {
                    ""
                }
                .into();
                self.found = found;
                self.previewing = self
                    .project
                    .as_ref()
                    .map(|project| read_previews(store, project, &self.found));
            }
            Some(Err(error)) => {
                self.message = format!("Couldn't read the project folder. {}", error.message());
                self.has_failed = true;
            }
            None => {}
        }
        if let Some(previews) = self.previewing.as_mut().and_then(Job::take) {
            self.previews = previews;
        }
    }

    pub fn refresh(&mut self, store: &Store) {
        self.reading = self.project.as_ref().map(|project| read_folder(store, project));
        if self.project.is_none() {
            self.message = no_folder(store).unwrap_or_else(|| "Project folder unavailable".into());
        } else if self.found.entries.is_empty() {
            self.message = "Loading…".into();
            self.has_failed = false;
        }
    }

    pub fn entries(&self) -> &[LibraryEntry] {
        &self.found.entries
    }

    /// The title or the first words of one of the newest documents.
    pub fn preview(&self, path: &str) -> Option<&str> {
        self.previews.get(path).map(String::as_str)
    }

    /// Why there are no files, or not the newest ones; empty when there is nothing to say.
    pub fn message(&self) -> &str {
        &self.message
    }

    /// The hc machine whose folder it is; None for this computer.
    pub fn on(&self) -> Option<&str> {
        self.project.as_ref()?.on.as_deref()
    }

    pub fn has_failed(&self) -> bool {
        self.has_failed
    }

    /// The file or folder as the panel opens it.
    pub fn file(&self, path: &str) -> Option<PanelFile> {
        let project = self.project.as_ref()?;
        let directory = &self.found.directory;
        Some(PanelFile {
            path: format!("{directory}/{path}"),
            on: project.on.clone(),
            project: Some(FileProject {
                directory: directory.clone(),
                label: project.label.clone(),
            }),
            ..PanelFile::default()
        })
    }
}

fn place_of(project: &Project) -> (Target, Location) {
    (
        Target::project(&project.environment_id, &project.project_id),
        Location::Folder(project.project_id.clone()),
    )
}

fn read_folder(store: &Store, project: &Project) -> Job<Result<Found, Error>> {
    let client = store.client().clone();
    let (at, place) = place_of(project);
    store.work().start(async move {
        let folder = client.project_current(&at).await?;
        // The folder also holds what the agents of the project left in it, which may be much.
        let mut entries = vec![];
        for name in PROJECT_FILES {
            entries.extend(library_entries(name, client.fs_find(&at, &place, name).await?));
        }
        Ok(Found {
            directory: folder.directory,
            entries,
        })
    })
}

fn read_previews(store: &Store, project: &Project, found: &Found) -> Job<Previews> {
    let client = store.client().clone();
    let (at, place) = place_of(project);
    let newest: Vec<LibraryEntry> = recent_files(&found.entries).into_iter().cloned().collect();
    store.work().start(async move {
        let mut previews = Previews::new();
        for entry in newest {
            if let Some(words) = preview(&client, &at, &place, &entry).await {
                previews.insert(entry.path, words);
            }
        }
        previews
    })
}

async fn preview(client: &Client, at: &Target, place: &Location, entry: &LibraryEntry) -> Option<String> {
    if !is_markdown(&entry.path) || entry.size > PREVIEW_BYTES {
        return None;
    }
    let bytes = client.fs_read(at, place, &entry.path).await.ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let document = markdown_document(&text);
    let words = document.body.trim().chars().take(PREVIEW_CHARS).collect::<String>();
    let preview = document.title.map_or(words, |title| title.to_string());
    (!preview.is_empty()).then_some(preview)
}

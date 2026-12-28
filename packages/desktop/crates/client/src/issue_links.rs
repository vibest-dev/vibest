//! From apps/vibest-desktop/crates/app/src/ui/panel/issues.rs; changed: jobs that the window's tick takes.
//!
//! What the links of the issues point at: a session that is over, and the first heading of an artifact.

use std::collections::{HashMap, HashSet};

use vibest_api::types::IssueInfo;
use vibest_api::{Location, Target};
use vibest_state::file_meta::heading;
use vibest_state::identity::RowId;
use vibest_state::issues::{IssueLinks, PastSession, heading_key};
use vibest_state::model::millis;
use vibest_state::panel_data::artifact_rel_path;
use vibest_state::pulls::PullRow;

use crate::store::Store;
use crate::work::Job;

/// Each link is read the first time the page of an issue shows it, and again when that issue changed.
#[derive(Default)]
pub struct Links {
    past: HashMap<RowId, PastSession>,
    headings: HashMap<String, String>,
    /// When each issue had changed last, by its id.
    issues: HashMap<String, i64>,
    /// The session keys and heading keys asked for.
    sessions: HashSet<RowId>,
    headings_asked: HashSet<String>,
    reading: Vec<Job<Option<Found>>>,
}

enum Found {
    Past(RowId, PastSession),
    Heading(String, String),
}

impl Links {
    pub fn of<'a>(&'a self, store: &'a Store, pulls: &'a [PullRow]) -> IssueLinks<'a> {
        let state = &store.snapshot().state;
        IssueLinks {
            sessions: &state.sessions,
            earlier: &state.earlier,
            past: &self.past,
            headings: &self.headings,
            pulls,
        }
    }

    /// Reads what is not known yet of the links of an issue on this machine.
    pub fn read(&mut self, store: &Store, environment_id: &str, issue: &IssueInfo) {
        let state = &store.snapshot().state;
        let (issue_id, at) = (issue.issue_id.to_string(), millis(&issue.updated_at) as i64);
        let again = self.issues.insert(issue_id, at).is_some_and(|read| read != at);
        for session in &issue.sessions {
            let (environment_id, session_id) = (session.environment_id.as_str(), session.session_id.as_str());
            let key = RowId::session(environment_id, session_id);
            let is_live = state.sessions.iter().any(|each| each.is(environment_id, session_id));
            let is_known = is_live || state.earlier.contains_key(&key);
            if !is_known && (self.sessions.insert(key.clone()) || again) {
                self.reading.push(read_past(store, key, environment_id, session_id));
            }
        }
        let project_id = issue.project_id.as_str();
        let paths = issue.artifacts.iter().filter_map(|path| artifact_rel_path(path));
        for path in paths.filter(|path| path.ends_with(".md")) {
            if self.headings_asked.insert(heading_key(project_id, path)) || again {
                self.reading.push(read_heading(store, environment_id, project_id, path));
            }
        }
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self) -> bool {
        self.reading.iter().any(Job::is_ready)
    }

    pub fn poll(&mut self) {
        for mut job in self.reading.extract_if(.., |job| job.is_ready()) {
            match job.take().flatten() {
                Some(Found::Past(key, past)) => drop(self.past.insert(key, past)),
                Some(Found::Heading(key, heading)) => drop(self.headings.insert(key, heading)),
                None => {}
            }
        }
    }
}

fn read_past(store: &Store, key: RowId, environment_id: &str, session_id: &str) -> Job<Option<Found>> {
    let client = store.client().clone();
    let (target, session_id) = (Target::environment(environment_id), session_id.to_string());
    store.work().start(async move {
        let session = client.session_get(&target, &session_id).await.ok()?.session;
        let past = PastSession {
            title: session.title.to_string(),
            harness: session.harness.to_string(),
            state: session.state,
            active_at: millis(&session.active_at) as i64,
        };
        Some(Found::Past(key, past))
    })
}

fn read_heading(store: &Store, environment_id: &str, project_id: &str, path: &str) -> Job<Option<Found>> {
    let client = store.client().clone();
    let (target, folder) = (Target::environment(environment_id), Location::Folder(project_id.into()));
    let (key, path) = (heading_key(project_id, path), format!("artifacts/{path}"));
    store.work().start(async move {
        let text = client.fs_read(&target, &folder, &path).await.ok()?;
        let heading = heading(&String::from_utf8_lossy(&text)).unwrap_or_default().to_string();
        Some(Found::Heading(key, heading))
    })
}

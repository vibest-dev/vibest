//! From apps/vibest-desktop/crates/app/src/ui/panel/issues.rs; changed: jobs that the window's tick takes.
//!
//! What the links of the issues point at: a session that is over, and the first heading of an artifact.

use std::collections::{HashMap, HashSet};

use vibest_api::types::IssueInfo;
use vibest_api::{Location, Target};
use vibest_state::file_meta::heading;
use vibest_state::issues::{IssueLinks, PastSession};
use vibest_state::model::{Session, millis, session_key};
use vibest_state::panel_data::artifact_rel_path;
use vibest_state::pulls::PullRow;

use crate::store::Store;
use crate::work::Job;

/// Of the issues of one project. Each link is read the first time an issue shows it, and again when that issue changed.
#[derive(Default)]
pub struct Links {
    past: HashMap<String, PastSession>,
    headings: HashMap<String, String>,
    /// When each issue had changed last, by its id.
    issues: HashMap<String, i64>,
    /// The session keys and artifact paths asked for.
    asked: HashSet<String>,
    reading: Vec<Job<Option<Found>>>,
}

enum Found {
    Past(String, PastSession),
    Heading(String, String),
}

impl Links {
    pub fn of<'a>(&'a self, sessions: &'a [Session], pulls: &'a [PullRow]) -> IssueLinks<'a> {
        IssueLinks {
            sessions,
            past: &self.past,
            headings: &self.headings,
            pulls,
        }
    }

    /// Reads what is not known yet of the links of the issues on screen.
    pub fn read(&mut self, store: &Store, shown: &[IssueInfo]) {
        let Some(member) = store.project().map(|data| &data.member) else {
            return;
        };
        let (environment_id, project_id) = (&member.place.environment_id, member.project.id());
        let sessions = &store.snapshot().state.sessions;
        for issue in shown {
            let (issue_id, at) = (issue.issue_id.to_string(), millis(&issue.updated_at) as i64);
            let again = self.issues.insert(issue_id, at).is_some_and(|read| read != at);
            for session in &issue.sessions {
                let (environment_id, session_id) = (session.environment_id.as_str(), session.session_id.as_str());
                let key = session_key(environment_id, session_id);
                let live = sessions.iter().any(|each| each.is(environment_id, session_id));
                if !live && (self.asked.insert(key.clone()) || again) {
                    self.reading.push(read_past(store, key, environment_id, session_id));
                }
            }
            let paths = issue.artifacts.iter().filter_map(|path| artifact_rel_path(path));
            for path in paths.filter(|path| path.ends_with(".md")) {
                if self.asked.insert(path.into()) || again {
                    self.reading.push(read_heading(store, environment_id, project_id, path));
                }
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
                Some(Found::Heading(path, heading)) => drop(self.headings.insert(path, heading)),
                None => {}
            }
        }
    }
}

fn read_past(store: &Store, key: String, environment_id: &str, session_id: &str) -> Job<Option<Found>> {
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
    let path = path.to_string();
    store.work().start(async move {
        let text = client
            .fs_read(&target, &folder, &format!("artifacts/{path}"))
            .await
            .ok()?;
        let heading = heading(&String::from_utf8_lossy(&text)).unwrap_or_default().to_string();
        Some(Found::Heading(path, heading))
    })
}

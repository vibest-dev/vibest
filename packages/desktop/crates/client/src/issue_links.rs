//! From apps/vibest-desktop/crates/app/src/ui/panel/issues.rs; changed: jobs that the window's tick takes.
//!
//! What the links of the issues point at: a session that is over, and the first heading of an artifact.

use std::collections::{HashMap, HashSet};

use vibest_api::types::IssueInfo;
use vibest_api::{Location, Target};
use vibest_state::file_meta::heading;
use vibest_state::issues::{IssueLinks, heading_key};
use vibest_state::model::millis;
use vibest_state::panel_data::artifact_rel_path;
use vibest_state::pulls::PullRow;

use crate::store::Store;
use crate::work::Job;

/// Each link is read the first time the page of an issue shows it, and again when that issue changed.
#[derive(Default)]
pub struct Links {
    headings: HashMap<String, String>,
    /// When each issue had changed last, by its id.
    issues: HashMap<String, i64>,
    headings_asked: HashSet<String>,
    reading: Vec<Job<Option<(String, String)>>>,
}

impl Links {
    pub fn of<'a>(&'a self, store: &'a Store, pulls: &'a [PullRow]) -> IssueLinks<'a> {
        let state = &store.snapshot().state;
        IssueLinks {
            sessions: &state.sessions,
            earlier: &state.earlier,
            past: store.past_sessions(),
            headings: &self.headings,
            pulls,
        }
    }

    /// Reads what is not known yet of the links of an issue on this machine, returning past sessions to fetch.
    pub fn read(&mut self, store: &Store, environment_id: &str, issue: &IssueInfo) -> Vec<(String, String, bool)> {
        let (issue_id, at) = (issue.issue_id.to_string(), millis(&issue.updated_at) as i64);
        let again = self.issues.insert(issue_id, at).is_some_and(|read| read != at);
        let mut past = vec![];
        for session in &issue.sessions {
            let (env, id) = (session.environment_id.as_str(), session.session_id.as_str());
            if store.needs_past_session(env, id, again) {
                past.push((env.into(), id.into(), again));
            }
        }
        let project_id = issue.project_id.as_str();
        let paths = issue.artifacts.iter().filter_map(|path| artifact_rel_path(path));
        for path in paths.filter(|path| path.ends_with(".md")) {
            if self.headings_asked.insert(heading_key(project_id, path)) || again {
                self.reading.push(read_heading(store, environment_id, project_id, path));
            }
        }
        past
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self) -> bool {
        self.reading.iter().any(Job::is_ready)
    }

    pub fn poll(&mut self) {
        for mut job in self.reading.extract_if(.., |job| job.is_ready()) {
            if let Some((key, heading)) = job.take().flatten() {
                self.headings.insert(key, heading);
            }
        }
    }
}

fn read_heading(store: &Store, environment_id: &str, project_id: &str, path: &str) -> Job<Option<(String, String)>> {
    let client = store.client().clone();
    let (target, folder) = (Target::environment(environment_id), Location::Folder(project_id.into()));
    let (key, path) = (heading_key(project_id, path), format!("artifacts/{path}"));
    store.work().start(async move {
        let text = client.fs_read(&target, &folder, &path).await.ok()?;
        let heading = heading(&String::from_utf8_lossy(&text)).unwrap_or_default().to_string();
        Some((key, heading))
    })
}

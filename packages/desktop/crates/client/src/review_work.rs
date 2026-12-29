//! What git says of the worktrees shown under Overview's "Ready to review": read once per shown
//! folder and only again when its session changes, never on a timer.

use std::collections::HashMap;

use vibest_state::branch::{ChangeTotals, change_totals, parse_status};
use vibest_state::model::{Session, millis};
use vibest_state::panel_tabs::PanelTab;

use crate::changes::{Git, refused};
use crate::exec::Exec;
use crate::store::Store;
use crate::work::Job;

/// How many folders keep their answer. With more, entries not shown now are dropped.
const FOLDERS: usize = 64;

type Folder = (String, Option<String>);
type Stamp = (i64, Option<i64>, String);
type Answer = Result<WorkSummary, String>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkSummary {
    pub branch: Option<String>,
    pub base: Option<String>,
    pub totals: ChangeTotals,
}

#[derive(Default)]
pub struct ReviewWork {
    reading: HashMap<Folder, (Stamp, Job<Answer>)>,
    said: HashMap<Folder, (Stamp, Answer)>,
}

fn stamp_of(session: &Session) -> Stamp {
    let execution = session
        .session
        .execution
        .as_ref()
        .map(|last| millis(&last.execution_id) as i64);
    (session.active_at() as i64, execution, session.branch.clone())
}

fn targets(store: &Store, shown: &[&Session]) -> HashMap<Folder, Stamp> {
    if !store.shows(PanelTab::Overview) {
        return HashMap::new();
    }
    let mut out: HashMap<Folder, Stamp> = HashMap::new();
    for session in shown {
        let Some(folder) = store.session_folder(session) else {
            continue;
        };
        let stamp = stamp_of(session);
        out.entry(folder)
            .and_modify(|existing| {
                if stamp > *existing {
                    *existing = stamp.clone();
                }
            })
            .or_insert(stamp);
    }
    out
}

impl ReviewWork {
    /// Whether any git read has finished and is ready to be taken.
    pub fn has_finished(&self) -> bool {
        self.reading.values().any(|(_, job)| job.is_ready())
    }

    /// Whether any git read is currently in flight.
    pub fn is_reading(&self) -> bool {
        !self.reading.is_empty()
    }

    /// Drops in-flight git reads when Overview leaves the screen.
    pub fn cancel(&mut self) {
        self.reading.clear();
    }

    /// Whether `poll` has finished jobs to take or shown folders whose session changed.
    pub fn has_news(&self, store: &Store, shown: &[&Session]) -> bool {
        if self.has_finished() {
            return true;
        }
        let wanted = targets(store, shown);
        let stale = self
            .reading
            .iter()
            .any(|(folder, (stamp, _))| wanted.get(folder) != Some(stamp));
        let missing = wanted.iter().any(|(folder, stamp)| {
            self.said.get(folder).is_none_or(|(kept, _)| kept != stamp)
                && self.reading.get(folder).is_none_or(|(kept, _)| kept != stamp)
        });
        stale || missing
    }

    pub fn poll(&mut self, store: &Store, shown: &[&Session]) {
        let ready: Vec<Folder> = self
            .reading
            .iter()
            .filter(|(_, (_, job))| job.is_ready())
            .map(|(folder, _)| folder.clone())
            .collect();
        for folder in ready {
            if let Some((stamp, mut job)) = self.reading.remove(&folder)
                && let Some(answer) = job.take()
            {
                self.said.insert(folder, (stamp, answer));
            }
        }
        let wanted = targets(store, shown);
        self.reading
            .retain(|folder, (stamp, _)| wanted.get(folder) == Some(stamp));
        for (folder, stamp) in &wanted {
            let is_fresh = self.said.get(folder).is_some_and(|(kept, _)| kept == stamp);
            let is_reading = self.reading.get(folder).is_some_and(|(kept, _)| kept == stamp);
            if !is_fresh && !is_reading {
                let exec = store.exec().clone();
                let target = folder.clone();
                let job = store.work().start(async move { read(&exec, &target).await });
                self.reading.insert(folder.clone(), (stamp.clone(), job));
            }
        }
        if self.said.len() > FOLDERS {
            self.said.retain(|folder, _| wanted.contains_key(folder));
            if self.said.len() > FOLDERS {
                self.said.clear();
            }
        }
    }

    /// What git said of this session's folder for its latest shown turn; None until read or on error.
    pub fn said(&self, store: &Store, session: &Session) -> Option<&WorkSummary> {
        let folder = store.session_folder(session)?;
        self.said.get(&folder).and_then(|(_, answer)| answer.as_ref().ok())
    }
}

async fn read(exec: &Exec, (folder, on): &Folder) -> Answer {
    let git = Git {
        exec,
        on: on.as_deref(),
        folder,
    };
    let (status, base) = tokio::join!(git.ask(&["status", "--porcelain=v2", "--branch"]), git.base());
    let status = parse_status(&status.map_err(refused)?);
    let base = base.map_err(refused)?;
    let commits = match &base {
        Some(base) => git.commits(base, "HEAD").await?,
        None => None,
    };
    let against = commits.as_ref().map_or("HEAD", |(from, _)| from.as_str());
    let files = git.changed(&[against], true).await.unwrap_or_default();
    Ok(WorkSummary {
        branch: status.branch,
        base,
        totals: change_totals(&files),
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[tokio::test]
    async fn reads_branch_commits_and_working_tree_totals_against_merge_base() {
        let exec = Exec::played(&json!([
            {
                "words": ["status"],
                "in": "/work/discounts",
                "stdout": "# branch.oid 1234567\n# branch.head feat/discounts\n"
            },
            {
                "words": ["for-each-ref"],
                "in": "/work/discounts",
                "stdout": "refs/heads/main\t\n"
            },
            {
                "words": ["merge-base"],
                "in": "/work/discounts",
                "stdout": "base123\n"
            },
            {
                "words": ["rev-list"],
                "in": "/work/discounts",
                "stdout": "2\n"
            },
            {
                "words": ["diff", "base123", "--name-status"],
                "in": "/work/discounts",
                "stdout": "M\u{0}src/cart/total.ts\u{0}A\u{0}src/cart/discount.ts\u{0}A\u{0}src/cart/discount.test.ts\u{0}"
            },
            {
                "words": ["diff", "base123", "--numstat"],
                "in": "/work/discounts",
                "stdout": "5\t3\tsrc/cart/total.ts\u{0}12\t0\tsrc/cart/discount.ts\u{0}12\t0\tsrc/cart/discount.test.ts\u{0}"
            },
            {
                "words": ["sh"],
                "in": "/work/discounts",
                "stdout": ""
            }
        ]));
        let summary = read(&exec, &("/work/discounts".into(), None)).await.unwrap();
        assert_eq!(summary.branch.as_deref(), Some("feat/discounts"));
        assert_eq!(summary.base.as_deref(), Some("main"));
        assert_eq!(
            summary.totals,
            ChangeTotals {
                files: 3,
                add: 29,
                del: 3,
            }
        );
    }
}

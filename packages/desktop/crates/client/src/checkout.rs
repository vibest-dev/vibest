//! From apps/vibest-desktop/crates/app/src/ui/panel/overview.rs; changed: jobs that the window's tick takes.
//!
//! What git says of the folder the panel works in, for the Overview.

use std::time::Duration;

use vibest_state::branch::{WorkContext, change_totals, parse_status};
use vibest_state::panel_tabs::PanelTab;

use crate::changes::{Git, refused};
use crate::exec::Exec;
use crate::store::Store;
use crate::work::Job;

const REFRESH: Duration = Duration::from_secs(10);
/// Of how many folders the last answer is kept.
const KEPT: usize = 64;

/// A folder git is asked about, and its machine as herdr-core knows it. A project without a repository has none.
type Folder = (String, Option<String>);
type Answer = Result<WorkContext, String>;

/// Asks git again every few seconds while the Overview is shown.
#[derive(Default)]
pub struct Checkout {
    /// None while the page is not shown.
    asked: Option<Folder>,
    reading: Option<Job<Answer>>,
    /// The last answers, the newest first: a folder seen before has its numbers at once, while git is asked again.
    said: Vec<(Folder, Answer)>,
}

fn folder(store: &Store) -> Option<Folder> {
    let place = store.work_place().filter(|_| store.has_repositories())?;
    Some((place.wanted, place.on))
}

fn wanted(store: &Store) -> Option<Folder> {
    folder(store).filter(|_| store.shows(PanelTab::Overview))
}

impl Checkout {
    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        self.asked != wanted(store) || self.reading.as_ref().is_some_and(Job::is_ready)
    }

    pub fn poll(&mut self, store: &Store) {
        let wanted = wanted(store);
        if self.asked != wanted {
            self.reading = wanted.clone().map(|folder| ask(store, folder, Duration::ZERO));
            self.asked = wanted;
        }
        let said = self.reading.as_mut().and_then(Job::take);
        if let Some((folder, said)) = self.asked.clone().zip(said) {
            self.reading = Some(ask(store, folder.clone(), REFRESH));
            // What failed for another folder is not kept: it may work by now.
            self.said.retain(|(of, said)| *of != folder && said.is_ok());
            self.said.insert(0, (folder, said));
            self.said.truncate(KEPT);
        }
    }

    /// What git said last of the folder the panel works in now; None until it did, and while its machine is away.
    pub fn said(&self, store: &Store) -> Option<&Answer> {
        let folder = folder(store).filter(|(_, on)| !store.is_away(on.as_deref()))?;
        let (_, said) = self.said.iter().find(|(of, _)| *of == folder)?;
        Some(said)
    }
}

fn ask(store: &Store, folder: Folder, wait: Duration) -> Job<Answer> {
    let exec = store.exec().clone();
    store.work().start(async move {
        tokio::time::sleep(wait).await;
        read(&exec, &folder).await
    })
}

async fn read(exec: &Exec, (folder, on): &Folder) -> Answer {
    let git = Git {
        exec,
        on: on.as_deref(),
        folder,
    };
    let (status, files, base) = tokio::join!(
        git.ask(&["status", "--porcelain=v2", "--branch"]),
        git.changed(&["HEAD"], true),
        git.base(),
    );
    let base = base.map_err(refused)?;
    let commits = match &base {
        Some(base) => git.commits(base, "HEAD").await?,
        None => None,
    };
    Ok(WorkContext {
        status: parse_status(&status?),
        // A repository without a commit has no HEAD to compare with.
        totals: change_totals(&files.unwrap_or_default()),
        base,
        commits: commits.map_or(0, |(_, count)| count),
    })
}

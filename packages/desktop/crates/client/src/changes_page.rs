//! From apps/vibest-desktop/crates/app/src/ui/panel/changes/{mod,commit}.rs at c1ba40413; changed: only what follows git
//! and makes a commit, as jobs that `poll` takes.
//!
//! What the Changes page is about: the files of the shown branch and the diff of the open one, read again whenever there
//! may be others, the commit, and what the person says about the changes.

mod comments;

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use vibest_api::Target as At;
use vibest_state::changes::{
    BranchOption, ChangedFile, FileStatus, GroupKind, Selection, Target, files_to_commit, kept_selection,
    repository_options, worktree_of,
};
use vibest_state::finish::{BranchPull, Changed, ChangesNext, base_name, changes_next};
use vibest_state::model::Session;
use vibest_state::panel_tabs::{PanelFile, PanelTab};
use vibest_state::pulls::{GitHubFolder, github_name};
use vibest_state::worktrees::OwnerSession;

use crate::changes::{Read, read};
use crate::exec::{Command, Exec};
use crate::github::GitHub;
use crate::preview::{Preview, is_image};
use crate::pulls_page::Asked;
use crate::store::Store;
use crate::watch_files::{Watch, due};
use crate::work::{Job, Patience};

use self::comments::{Comments, reviewed};

/// The checks a repository runs before a commit take their time.
const LIMIT: Duration = Duration::from_secs(600);

type Patches = HashMap<Selection, String>;
/// A folder of this computer, and what tells of its changes.
type Watched = (String, Option<Watch>);

struct Found {
    said: Result<(Read, Patches), String>,
    took: Duration,
    watched: Option<Watched>,
}

enum Following {
    Reading(Job<Found>),
    /// Waits until there may be other changes.
    Resting(Job<Option<Watched>>),
}

/// What the person is told once.
pub enum News {
    /// A commit was made, with this message.
    Committed(String),
    /// The whole of the open file, or why it could not be read.
    Whole(Result<String, String>),
}

/// The diff of the file that was opened, on its way to the screen.
enum Loading {
    Reading(Job<Result<String, String>>),
    Read(Result<String, String>),
}

/// The diff on screen stays until the one of the file that was opened after it can be drawn, as in `Preview`.
#[derive(Default)]
pub struct ChangesPage {
    /// What the store said last; None while the page is not shown.
    asked: Option<Option<Target>>,
    target: Option<Target>,
    read: Option<Read>,
    problem: Option<String>,
    /// The file that was opened last.
    open: Option<Selection>,
    /// The file on screen, and its diff.
    shown: Option<Selection>,
    patch: String,
    unread: Option<String>,
    /// What the open file holds when it is a picture, of which git has no lines.
    picture: Preview,
    following: Option<Following>,
    loading: Option<Loading>,
    patience: Patience,
    /// The whole of the open file, and the patch it goes with.
    whole: Option<(String, Job<Result<String, String>>)>,
    /// The sessions that worked in the worktrees of a project, by `Place.project`; read for the menu of branches.
    past: HashMap<String, Vec<OwnerSession>>,
    asking: Option<(String, Job<Vec<OwnerSession>>)>,
    committing: Option<Job<Result<String, String>>>,
    refused: Option<String>,
    comments: Comments,
    /// The newest pull request of the branch with this `Read::key`.
    pull: (String, Asked<Option<BranchPull>>),
    finding: Option<Job<Result<Option<BranchPull>, String>>>,
    /// How many errands of agents were over at the last look.
    errands_over: usize,
    /// Shown repository already checked once on this opening for a newly added remote.
    checked_remote: Option<String>,
}

fn wanted(store: &Store) -> Option<Option<Target>> {
    store.shows(PanelTab::Changes).then(|| store.changes_target())
}

impl ChangesPage {
    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        let follows = match &self.following {
            Some(Following::Reading(job)) => job.is_ready(),
            Some(Following::Resting(job)) => job.is_ready(),
            None => false,
        };
        follows
            || matches!(&self.loading, Some(Loading::Reading(job)) if job.is_ready())
            || self.patience.has_news()
            || self.picture.has_news()
            || self.whole.as_ref().is_some_and(|(_, job)| job.is_ready())
            || self.asking.as_ref().is_some_and(|(_, job)| job.is_ready())
            || self.committing.as_ref().is_some_and(Job::is_ready)
            || self.comments.sent_turn != store.review_sent_turn()
            || self.finding.as_ref().is_some_and(Job::is_ready)
            || self.errands_over != store.errands_over()
            || self.asked != wanted(store)
            || self.wants_pull(store)
    }

    /// Takes what came.
    pub fn poll(&mut self, store: &mut Store) -> Vec<News> {
        let wanted = wanted(store);
        if self.asked != wanted {
            self.asked.clone_from(&wanted);
            self.locate(store, wanted);
        }
        if self.comments.sent_turn != store.review_sent_turn() {
            self.comments.sent_turn = store.review_sent_turn();
            if self.following.is_some() {
                self.reload(store);
            }
        }
        if let Some(pull) = self.finding.as_mut().and_then(Job::take) {
            self.finding = None;
            self.pull.1.answered(pull);
        }
        if self.errands_over != store.errands_over() {
            self.errands_over = store.errands_over();
            self.pull.1.at = None;
            if self.following.is_some() {
                self.reload(store);
            }
        }
        match self.following.take() {
            Some(Following::Reading(mut job)) => match job.take() {
                Some(found) => self.found(store, found),
                None => self.following = Some(Following::Reading(job)),
            },
            Some(Following::Resting(mut job)) => match job.take() {
                Some(watched) => self.follow(store, watched),
                None => self.following = Some(Following::Resting(job)),
            },
            None => {}
        }
        if self.wants_pull(store) {
            self.find_pull(store);
        }
        self.patience.poll();
        if let Some(Loading::Reading(job)) = &mut self.loading
            && let Some(patch) = job.take()
        {
            if let (Ok(patch), Some(read), Some(open)) = (&patch, &self.read, &self.open) {
                let patches = HashMap::from([(open.clone(), patch.clone())]);
                self.comments.forget_seen(store, read, &patches);
            }
            self.loading = Some(Loading::Read(patch));
        }
        if let Some((project, job)) = &mut self.asking
            && let Some(owners) = job.take()
        {
            self.past.insert(std::mem::take(project), owners);
            self.asking = None;
        }
        let mut news = vec![];
        if let Some(done) = self.committing.as_mut().and_then(Job::take) {
            self.committing = None;
            self.pull.1.at = None;
            if self.following.is_some() {
                self.reload(store);
            }
            match done {
                Ok(message) => news.push(News::Committed(message)),
                Err(why) => self.refused = Some(why),
            }
        }
        if let Some((patch, job)) = &mut self.whole
            && let Some(whole) = job.take()
        {
            // With another diff on screen, nothing waits for it.
            if *patch == self.patch {
                news.push(News::Whole(whole));
            }
            self.whole = None;
        }
        self.picture.poll();
        self.follow_picture(store);
        self.turn_page();
        news
    }

    /// Puts the file that was opened on screen once all of it can be drawn: its diff, and the picture that it is.
    fn turn_page(&mut self) {
        if !self.picture.is_turning() && self.picture.is_ready() {
            // The one on screen was read again.
            self.picture.turn();
        }
        if self.picture.is_turning() && !self.picture.is_ready() {
            return;
        }
        let read = self.loading.take_if(|loading| matches!(loading, Loading::Read(_)));
        let Some(Loading::Read(patch)) = read else { return };
        (self.patch, self.unread) = match patch {
            Ok(patch) => (patch, None),
            Err(problem) => (String::new(), Some(problem)),
        };
        self.shown.clone_from(&self.open);
        self.patience = Patience::default();
        if self.picture.is_ready() {
            self.picture.turn();
        }
    }

    /// The picture that was read can be drawn now.
    pub fn decoded(&mut self) {
        self.picture.decoded();
        self.turn_page();
    }

    /// Reads the open file when it is a picture on the disk.
    fn follow_picture(&mut self, store: &Store) {
        let file = self.open_picture();
        self.picture.show(store, file.as_ref());
    }

    fn open_picture(&self) -> Option<PanelFile> {
        let file = self.read.as_ref()?.file(self.open.as_ref()?)?;
        self.on_disk(file).filter(|_| file.stat.binary && is_image(&file.path))
    }

    /// The file on screen as it is now, when it is a picture.
    pub fn picture(&self) -> Option<&Preview> {
        self.picture.file().map(|_| &self.picture)
    }

    /// The picture that waits to be decoded.
    pub fn undecoded(&self) -> Option<&Arc<[u8]>> {
        self.picture.undecoded()
    }

    /// Shows the worktree of the shown session, or the branch that was picked for its project. Git is read only while the
    /// page is on screen.
    fn locate(&mut self, store: &Store, wanted: Option<Option<Target>>) {
        let Some(mut target) = wanted else {
            self.following = None;
            self.loading = None;
            self.checked_remote = None;
            return;
        };
        if let Some(target) = &mut target
            && let Some(shown) = self.target.as_ref().filter(|shown| self.in_one_worktree(shown, target))
        {
            // What was read stays while the person goes on in another folder of the worktree.
            target.key.clone_from(&shown.key);
        }
        let key = |target: &Option<Target>| target.as_ref().map(|target| target.key.clone());
        let folder = |target: &Option<Target>| target.as_ref().map(|target| target.place.wanted.clone());
        let same = key(&target) == key(&self.target);
        // The other folder may be a repository in this one.
        let stays = folder(&target) == folder(&self.target);
        self.target = target;
        if !same {
            self.read = None;
            self.problem = None;
            self.refused = None;
            self.open = None;
            self.checked_remote = None;
            self.leave_patch();
            self.comments.leave();
        }
        if !same || !stays || self.following.is_none() {
            self.reload(store);
        }
    }

    fn in_one_worktree(&self, shown: &Target, next: &Target) -> bool {
        let Some(read) = &self.read else { return false };
        let worktree = |target: &Target| worktree_of(&read.options(), &target.place.wanted);
        shown.place.project == next.place.project
            && shown.picked == next.picked
            && worktree(shown).is_some_and(|folder| worktree(next) == Some(folder))
    }

    fn read_projects(&self, store: &Store) {
        match &self.target {
            Some(target) => store.read_projects_on(&target.place.environment_id),
            None => store.read_projects(),
        }
    }

    fn check_added_remote(&mut self, store: &Store) {
        if let (Some(target), Some(read)) = (&self.target, &self.read)
            && let Some((list, _)) = read.worktree()
            && read.base.as_deref().is_some_and(|base| base.starts_with("origin/"))
            && store.remote_of(&target.place, &list.path).is_none()
            && self.checked_remote.as_deref() != Some(list.path.as_str())
        {
            self.checked_remote = Some(list.path.clone());
            self.read_projects(store);
        }
    }

    fn wants_pull(&self, store: &Store) -> bool {
        if self.asked.is_none() || self.following.is_none() || self.finding.is_some() {
            return false;
        }
        let Some(key) = self.read.as_ref().map(Read::key) else {
            return false;
        };
        self.pull_place(store).is_some() && (self.pull.0 != key || self.pull.1.at.is_none())
    }

    /// Reads the changes now, and from then on whenever there may be others.
    pub fn refresh(&mut self, store: &Store) {
        self.read_projects(store);
        self.reload(store);
    }

    fn reload(&mut self, store: &Store) {
        self.pull.1.at = None;
        self.follow(store, None);
    }

    fn follow(&mut self, store: &Store, watched: Option<Watched>) {
        let Some(target) = self.target.clone() else {
            self.following = None;
            return;
        };
        let (exec, open) = (store.exec().clone(), self.open.clone());
        let reviews = store.reviews().clone();
        self.following = Some(Following::Reading(store.work().start(async move {
            let start = Instant::now();
            let said = async {
                let read = read(&exec, &target).await?;
                let open = kept_selection(&read.groups, open.as_ref());
                let mut files = reviewed(reviews.get(&read.key()), &read);
                files.extend(open);
                let patches = read.patches(&exec, files).await?;
                Ok::<_, String>((read, patches))
            };
            Found {
                said: said.await,
                took: start.elapsed(),
                watched,
            }
        })));
    }

    fn found(&mut self, store: &mut Store, found: Found) {
        match found.said {
            // The person said something about another file while git was asked.
            Ok((read, patches)) if self.comments.misses(store, &read, &patches) => {
                self.follow(store, found.watched);
                return;
            }
            Ok((read, patches)) => {
                self.problem = None;
                self.show(store, read, patches);
                self.check_added_remote(store);
                self.find_pull(store);
            }
            Err(problem) => self.problem = Some(problem),
        }
        let here = self.read.as_ref().filter(|read| read.on.is_none());
        let folder = here.map(|read| read.branch.path.clone());
        let (took, watched) = (found.took, found.watched);
        self.following = Some(Following::Resting(store.work().start(async move {
            let watched = watched.filter(|(watched, _)| Some(watched) == folder.as_ref());
            let watched = watched.or_else(|| {
                let folder = folder?;
                let watch = Watch::new(Path::new(&folder));
                Some((folder, watch))
            });
            due(watched.as_ref().and_then(|(_, watch)| watch.as_ref()), took).await;
            watched
        })));
    }

    fn show(&mut self, store: &mut Store, read: Read, mut patches: Patches) {
        let before = self.read.as_ref().map(|before| &before.branch.path);
        if before.is_some_and(|before| *before != read.branch.path) {
            self.refused = None;
        }
        self.open = kept_selection(&read.groups, self.open.as_ref());
        self.comments.follow(store, read.key(), &patches);
        self.comments.forget_seen(store, &read, &patches);
        self.read = Some(read);
        match self.open.as_ref().map(|open| patches.remove(open)) {
            Some(Some(patch)) => {
                if patch != self.patch {
                    self.picture.refresh(store);
                }
                self.loading = Some(Loading::Read(Ok(patch)));
            }
            // It was opened while git was asked.
            Some(None) => self.load(store),
            None => self.leave_patch(),
        }
    }

    /// Where the pull request of the branch on screen would be, and the name of the branch; None for one that has none,
    /// such as the main branch.
    fn pull_place(&self, store: &Store) -> Option<(GitHub, String, String)> {
        let (target, read) = (self.target.as_ref()?, self.read.as_ref()?);
        let (list, tree) = read.worktree()?;
        let name = github_name(store.remote_of(&target.place, &list.path)?)?.to_string();
        let branch = tree.branch.clone()?;
        if read.base.as_deref().map(base_name) == Some(branch.as_str()) {
            return None;
        }
        let github = GitHub {
            on: read.on.clone(),
            root: list.path.clone(),
            repositories: vec![GitHubFolder {
                path: list.path.clone(),
                name: name.clone(),
            }],
            owners: vec![],
        };
        Some((github, name, branch))
    }

    /// Asks GitHub once a minute about the branch on screen, and at once about another one.
    fn find_pull(&mut self, store: &Store) {
        let Some(key) = self.read.as_ref().map(Read::key) else {
            return;
        };
        if self.pull.0 != key {
            self.pull = (key, Asked::default());
            self.finding = None;
        }
        let Some((github, name, branch)) = self.pull_place(store) else {
            return;
        };
        if self.finding.is_none() && self.pull.1.rest().is_zero() {
            let exec = store.exec().clone();
            let find = async move { github.branch_pull(&exec, &name, &branch).await };
            self.finding = Some(store.work().start(find));
        }
    }

    /// What is next for the changes on screen: none in a repository without a remote, and until GitHub said whether the
    /// branch has a pull request.
    pub fn next(&self, store: &Store) -> Option<ChangesNext> {
        let (target, read) = (self.target.as_ref()?, self.read.as_ref()?);
        let (list, tree) = read.worktree()?;
        let remote = store.remote_of(&target.place, &list.path)?;
        let pull = &self.pull.1;
        let (pull, can_open) = match self.pull_place(store) {
            None => (None, github_name(remote).is_some()),
            Some(_) if pull.value.is_none() && pull.notice.is_empty() => return None,
            Some(_) => (pull.value.as_ref().and_then(Option::as_ref), pull.notice.is_empty()),
        };
        let has = |is: fn(GroupKind) -> bool| read.groups.iter().any(|group| is(group.kind));
        changes_next(&Changed {
            machine: &target.place.environment_id,
            folder: &tree.path,
            has_others: read.lists.len() > 1,
            branch: tree.branch.as_deref(),
            tip: &tree.head,
            base: read.base.as_deref(),
            has_changes: has(|kind| kind != GroupKind::Commits),
            has_commits: has(|kind| kind == GroupKind::Commits),
            is_unpushed: read.is_unpushed,
            can_open,
            pull,
        })
    }

    /// The session that works in the open worktree.
    pub fn worker<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        let (target, read) = (self.target.as_ref()?, self.read.as_ref()?);
        let (_, tree) = read.worktree()?;
        let trees = read.lists.iter().flat_map(|list| &list.worktrees);
        let folders: Vec<&str> = trees.map(|tree| tree.path.as_str()).collect();
        store.worker(&target.place.environment_id, &folders, &tree.path)
    }

    /// Takes the diff from the screen.
    pub fn leave_patch(&mut self) {
        self.shown = None;
        self.patch = String::new();
        self.unread = None;
        self.loading = None;
    }

    /// Opens a file. Choosing the one already open leaves its diff on screen.
    pub fn select(&mut self, store: &Store, file: Selection) {
        if self.open.as_ref() == Some(&file) {
            return;
        }
        self.open = Some(file);
        self.load(store);
        self.follow_picture(store);
    }

    /// Reads the diff of the file that was opened.
    fn load(&mut self, store: &Store) {
        let (Some(read), Some(open)) = (self.read.clone(), self.open.clone()) else {
            return;
        };
        let exec = store.exec().clone();
        self.patience = Patience::new(store.work());
        self.loading = Some(Loading::Reading(store.work().start(async move {
            let mut patches = read.patches(&exec, HashSet::from([open.clone()])).await?;
            Ok(patches.remove(&open).unwrap_or_default())
        })));
    }

    /// Reads the whole of the file on screen, for the lines that its diff leaves out.
    pub fn ask_whole(&mut self, store: &Store) {
        let (Some(read), Some(open)) = (self.read.clone(), self.shown.clone()) else {
            return;
        };
        let exec = store.exec().clone();
        let whole = store.work().start(async move { read.text(&exec, &open).await });
        self.whole = Some((self.patch.clone(), whole));
    }

    pub fn target(&self) -> Option<&Target> {
        self.target.as_ref()
    }

    /// None while git was not read yet.
    pub fn read(&self) -> Option<&Read> {
        self.read.as_ref()
    }

    /// Where a changed file is; None on a branch without a folder, and for a deleted file.
    pub fn on_disk(&self, file: &ChangedFile) -> Option<PanelFile> {
        let read = self.read.as_ref().filter(|read| read.branch.reference.is_none())?;
        (file.status != FileStatus::Deleted).then(|| PanelFile {
            path: format!("{}/{}", read.branch.path, file.path),
            on: read.on.clone(),
            ..PanelFile::default()
        })
    }

    /// Why git could not be read the last time.
    pub fn problem(&self) -> Option<&str> {
        self.problem.as_deref()
    }

    /// The file that was opened last.
    pub fn open(&self) -> Option<&Selection> {
        self.open.as_ref()
    }

    /// The file on screen.
    pub fn shown(&self) -> Option<&Selection> {
        self.shown.as_ref()
    }

    /// Its diff.
    pub fn patch(&self) -> &str {
        &self.patch
    }

    /// Whether another file takes long on its way to the screen.
    pub fn is_late(&self) -> bool {
        self.open != self.shown && self.patience.is_over()
    }

    /// Why it has no diff.
    pub fn unread(&self) -> Option<&str> {
        self.unread.as_deref()
    }

    /// The worktrees and branches that can be shown.
    pub fn options(&self) -> Vec<BranchOption> {
        let (Some(target), Some(read)) = (&self.target, &self.read) else {
            return vec![];
        };
        let mut owners = target.place.owners.clone();
        owners.extend(self.past.get(&target.place.project).into_iter().flatten().cloned());
        let lists = read.lists.iter();
        lists.flat_map(|list| repository_options(list, &owners)).collect()
    }

    /// A worktree without a branch is named after the session that worked in it, which may be archived.
    pub fn ask_owners(&mut self, store: &Store) {
        let (Some(target), Some(read)) = (&self.target, &self.read) else {
            return;
        };
        let mut worktrees = read.lists.iter().flat_map(|list| &list.worktrees);
        if worktrees.all(|worktree| worktree.branch.is_some()) {
            return;
        }
        let at = At::project(&target.place.environment_id, &target.place.project_id);
        let client = store.client().clone();
        let owners = store.work().start(async move {
            let projects = client.worktree_list(&at).await.unwrap_or_default();
            let trees = projects.into_iter().flat_map(|project| project.worktrees);
            let owners = trees.flat_map(|tree| {
                let directory = tree.path;
                tree.sessions.into_iter().map(move |session| OwnerSession {
                    session_id: session.session_id,
                    directory: directory.clone(),
                    title: session.title,
                })
            });
            owners.collect()
        });
        self.asking = Some((target.place.project.clone(), owners));
    }

    /// How many files go into a commit, and whether they are staged already. None without any, and on a branch that is
    /// not checked out.
    pub fn to_commit(&self) -> Option<(usize, bool)> {
        let read = self.read.as_ref().filter(|read| read.branch.reference.is_none())?;
        files_to_commit(&read.groups)
    }

    pub fn is_committing(&self) -> bool {
        self.committing.is_some()
    }

    /// What git said against the last commit.
    pub fn refused(&self) -> Option<&str> {
        self.refused.as_deref()
    }

    /// Commits what is staged, or everything when nothing is.
    pub fn commit(&mut self, store: &Store, message: &str) {
        let (Some(read), Some((_, staged))) = (&self.read, self.to_commit()) else {
            return;
        };
        if self.committing.is_some() || message.trim().is_empty() {
            return;
        }
        // Git refuses to commit files with conflicts, and names them. Staging them would say that they are solved.
        let mut files = read.groups.iter().flat_map(|group| &group.files);
        let all = !staged && !files.any(|file| file.status == FileStatus::Conflicted);
        let (on, folder) = (read.on.clone(), read.branch.path.clone());
        let (exec, message) = (store.exec().clone(), message.to_string());
        self.refused = None;
        self.committing = Some(store.work().start(async move {
            commit(&exec, on.as_deref(), &folder, all, message.trim()).await?;
            Ok(message)
        }));
    }
}

/// Makes the commit, or tells what git says against it.
async fn commit(exec: &Exec, on: Option<&str>, folder: &str, all: bool, message: &str) -> Result<(), String> {
    let run = |argv: &[&str]| {
        let mut command = Command::new(on, Some(folder), argv);
        command.limit = LIMIT;
        exec.run(command)
    };
    let message = format!("--message={message}");
    let steps = [
        all.then_some(vec!["git", "add", "--all"]),
        Some(vec!["git", "commit", &message]),
    ];
    for argv in steps.into_iter().flatten() {
        let output = run(&argv).await?;
        if !output.ok() {
            if all {
                // Nothing was staged before, so the next try takes every change again, also what was repaired for it.
                run(&["git", "reset", "--quiet", "--", "."]).await.ok();
            }
            let said = output.text();
            return Err(match output.stderr.trim().is_empty() {
                true => said,
                false => output.stderr,
            });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::exec::Output;

    #[tokio::test]
    async fn a_commit_of_everything_that_git_refuses_leaves_nothing_staged() {
        let asked = Arc::new(Mutex::new(vec![]));
        let ran = asked.clone();
        let exec = Exec::fake(move |command| {
            ran.lock().unwrap().push(command.argv[1..].join(" "));
            let refuses = command.argv[1] == "commit";
            Output {
                code: Some(i32::from(refuses)),
                stderr: if refuses {
                    "lint: 2 problems".into()
                } else {
                    String::new()
                },
                ..Output::default()
            }
        });
        let said = commit(&exec, None, "/work", true, "Cut the film").await;
        assert_eq!(said, Err("lint: 2 problems".into()));
        let said = commit(&exec, None, "/work", false, "Cut the film").await;
        assert_eq!(said, Err("lint: 2 problems".into()));
        let commit = "commit --message=Cut the film";
        let all = ["add --all", commit, "reset --quiet -- ."];
        assert_eq!(*asked.lock().unwrap(), [&all[..], &[commit]].concat());
    }
}

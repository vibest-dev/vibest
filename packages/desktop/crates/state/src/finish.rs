//! From a change to a merged pull request: what is next for the changes in a worktree and for a pull request, and the
//! words for the agent that does it.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;
use vibest_api::types::{AutomationInfo, AutomationStatus};

use crate::pulls::{
    CheckState, GitHubState, NO_ANSWER, Nodes, Progress, PullDetail, PullState, gh_failed, github_pull, pull_state,
    reply, repository_query,
};
use crate::start::pull_task;

/// What an agent does for the person, on a click.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Errand {
    pub label: &'static str,
    /// The worktree or the pull request it is for, which stays the same while the agent works.
    pub about: String,
    /// The branch it is on; None without one, and for one that is in a fork.
    pub branch: Option<String>,
    /// What the agent that works there is told.
    pub words: String,
    /// What a new one is told, which has to find the place first, and the name of its tab.
    pub task: String,
    pub name: String,
}

/// The newest pull request of a branch.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BranchPull {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: PullState,
    /// The last commit GitHub has of it.
    pub tip: String,
}

impl BranchPull {
    fn is_open(&self) -> bool {
        matches!(self.state, PullState::Open | PullState::Draft)
    }
}

/// Asks for the newest pull requests of a branch. Those of a fork can have the same name.
pub fn branch_query(repository: &str, branch: &str) -> String {
    let fields = format!(
        "pullRequests(headRefName: {}, first: 10, orderBy: {{field: CREATED_AT, direction: DESC}}) \
         {{ nodes {{ number title url state isDraft headRefOid isCrossRepository }} }}",
        Value::from(branch)
    );
    format!("query {{ {} }}", repository_query(repository, 0, &fields))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BranchReply {
    number: u64,
    #[serde(default)]
    title: String,
    url: String,
    state: GitHubState,
    is_draft: bool,
    head_ref_oid: String,
    is_cross_repository: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BranchRepository {
    pull_requests: Nodes<BranchReply>,
}

/// The reply to `branch_query`; None for a branch without a pull request.
pub fn branch_pull(json: &str) -> Result<Option<BranchPull>, String> {
    let mut data: BTreeMap<String, BranchRepository> = reply(json)?;
    let pulls = data
        .remove("r0")
        .into_iter()
        .flat_map(|found| found.pull_requests.nodes)
        .filter(|pull| !pull.is_cross_repository);
    let pull = |pull: BranchReply| BranchPull {
        number: pull.number,
        title: pull.title,
        url: pull.url,
        state: pull_state(pull.state, pull.is_draft),
        tip: pull.head_ref_oid,
    };
    Ok(pulls.map(pull).next())
}

/// The name of the branch that commits are compared with, as it is called in the repository.
pub fn base_name(base: &str) -> &str {
    base.strip_prefix("origin/").unwrap_or(base)
}

/// What git and GitHub say of a worktree whose repository has a remote.
#[derive(Clone, Copy, Debug)]
pub struct Changed<'a> {
    /// The environment it is in.
    pub machine: &'a str,
    pub folder: &'a str,
    /// The project has other repositories beside this one.
    pub has_others: bool,
    /// None for a commit without a branch.
    pub branch: Option<&'a str>,
    /// Its last commit.
    pub tip: &'a str,
    /// What its commits are compared with.
    pub base: Option<&'a str>,
    /// Something is not committed.
    pub has_changes: bool,
    /// It has commits that its base does not have.
    pub has_commits: bool,
    /// It has commits that no remote has.
    pub is_unpushed: bool,
    /// The person can open pull requests: it is on GitHub, which answers them.
    pub can_open: bool,
    pub pull: Option<&'a BranchPull>,
}

/// What is next for the changes in a worktree.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChangesNext {
    Ask(Errand),
    /// They are all in this pull request.
    Show(BranchPull),
}

const COMMIT_PUSH_OPEN: &str = "Commit, push and open a pull request";
const COMMIT_PUSH: &str = "Commit and push";
const PUSH_OPEN: &str = "Push and open a pull request";
const PUSH: &str = "Push";

pub fn changes_next(changed: &Changed) -> Option<ChangesNext> {
    let open = changed.pull.filter(|pull| pull.is_open());
    // A pull request that was merged or closed has all of it.
    let is_over = changed.pull.is_some_and(|pull| pull.tip == changed.tip);
    let opens = changed.can_open && open.is_none();
    let label = match (changed.has_changes, opens) {
        (true, true) => COMMIT_PUSH_OPEN,
        (true, false) => COMMIT_PUSH,
        (false, true) if changed.has_commits && !is_over => PUSH_OPEN,
        (false, false) if changed.is_unpushed => PUSH,
        (false, _) => return open.cloned().map(ChangesNext::Show),
    };
    // A pull request needs a branch of its own.
    let has_own = changed
        .branch
        .is_some_and(|branch| changed.base.map(base_name) != Some(branch));
    let words = match label {
        COMMIT_PUSH_OPEN if !has_own => "Commit on a new branch, push it and open a pull request",
        PUSH_OPEN if !has_own => "Put the commits on a new branch, push it and open a pull request",
        label => label,
    };
    let folder = changed.folder;
    let last = folder.trim_end_matches('/').rsplit('/').next().unwrap_or(folder);
    // One agent can work in all of them.
    let words = match changed.has_others {
        true => format!("{words} in {last}."),
        false => format!("{words}."),
    };
    let place = match changed.branch {
        Some(branch) => format!("{folder}, on the branch {branch}"),
        None => folder.into(),
    };
    Some(ChangesNext::Ask(Errand {
        label,
        about: format!("{} {folder}", changed.machine),
        branch: changed.branch.map(String::from),
        task: format!("{words}\nThe changes are in {place}.\n"),
        words,
        name: changed.branch.unwrap_or(last).into(),
    }))
}

/// What the person tells GitHub, on a click.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Act {
    pub label: &'static str,
    /// The label while GitHub does it, and the title when it does not.
    pub doing: &'static str,
    pub failed: &'static str,
    /// What is asked before: the question, and what happens then.
    pub question: Option<(String, String)>,
    pub mutation: String,
}

/// What is next for a pull request.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PullNext {
    Do(Act),
    Ask(Errand),
    /// Nothing, and why.
    Wait(&'static str),
}

/// GitHub looks whether a pull request can be merged only when somebody asks, and has the answer a little later.
pub const LOOKS: &str = "GitHub looks whether it can be merged…";

/// Asks for what `pull_next` needs beside the page of the pull request.
pub fn next_query(repository: &str, number: u64) -> String {
    let fields = format!(
        "viewerPermission squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed \
         pullRequest(number: {number}) {{ id headRefOid isCrossRepository mergeable mergeStateStatus reviewDecision }}"
    );
    format!("query {{ {} }}", repository_query(repository, 0, &fields))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NextPull {
    id: String,
    head_ref_oid: String,
    is_cross_repository: bool,
    mergeable: String,
    merge_state_status: String,
    review_decision: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NextRepository {
    viewer_permission: Option<String>,
    squash_merge_allowed: bool,
    merge_commit_allowed: bool,
    rebase_merge_allowed: bool,
    pull_request: NextPull,
}

impl NextRepository {
    /// How GitHub calls the first way that the repository allows, and what becomes of the commits.
    fn way(&self) -> Option<(&'static str, &'static str)> {
        let can_write = ["ADMIN", "MAINTAIN", "WRITE"].map(Some);
        if !can_write.contains(&self.viewer_permission.as_deref()) {
            return None;
        }
        let ways = [
            (self.squash_merge_allowed, "SQUASH", "as one commit"),
            (self.merge_commit_allowed, "MERGE", "with a merge commit"),
            (self.rebase_merge_allowed, "REBASE", "with each of its commits"),
        ];
        let way = ways.into_iter().find(|(is_allowed, ..)| *is_allowed);
        way.map(|(_, name, commits)| (name, commits))
    }
}

/// Whether the reply to `next_query` says this pull request comes from a fork repository.
pub fn pull_is_fork(json: &str) -> Option<bool> {
    let mut data: BTreeMap<String, NextRepository> = reply(json).ok()?;
    Some(data.remove("r0")?.pull_request.is_cross_repository)
}

/// The reply to `next_query` for this pull request; None when it is merged or closed.
pub fn pull_next(json: &str, pull: &PullDetail) -> Result<Option<PullNext>, String> {
    let mut data: BTreeMap<String, NextRepository> = reply(json)?;
    let repository = data.remove("r0").ok_or("Pull request not found")?;
    let now = &repository.pull_request;
    if matches!(pull.state, PullState::Merged | PullState::Closed) {
        return Ok(None);
    }
    let errand = |label, words| PullNext::Ask(errand(pull, now, label, words));
    let in_state = |state| pull.checks.iter().filter(move |check| check.state == state);
    let failing: Vec<&str> = in_state(CheckState::Fail).map(|check| check.name.as_str()).collect();
    // The page came with another reply. One before or after a push says nothing about the merge of what is shown.
    let is_shown = pull.commits.len() < pull.commit_count
        || pull
            .commits
            .last()
            .is_none_or(|last| now.head_ref_oid.starts_with(&last.oid));
    // GitHub runs no checks on a pull request with conflicts, so they come first.
    Ok(Some(if now.mergeable == "CONFLICTING" {
        let words = format!("Resolve the conflicts with {} of {}", pull.base, pull.url);
        errand("Resolve the conflicts", words)
    } else if !failing.is_empty() {
        let words = format!("Fix the failing checks ({}) of {}", failing.join(", "), pull.url);
        errand("Fix the failing checks", words)
    } else if pull.state == PullState::Draft {
        PullNext::Do(ready(&now.id))
    } else if in_state(CheckState::Pending).next().is_some() {
        PullNext::Wait(Progress::ChecksRunning.label())
    } else {
        match (now.merge_state_status.as_str(), now.review_decision.as_deref()) {
            _ if !is_shown => PullNext::Wait(LOOKS),
            ("CLEAN" | "HAS_HOOKS" | "UNSTABLE", _) => match repository.way() {
                Some(way) => PullNext::Do(merge(now, pull, way)),
                None => PullNext::Wait("Can be merged"),
            },
            ("UNKNOWN", _) => PullNext::Wait(LOOKS),
            ("BEHIND", _) => PullNext::Wait("Behind its base branch"),
            (_, Some("CHANGES_REQUESTED")) => {
                errand("Address the review", format!("Address the review of {}", pull.url))
            }
            (_, Some("REVIEW_REQUIRED")) => PullNext::Wait(Progress::NotReviewed.label()),
            _ => PullNext::Wait("Blocked by a rule of the repository"),
        }
    }))
}

fn errand(pull: &PullDetail, now: &NextPull, label: &'static str, words: String) -> Errand {
    Errand {
        label,
        about: pull.url.clone(),
        branch: (!now.is_cross_repository).then(|| pull.head.clone()),
        task: format!("{}{words}\n", pull_task(pull.number, &pull.title, &pull.head)),
        words,
        name: format!("#{} {}", pull.number, pull.title),
    }
}

/// The name of the automation by which an agent follows a pull request.
fn follows(url: &str) -> Option<String> {
    let pull = github_pull(url)?;
    Some(format!("Follow {}#{}", pull.repository, pull.number))
}

/// Has an agent follow an open pull request, by the reply to `next_query`; None when it is merged or closed.
pub fn pull_follow(json: &str, pull: &PullDetail) -> Option<Errand> {
    if !matches!(pull.state, PullState::Open | PullState::Draft) {
        return None;
    }
    let mut data: BTreeMap<String, NextRepository> = reply(json).ok()?;
    let now = data.remove("r0")?.pull_request;
    let (url, name) = (&pull.url, follows(&pull.url)?);
    let words = format!(
        "Follow {url} until it is merged or closed: have a vibest automation named \"{name}\" watch its checks, \
         conflicts and reviews, repair what you can and tell me what you cannot."
    );
    Some(Errand {
        // Another errand about the same pull request can be under way beside it.
        about: format!("{url} until merged"),
        ..errand(pull, &now, "Follow until merged", words)
    })
}

/// Whether an agent follows this pull request.
pub fn is_followed<'a>(url: &str, automations: impl IntoIterator<Item = &'a AutomationInfo>) -> bool {
    let name = follows(url);
    let mut active = automations
        .into_iter()
        .filter(|each| each.status == AutomationStatus::Active);
    name.is_some_and(|name| active.any(|each| *each.name == name))
}

fn ready(id: &str) -> Act {
    let input = format!("{{pullRequestId: {}}}", Value::from(id));
    Act {
        label: "Ready for review",
        doing: "Marking as ready…",
        failed: "Couldn't mark it as ready",
        question: None,
        mutation: format!("mutation {{ markPullRequestReadyForReview(input: {input}) {{ clientMutationId }} }}"),
    }
}

fn merge(now: &NextPull, pull: &PullDetail, (way, commits): (&str, &str)) -> Act {
    let (id, tip) = (Value::from(now.id.as_str()), Value::from(now.head_ref_oid.as_str()));
    // Only what the person was asked about: not a commit that came since.
    let input = format!("{{pullRequestId: {id}, mergeMethod: {way}, expectedHeadOid: {tip}}}");
    let words = format!("{} goes into {} {commits}.", pull.title, pull.base);
    Act {
        label: "Merge",
        doing: "Merging…",
        failed: "Couldn't merge",
        question: Some((format!("Merge #{}?", pull.number), words)),
        mutation: format!("mutation {{ mergePullRequest(input: {input}) {{ clientMutationId }} }}"),
    }
}

/// Why GitHub did not do what `gh` asked for, in its own words when it answered.
pub fn gh_refused(code: i32, stderr: &str, machine: Option<&str>) -> String {
    let what_to_do = gh_failed(code, stderr, machine);
    match stderr.trim().strip_prefix("gh: ") {
        Some(why) if what_to_do == NO_ANSWER => why.into(),
        _ => what_to_do,
    }
}

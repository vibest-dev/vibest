//! From apps/vibest-desktop/crates/app/src/ui/panel/pulls/github.rs.
//!
//! Asks GitHub about the pull requests of a project, with `gh` where the project is.

use vibest_state::finish::{
    BranchPull, Errand, PullNext, branch_pull, branch_query, gh_refused, next_query, pull_follow, pull_is_fork,
    pull_next,
};
use vibest_state::pulls::{
    Connection, GitHubFolder, GitHubRepository, Loaded, PullDetail, PullRow, detail_query, gh_failed, gh_not_started,
    list_query, pull_detail, pull_rows,
};
use vibest_state::worktrees::{OwnerSession, Worktree, parse_worktrees};

use crate::exec::{Command, Exec, NO_CORE, Output};

const UNREADABLE: &str = "Unable to read pull requests";

/// The project on GitHub, and where `gh` runs for it.
#[derive(Clone, PartialEq)]
pub struct GitHub {
    pub on: Option<String>,
    /// The folder of the project.
    pub root: String,
    pub repositories: Vec<GitHubFolder>,
    pub owners: Vec<OwnerSession>,
}

/// A pull request as it is now.
pub struct PullNow {
    pub detail: PullDetail,
    pub is_fork: bool,
    pub next: Option<PullNext>,
    pub follow: Option<Errand>,
    /// Those of its repository.
    pub worktrees: Vec<Worktree>,
}

type Why = fn(i32, &str, Option<&str>) -> String;

impl GitHub {
    async fn gh(&self, exec: &Exec, args: &[&str]) -> Result<Output, String> {
        self.run(exec, args, gh_failed).await
    }

    async fn run(&self, exec: &Exec, args: &[&str], why: Why) -> Result<Output, String> {
        let on = self.on.as_deref();
        let argv = [["gh", "api", "--hostname", "github.com"].as_slice(), args].concat();
        let output = exec.run(Command::new(on, Some(&self.root), &argv)).await;
        match output {
            Ok(output) if output.ok() => Ok(output),
            Ok(output) => Err(why(output.code.unwrap_or(1), &output.stderr, on)),
            Err(error) if error == NO_CORE => Err(error),
            Err(error) => Err(gh_not_started(&error, on)),
        }
    }

    async fn graphql(&self, exec: &Exec, query: &str) -> Result<String, String> {
        let query = format!("query={query}");
        Ok(self.gh(exec, &["graphql", "-f", &query]).await?.text())
    }

    async fn worktrees(&self, exec: &Exec, repository: &str) -> Vec<Worktree> {
        let trees = exec
            .git(self.on.as_deref(), repository, &["worktree", "list", "--porcelain"])
            .await;
        parse_worktrees(&trees.unwrap_or_default())
    }

    /// The repositories with their worktrees, which say who works on a pull request.
    pub async fn checked_out(&self, exec: &Exec) -> Vec<GitHubRepository> {
        let mut repositories = vec![];
        for GitHubFolder { path, name } in &self.repositories {
            repositories.push(GitHubRepository {
                name: name.clone(),
                worktrees: self.worktrees(exec, path).await,
            });
        }
        repositories
    }

    /// The newest pull requests of one connection, and how many it has.
    pub async fn list(
        &self,
        exec: &Exec,
        of: Connection,
        repositories: &[GitHubRepository],
    ) -> Result<(Vec<PullRow>, Loaded), String> {
        let names: Vec<String> = self.repositories.iter().map(|folder| folder.name.clone()).collect();
        let reply = self.graphql(exec, &list_query(&names, of)).await?;
        pull_rows(&reply, repositories, &self.owners).map_err(|_| UNREADABLE.into())
    }

    pub async fn pull(&self, exec: &Exec, repository: &str, number: u64) -> Result<PullNow, String> {
        let mut folders = self.repositories.iter();
        let folder = folders.find(|folder| folder.name.eq_ignore_ascii_case(repository));
        let (detail, next) = (detail_query(repository, number), next_query(repository, number));
        let (detail, next, worktrees) = tokio::join!(self.graphql(exec, &detail), self.graphql(exec, &next), async {
            match folder {
                Some(folder) => self.worktrees(exec, &folder.path).await,
                None => vec![],
            }
        });
        let detail = pull_detail(&detail?).map_err(|_| UNREADABLE)?;
        // The page shows also when GitHub does not say this.
        let is_fork = next
            .as_ref()
            .ok()
            .and_then(|reply| pull_is_fork(reply))
            .unwrap_or(false);
        let follow = next.as_ref().ok().and_then(|reply| pull_follow(reply, &detail));
        let next = next.and_then(|reply| pull_next(&reply, &detail)).unwrap_or_default();
        Ok(PullNow {
            detail,
            is_fork,
            next,
            follow,
            worktrees,
        })
    }

    /// The newest pull request of a branch; None without any.
    pub async fn branch_pull(&self, exec: &Exec, repository: &str, branch: &str) -> Result<Option<BranchPull>, String> {
        let reply = self.graphql(exec, &branch_query(repository, branch)).await?;
        branch_pull(&reply).map_err(|_| UNREADABLE.into())
    }

    /// Has GitHub change something, or says why it did not.
    pub async fn act(&self, exec: &Exec, mutation: &str) -> Result<(), String> {
        let query = format!("query={mutation}");
        self.run(exec, &["graphql", "-f", &query], gh_refused).await.map(drop)
    }

    /// The diff of all files. None without any text, and for one that is too large for GitHub.
    pub async fn diff(&self, exec: &Exec, repository: &str, number: u64) -> Result<Option<String>, String> {
        let path = format!("repos/{repository}/pulls/{number}");
        let accept = "Accept: application/vnd.github.v3.diff";
        match self.run(exec, &["-H", accept, &path], gh_refused).await {
            Ok(diff) => Ok(Some(diff.text()).filter(|diff| diff.contains("diff --git "))),
            Err(why) if why.ends_with("(HTTP 406)") => Ok(None),
            Err(why) => Err(why),
        }
    }
}

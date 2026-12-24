//! From apps/vibest-desktop/crates/app/src/ui/panel/pulls/github.rs.
//!
//! Asks GitHub about the pull requests of a project, with `gh` where the project is.

use vibest_state::pulls::{
    GitHubFolder, GitHubRepository, PullDetail, PullList, detail_query, gh_failed, gh_not_started, list_query,
    pull_detail, pull_rows,
};
use vibest_state::worktrees::{OwnerSession, parse_worktrees};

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

impl GitHub {
    async fn gh(&self, exec: &Exec, args: &[&str]) -> Result<Output, String> {
        let on = self.on.as_deref();
        let argv = [["gh", "api", "--hostname", "github.com"].as_slice(), args].concat();
        let output = exec.run(Command::new(on, Some(&self.root), &argv)).await;
        match output {
            Ok(output) if output.ok() => Ok(output),
            Ok(output) => Err(gh_failed(output.code.unwrap_or(1), &output.stderr, on)),
            Err(error) if error == NO_CORE => Err(error),
            Err(error) => Err(gh_not_started(&error, on)),
        }
    }

    async fn graphql(&self, exec: &Exec, query: &str) -> Result<String, String> {
        let query = format!("query={query}");
        Ok(self.gh(exec, &["graphql", "-f", &query]).await?.text())
    }

    pub async fn list(&self, exec: &Exec) -> Result<PullList, String> {
        let mut repositories = vec![];
        for GitHubFolder { path, name } in &self.repositories {
            let trees = exec
                .git(self.on.as_deref(), path, &["worktree", "list", "--porcelain"])
                .await;
            repositories.push(GitHubRepository {
                name: name.clone(),
                worktrees: parse_worktrees(&trees.unwrap_or_default()),
            });
        }
        let names: Vec<String> = self.repositories.iter().map(|folder| folder.name.clone()).collect();
        let reply = self.graphql(exec, &list_query(&names)).await?;
        pull_rows(&reply, &repositories, &self.owners).map_err(|_| UNREADABLE.into())
    }

    pub async fn detail(&self, exec: &Exec, repository: &str, number: u64) -> Result<PullDetail, String> {
        let reply = self.graphql(exec, &detail_query(repository, number)).await?;
        pull_detail(&reply).map_err(|_| UNREADABLE.into())
    }

    /// The diff of all files. GitHub refuses one that is too large.
    pub async fn diff(&self, exec: &Exec, repository: &str, number: u64) -> Result<String, String> {
        let path = format!("repos/{repository}/pulls/{number}");
        let accept = "Accept: application/vnd.github.v3.diff";
        Ok(self.gh(exec, &["-H", accept, &path]).await?.text())
    }
}

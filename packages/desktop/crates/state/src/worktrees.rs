//! worktrees.ts: the worktrees of a repository, the session that works in each, and the place the panel reads.

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::groups::{ProjectGroup, ProjectMember, active_project_member};
use crate::model::{EnvironmentPlace, Session};
use crate::project_page::StartPlace;
use crate::pulls::{GitHubFolder, github_repositories};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Worktree {
    pub path: String,
    /// None for a commit without a branch.
    pub branch: Option<String>,
    pub head: String,
}

/// A session and the folder it works in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerSession {
    pub session_id: String,
    pub directory: String,
    pub title: String,
}

pub fn trimmed(path: &str) -> &str {
    match path.trim_end_matches('/') {
        "" => path,
        trimmed => trimmed,
    }
}

/// A session owns the worktree it works in; one in a folder of several repositories owns the worktree of each.
pub fn owns_worktree(directory: &str, worktree: &str) -> bool {
    let (directory, worktree) = (trimmed(directory), trimmed(worktree));
    directory == worktree
        || worktree
            .rsplit_once('/')
            .is_some_and(|(parent, _)| directory == if parent.is_empty() { "/" } else { parent })
}

pub fn sole_title<'a>(owners: &'a [OwnerSession], worktree: &str) -> Option<&'a str> {
    let mut owners = owners.iter().filter(|owner| owns_worktree(&owner.directory, worktree));
    let first = owners.next()?;
    (!first.title.is_empty() && owners.all(|owner| owner.session_id == first.session_id))
        .then_some(first.title.as_str())
}

/// The one of these folders that another is in; the innermost, as one may be in another.
pub fn holding<'a>(folders: impl IntoIterator<Item = &'a str>, folder: &str) -> Option<&'a str> {
    let holds = |each: &&str| Path::new(folder).starts_with(each);
    folders.into_iter().filter(holds).max_by_key(|each| each.len())
}

/// The worktrees of `git worktree list --porcelain` whose folder is there.
pub fn parse_worktrees(porcelain: &str) -> Vec<Worktree> {
    let worktree = |block: &str| {
        let field = |name: &str| {
            block
                .lines()
                .find_map(|line| line.strip_prefix(name)?.strip_prefix(' '))
                .map(String::from)
        };
        if block.lines().any(|line| line == "bare" || line.starts_with("prunable")) {
            return None;
        }
        Some(Worktree {
            path: field("worktree")?,
            branch: field("branch").map(|branch| branch.replacen("refs/heads/", "", 1)),
            head: field("HEAD").unwrap_or_default(),
        })
    };
    porcelain.split("\n\n").filter_map(worktree).collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Repository {
    pub path: String,
    /// Its name, when the project has several.
    pub label: Option<String>,
}

pub fn repositories_of<'a>(paths: impl IntoIterator<Item = &'a str>) -> Vec<Repository> {
    let paths: Vec<&str> = paths.into_iter().collect();
    let label = |path: &str| trimmed(path).rsplit('/').next().unwrap_or(path).to_string();
    paths
        .iter()
        .map(|path| Repository {
            path: path.to_string(),
            label: (paths.len() > 1).then(|| label(path)),
        })
        .collect()
}

/// The folder whose changes, files and pull requests the panel shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub project_id: String,
    pub environment_id: String,
    /// The same for every folder of the project on this machine.
    pub project: String,
    pub key: String,
    pub repositories: Vec<Repository>,
    /// The hc machine; None for this one.
    pub on: Option<String>,
    /// The folder of the shown session.
    pub wanted: String,
    pub owners: Vec<OwnerSession>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectPlace<'a> {
    pub place: Place,
    pub session: Option<&'a Session>,
    /// The folder of the project.
    pub root: String,
    pub github: Vec<GitHubFolder>,
}

/// It is another machine, and one whose files cannot be read.
pub fn out_of_reach(place: &EnvironmentPlace) -> bool {
    place.label.is_some() && place.machine.is_none()
}

/// The place of the chosen project: of its focused session, else of `top`, else of its start page. None for a machine
/// whose files cannot be read.
pub fn place_in<'a>(
    group: &'a ProjectGroup,
    top: Option<&'a Session>,
    focus: Option<(&ProjectGroup, &'a Session)>,
    page: Option<&StartPlace>,
) -> Option<ProjectPlace<'a>> {
    let session = match focus {
        Some((focused, session)) if focused.key == group.key => Some(session),
        _ => top,
    };
    let on_page = |member: &&ProjectMember, page: &StartPlace| {
        member.place.environment_id == page.environment_id && member.project.id() == page.project_id
    };
    let member = match page {
        Some(page) => group.members.iter().find(|member| on_page(member, page)),
        None => active_project_member(group, session),
    }?;
    if out_of_reach(&member.place) {
        return None;
    }
    let on = member.place.machine.clone();
    let environment_id = member.place.environment_id.as_str();
    let info = &member.project.project;
    let root = &info.directory;
    let wanted = session.map_or(root, |s| &s.session.directory);
    let project = json!([environment_id, root, on]).to_string();
    let owners = group
        .sessions
        .iter()
        .filter(|s| s.environment_id() == environment_id && s.session.project_id.as_str() == member.project.id())
        .map(|s| OwnerSession {
            session_id: s.session.session_id.as_str().into(),
            directory: s.session.directory.clone(),
            title: s.session.title.clone(),
        });
    Some(ProjectPlace {
        session,
        root: root.clone(),
        github: github_repositories(&info.repositories),
        place: Place {
            project_id: member.project.id().into(),
            environment_id: environment_id.into(),
            key: json!([project, wanted]).to_string(),
            project,
            repositories: repositories_of(info.repositories.iter().map(|r| r.path.as_str())),
            on,
            wanted: wanted.clone(),
            owners: owners.collect(),
        },
    })
}

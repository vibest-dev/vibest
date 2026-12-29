//! Files, by their path in a session's worktree, a project's repository or a project's vibest folder; folders of a
//! computer; and the worktrees.

use bytes::Bytes;
use http_body_util::BodyExt;
use hyper::Method;

use super::{Client, Error, Target, encode};
pub use crate::types::{DirectoryEntry, DirectoryPage};
use crate::types::{FileEntry, WorktreePageDataItem};

/// Where a path starts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Location {
    /// The worktree of a session.
    Session(String),
    /// The repository of a project.
    Project(String),
    /// The vibest folder of a project: notes.md, artifacts/ and the like.
    Folder(String),
}

impl Location {
    /// `location[session]=ses_…`, its name percent-encoded.
    fn query(&self) -> (&'static str, &str) {
        match self {
            Location::Session(id) => ("location%5Bsession%5D", id),
            Location::Project(id) => ("location%5Bproject%5D", id),
            Location::Folder(id) => ("location%5Bfolder%5D", id),
        }
    }
}

impl Client {
    /// The bytes of a file. `path` has no leading slash.
    pub async fn fs_read(&self, target: &Target, location: &Location, path: &str) -> Result<Bytes, Error> {
        let (kind, id) = location.query();
        let path = format!("/api/fs/read?{kind}={}&path={}", encode(id), encode(path));
        let body = self.send(Method::GET, path, target, None).await?;
        Ok(body.collect().await?.to_bytes())
    }

    /// The worktrees of the project of `target`, each with the sessions that worked in it, the archived ones too.
    pub async fn worktree_list(&self, target: &Target) -> Result<Vec<WorktreePageDataItem>, Error> {
        self.list("/api/worktree", &[], target).await
    }

    /// Every file and folder whose path contains `query`, by path; an empty query finds all.
    pub async fn fs_find(&self, target: &Target, location: &Location, query: &str) -> Result<Vec<FileEntry>, Error> {
        self.list("/api/fs/find", &[location.query(), ("query", query)], target)
            .await
    }

    /// The folders inside `directory` (or the computer's home folder when `None`).
    pub async fn fs_directory(&self, target: &Target, directory: Option<&str>) -> Result<DirectoryPage, Error> {
        let path = match directory {
            Some(dir) => format!("/api/fs/directory?directory={}", encode(dir)),
            None => "/api/fs/directory".into(),
        };
        self.get(path, target).await
    }
}

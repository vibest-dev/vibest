//! Projects.

use super::{Client, Error, Target, encode};
use crate::types::{ProjectAddInput, ProjectArchiveInput, ProjectArchived, ProjectFolder, ProjectInfo};

impl Client {
    pub async fn project_list(&self, target: &Target) -> Result<Vec<ProjectInfo>, Error> {
        self.list("/api/project", &[], target).await
    }

    /// Where the vibest folder of the target's project is, and what is in it.
    pub async fn project_current(&self, target: &Target) -> Result<ProjectFolder, Error> {
        self.get("/api/project/current".into(), target).await
    }

    /// Makes a folder of the target's machine a project, or answers the project it already is.
    pub async fn project_add(&self, target: &Target, input: &ProjectAddInput) -> Result<ProjectInfo, Error> {
        self.post("/api/project/location".into(), target, Some(input)).await
    }

    /// Refused with `ProjectArchiveRefused` while sessions run, unless the input forces it.
    pub async fn project_archive(
        &self,
        target: &Target,
        project_id: &str,
        input: &ProjectArchiveInput,
    ) -> Result<ProjectArchived, Error> {
        self.post(
            format!("/api/project/{}/archive", encode(project_id)),
            target,
            Some(input),
        )
        .await
    }
}

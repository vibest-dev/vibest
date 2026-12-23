//! Projects.

use super::{Client, Error, Target, page};
use crate::types::ProjectPage;

impl Client {
    pub async fn project_list(&self, target: &Target, cursor: Option<&str>) -> Result<ProjectPage, Error> {
        self.get(page("/api/project", &[], cursor), target).await
    }
}

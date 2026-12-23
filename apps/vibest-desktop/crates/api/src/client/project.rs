//! Projects.

use super::{Client, Error, Target};
use crate::types::ProjectInfo;

impl Client {
    pub async fn project_list(&self, target: &Target) -> Result<Vec<ProjectInfo>, Error> {
        self.list("/api/project", &[], target).await
    }
}

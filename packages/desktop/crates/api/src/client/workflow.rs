//! Workflow runs.

use super::{Client, Error, Target, encode};
use crate::types::WorkflowRun;

impl Client {
    /// The runs that a session started, the newest first, without their outputs.
    pub async fn workflow_list(&self, target: &Target, session_id: &str) -> Result<Vec<WorkflowRun>, Error> {
        self.list("/api/experimental/workflow", &[("sessionId", session_id)], target)
            .await
    }

    pub async fn workflow_get(&self, target: &Target, run_id: &str) -> Result<WorkflowRun, Error> {
        self.get(format!("/api/experimental/workflow/{}", encode(run_id)), target)
            .await
    }

    pub async fn workflow_stop(&self, target: &Target, run_id: &str) -> Result<WorkflowRun, Error> {
        let path = format!("/api/experimental/workflow/{}/stop", encode(run_id));
        self.post(path, target, None::<&()>).await
    }
}

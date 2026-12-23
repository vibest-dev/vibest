//! This vibestd, the environments it reaches, and the harnesses of one.

use super::{Client, Error, Target};
use crate::types::{EnvironmentPage, HarnessPage, ServerInfo};

impl Client {
    pub async fn server_ping(&self) -> Result<ServerInfo, Error> {
        self.get("/api/server/ping".into(), &Target::default()).await
    }

    pub async fn environment_list(&self) -> Result<EnvironmentPage, Error> {
        self.get("/api/environment".into(), &Target::default()).await
    }

    pub async fn harness_list(&self, target: &Target) -> Result<HarnessPage, Error> {
        self.get("/api/harness".into(), target).await
    }
}

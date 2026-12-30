//! This vibestd, the environments it reaches, and the harnesses of one.

use hyper::Method;

use super::{Client, Error, Target, encode};
use crate::types::{
    DevicePage, DeviceRemoved, EnvironmentAddInput, EnvironmentAdded, EnvironmentInfo, EnvironmentInvited,
    EnvironmentPage, HarnessInfo, HarnessModelPage, HarnessPage, ServerInfo, UsagePage,
};

impl Client {
    pub async fn server_ping(&self) -> Result<ServerInfo, Error> {
        self.get("/api/server/ping".into(), &Target::default()).await
    }

    pub async fn environment_list(&self) -> Result<EnvironmentPage, Error> {
        self.get("/api/environment".into(), &Target::default()).await
    }

    pub async fn environment_add(&self, input: &EnvironmentAddInput) -> Result<EnvironmentAdded, Error> {
        self.post("/api/environment".into(), &Target::default(), Some(input))
            .await
    }

    pub async fn environment_invite(&self) -> Result<EnvironmentInvited, Error> {
        self.post("/api/environment/invite".into(), &Target::default(), None::<&()>)
            .await
    }

    pub async fn device_list(&self) -> Result<DevicePage, Error> {
        self.get("/api/device".into(), &Target::default()).await
    }

    pub async fn device_remove(&self, device_id: &str) -> Result<DeviceRemoved, Error> {
        self.json(
            Method::DELETE,
            format!("/api/device/{}", encode(device_id)),
            &Target::default(),
            None,
        )
        .await
    }

    /// Tries the connection now, and answers with how it went.
    pub async fn environment_connect(&self, environment_id: &str) -> Result<EnvironmentInfo, Error> {
        self.post(
            format!("/api/environment/{}/connect", encode(environment_id)),
            &Target::default(),
            None::<&()>,
        )
        .await
    }

    pub async fn environment_remove(&self, environment_id: &str) -> Result<(), Error> {
        self.send(
            Method::DELETE,
            format!("/api/environment/{}", encode(environment_id)),
            &Target::default(),
            None,
        )
        .await?;
        Ok(())
    }

    pub async fn harness_list(&self, target: &Target) -> Result<HarnessPage, Error> {
        self.get("/api/harness".into(), target).await
    }

    pub async fn harness_get(&self, target: &Target, harness: &str) -> Result<HarnessInfo, Error> {
        self.get(format!("/api/harness/{}", encode(harness)), target).await
    }

    /// The models a harness has, of one `provider` or as it is set up.
    pub async fn harness_models(
        &self,
        target: &Target,
        harness: &str,
        provider: Option<&str>,
    ) -> Result<HarnessModelPage, Error> {
        let path = format!("/api/harness/{}/model", encode(harness));
        let of = provider.map(|provider| format!("?provider={}", encode(provider)));
        self.get(path + &of.unwrap_or_default(), target).await
    }

    pub async fn usage_list(&self, target: &Target) -> Result<UsagePage, Error> {
        self.get("/api/experimental/usage".into(), target).await
    }
}

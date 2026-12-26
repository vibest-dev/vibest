//! Automations.

use hyper::Method;

use super::{Client, Error, Target, encode};
use crate::types::{AutomationCreateInput, AutomationInfo};

impl Client {
    pub async fn automation_list(&self, target: &Target) -> Result<Vec<AutomationInfo>, Error> {
        self.list("/api/automation", &[], target).await
    }

    pub async fn automation_get(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.get(format!("/api/automation/{}", encode(automation_id)), target)
            .await
    }

    pub async fn automation_create(
        &self,
        target: &Target,
        input: &AutomationCreateInput,
    ) -> Result<AutomationInfo, Error> {
        self.post("/api/automation".into(), target, Some(input)).await
    }

    pub async fn automation_pause(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.post(
            format!("/api/automation/{}/pause", encode(automation_id)),
            target,
            None::<&()>,
        )
        .await
    }

    pub async fn automation_resume(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.post(
            format!("/api/automation/{}/resume", encode(automation_id)),
            target,
            None::<&()>,
        )
        .await
    }

    pub async fn automation_run_now(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.post(
            format!("/api/automation/{}/run-now", encode(automation_id)),
            target,
            None::<&()>,
        )
        .await
    }

    pub async fn automation_remove(&self, target: &Target, automation_id: &str) -> Result<(), Error> {
        self.send(
            Method::DELETE,
            format!("/api/automation/{}", encode(automation_id)),
            target,
            None,
        )
        .await?;
        Ok(())
    }
}

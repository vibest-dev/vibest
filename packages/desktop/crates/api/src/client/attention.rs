//! Attention.

use super::{Client, Error, Target, encode};
use crate::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage, AttentionUiMessages};

impl Client {
    pub async fn attention_list(&self, target: &Target) -> Result<Vec<AttentionInfo>, Error> {
        self.list("/api/attention", &[], target).await
    }

    /// Also what was resolved, the last one first.
    pub async fn attention_all(&self, target: &Target) -> Result<Vec<AttentionInfo>, Error> {
        self.list("/api/attention", &[("resolved", "true")], target).await
    }

    pub async fn attention_resolve(
        &self,
        target: &Target,
        input: &AttentionResolveInput,
    ) -> Result<AttentionResolvePage, Error> {
        self.post("/api/attention/resolve".into(), target, Some(input)).await
    }

    /// `experimental.attention.ui`: the A2UI messages an open item's ui compiles to.
    pub async fn attention_ui(&self, target: &Target, attention_id: &str) -> Result<AttentionUiMessages, Error> {
        self.get(
            format!("/api/experimental/attention/{}/ui", encode(attention_id)),
            target,
        )
        .await
    }
}

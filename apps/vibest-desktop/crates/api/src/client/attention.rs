//! Attention.

use super::{Client, Error, Target, encode, page};
use crate::types::{AttentionPage, AttentionResolveInput, AttentionResolvePage, AttentionUiMessages};

impl Client {
    pub async fn attention_list(&self, target: &Target, cursor: Option<&str>) -> Result<AttentionPage, Error> {
        self.get(page("/api/attention", &[], cursor), target).await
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

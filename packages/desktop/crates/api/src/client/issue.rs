//! Issues.

use hyper::Method;

use super::{Client, Error, Target, encode, json_body};
use crate::types::{IssueCreateInput, IssueInfo, IssueResult, IssueUpdateInput};

impl Client {
    pub async fn issue_list(&self, target: &Target) -> Result<Vec<IssueInfo>, Error> {
        self.list("/api/issue", &[], target).await
    }

    pub async fn issue_get(&self, target: &Target, issue_id: &str) -> Result<IssueResult, Error> {
        self.get(format!("/api/issue/{}", encode(issue_id)), target).await
    }

    pub async fn issue_create(&self, target: &Target, input: &IssueCreateInput) -> Result<IssueInfo, Error> {
        self.post("/api/issue".into(), target, Some(input)).await
    }

    pub async fn issue_update(
        &self,
        target: &Target,
        issue_id: &str,
        input: &IssueUpdateInput,
    ) -> Result<IssueInfo, Error> {
        let body = json_body(input)?;
        self.json(
            Method::PATCH,
            format!("/api/issue/{}", encode(issue_id)),
            target,
            Some(body),
        )
        .await
    }
}

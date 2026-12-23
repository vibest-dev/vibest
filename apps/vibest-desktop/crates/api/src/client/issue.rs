//! Issues.

use hyper::Method;

use super::{Client, Error, Target, encode, json_body, page};
use crate::types::{IssueInfo, IssuePage, IssueResult, IssueUpdateInput};

impl Client {
    pub async fn issue_list(&self, target: &Target, cursor: Option<&str>) -> Result<IssuePage, Error> {
        self.get(page("/api/issue", &[], cursor), target).await
    }

    pub async fn issue_get(&self, target: &Target, issue_id: &str) -> Result<IssueResult, Error> {
        self.get(format!("/api/issue/{}", encode(issue_id)), target).await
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

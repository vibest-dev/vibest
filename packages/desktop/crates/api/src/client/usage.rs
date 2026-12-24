//! What is used of the limits of the subscriptions a machine's harnesses run on.

use super::{Client, Error, Target};
use crate::types::UsagePageDataItem;

impl Client {
    pub async fn usage_list(&self, target: &Target) -> Result<Vec<UsagePageDataItem>, Error> {
        self.list("/api/experimental/usage", &[], target).await
    }
}

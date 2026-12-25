//! The phones and browsers that are signed in to this vibestd.

use hyper::Method;
use serde_json::json;

use super::{Client, Error, Target, encode};
use crate::types::{DeviceInfo, DeviceInvite, DevicePage};

impl Client {
    /// `experimental.device.add`: a link that signs one device in. `port` is the one Tailscale serves it on, where another
    /// program has the usual one.
    pub async fn device_add(&self, port: Option<u16>) -> Result<DeviceInvite, Error> {
        let input = port.map_or_else(|| json!({}), |port| json!({ "httpsPort": port }));
        self.post("/api/experimental/device".into(), &Target::default(), Some(&input))
            .await
    }

    /// The last used first.
    pub async fn device_list(&self) -> Result<Vec<DeviceInfo>, Error> {
        let page: DevicePage = self.get("/api/experimental/device".into(), &Target::default()).await?;
        Ok(page.data)
    }

    /// Signs a device out at once.
    pub async fn device_remove(&self, device_id: &str) -> Result<(), Error> {
        let path = format!("/api/experimental/device/{}", encode(device_id));
        self.send(Method::DELETE, path, &Target::default(), None).await?;
        Ok(())
    }
}

//! From apps/vibest-desktop/crates/app/src/store/machine_kinds.rs.
//!
//! The kinds the person chose for machines, which decide their icons in place of what the machines say of themselves.

use std::collections::BTreeMap;

use serde::Deserialize as _;
use vibest_api::types::{EnvironmentInfo, EnvironmentInfoKind};
use vibest_state::model::{is_connected, machine_kind};

use super::Store;

/// Their name in state.json; by environment id.
const NAME: &str = "machineIcons";

impl Store {
    pub fn choose_machine_kind(&mut self, environment_id: &str, kind: EnvironmentInfoKind) {
        let mut kinds: BTreeMap<String, EnvironmentInfoKind> = self.kept(NAME).unwrap_or_default();
        kinds.insert(environment_id.into(), kind);
        self.keep(NAME, kinds);
    }

    /// The kind the person chose, else what the machine says it is.
    pub fn machine_kind(&self, environment_id: &str) -> EnvironmentInfoKind {
        let chosen = self.kept.get(NAME).and_then(|kinds| kinds.get(environment_id));
        chosen
            .and_then(|kind| EnvironmentInfoKind::deserialize(kind).ok())
            .unwrap_or_else(|| machine_kind(&self.snapshot.state, environment_id))
    }

    /// Asks vibestd to reconnect every peer that is not connected (including one whose runtime mirror here is down).
    /// Failures stay silent; the window shows whatever state vibestd reports.
    pub fn reconnect_disconnected(&self) {
        for environment in &self.snapshot.state.environments {
            if !needs_reconnect(environment) {
                continue;
            }
            let (client, id) = (self.client.clone(), environment.environment_id.to_string());
            self.work.follow(|wake| {
                Box::pin(async move {
                    client.environment_connect(&id).await.ok();
                    wake();
                })
            });
        }
    }
}

fn needs_reconnect(environment: &EnvironmentInfo) -> bool {
    !is_connected(environment)
        || environment
            .here
            .iter()
            .flatten()
            .any(|shown| shown.as_.is_some() && !shown.visible)
}

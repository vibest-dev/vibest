//! From apps/vibest-desktop/crates/app/src/store/machine_kinds.rs.
//!
//! The kinds the person chose for machines, which decide their icons in place of what the machines say of themselves.

use std::collections::BTreeMap;

use serde::Deserialize as _;
use vibest_api::types::EnvironmentInfoKind;
use vibest_state::model::machine_kind;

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
}

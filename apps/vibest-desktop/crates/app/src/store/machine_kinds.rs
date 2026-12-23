//! The kinds the person chose for machines, which decide their icons. They stand in the snapshot in place of what the
//! machines say of themselves, so that every view draws them.

use std::collections::BTreeMap;
use std::sync::Arc;

use gpui_kit::Context;
use vibest_api::types::EnvironmentInfoKind;

use super::Store;

/// Their name in state.json; by environment id.
const NAME: &str = "machineIcons";

impl Store {
    pub fn choose_machine_kind(&mut self, environment_id: &str, kind: EnvironmentInfoKind, cx: &mut Context<Self>) {
        let mut kinds = self.machine_kinds();
        kinds.insert(environment_id.into(), kind);
        self.keep(NAME, kinds, cx);
        self.use_machine_kinds();
    }

    fn machine_kinds(&self) -> BTreeMap<String, EnvironmentInfoKind> {
        self.kept(NAME).unwrap_or_default()
    }

    pub(super) fn use_machine_kinds(&mut self) {
        let kinds = self.machine_kinds();
        if kinds.is_empty() {
            return;
        }
        let state = &mut Arc::make_mut(&mut self.snapshot).state;
        let here = state.local_environment_id.as_ref();
        state.local_kind = here.and_then(|id| kinds.get(id)).copied().or(state.local_kind);
        for environment in &mut state.environments {
            let chosen = kinds.get(environment.environment_id.as_str());
            environment.kind = chosen.copied().or(environment.kind);
        }
    }
}

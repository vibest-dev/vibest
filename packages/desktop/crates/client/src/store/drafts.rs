//! Unsent chat drafts, kept in `state.json` under `"unsent"`.

use serde_json::{Value, json};
use vibest_state::composer::Unsent;
use vibest_state::identity::{Field, ProjectKey, RowId};
use vibest_state::session_archive::is_archived;

use super::Store;
use crate::saved::Saved;

const UNSENT: &str = "unsent";

#[derive(Default)]
pub(super) struct Drafts {
    pub(super) items: Vec<Unsent>,
}

impl Drafts {
    pub(super) fn restore(&mut self, saved: &mut Saved) {
        self.items.clear();
        let Some(Value::Array(items)) = saved.remove(UNSENT) else {
            return;
        };
        self.items = items
            .into_iter()
            .filter_map(|value| serde_json::from_value::<Unsent>(value).ok())
            .filter(|draft| !draft.is_empty() && !matches!(draft.field, Field::Answer { .. }))
            .collect();
    }

    pub(super) fn save(&self, saved: &mut Saved) {
        if !self.items.is_empty() {
            saved.insert(UNSENT.into(), json!(self.items));
        }
    }

    pub(super) fn follow(&mut self, from: &ProjectKey, to: &ProjectKey) {
        for draft in &mut self.items {
            if draft.field == (Field::Start { project: from.clone() }) {
                draft.field = Field::Start { project: to.clone() };
            }
        }
    }
}

impl Store {
    pub fn unsent(&self) -> &[Unsent] {
        &self.drafts.items
    }

    pub fn set_unsent(&mut self, unsent: Vec<Unsent>) {
        if self.drafts.items != unsent {
            self.drafts.items = unsent;
        }
    }

    pub(super) fn drop_archived_drafts(&mut self) {
        let state = &self.snapshot.state;
        self.drafts.items.retain(|draft| {
            !draft
                .field
                .row()
                .and_then(RowId::session_ids)
                .is_some_and(|(machine, id)| is_archived(state, machine, id))
        });
    }

    pub(super) fn drop_project_drafts(&mut self, project: &ProjectKey) {
        self.drafts.items.retain(|draft| draft.field.project() != Some(project));
    }
}

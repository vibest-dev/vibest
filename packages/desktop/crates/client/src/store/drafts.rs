//! Unsent chat drafts, owned by `Store` and kept in `state.json` under `"unsent"`.

use std::collections::BTreeMap;

use serde_json::{Value, json};
use vibest_state::composer::Unsent;
use vibest_state::identity::{Field, ProjectKey, RowId};
use vibest_state::session_archive::is_archived;

use super::Store;
use crate::saved::Saved;

const UNSENT: &str = "unsent";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DraftChange {
    Removed(Field),
    Moved { from: Field, to: Field },
}

#[derive(Default)]
pub(super) struct Drafts {
    by_field: BTreeMap<Field, Unsent>,
    changes: Vec<DraftChange>,
}

impl Drafts {
    pub(super) fn restore(&mut self, saved: &mut Saved) {
        self.by_field.clear();
        self.changes.clear();
        let Some(Value::Array(items)) = saved.remove(UNSENT) else {
            return;
        };
        for draft in items
            .into_iter()
            .filter_map(|value| serde_json::from_value::<Unsent>(value).ok())
            .filter(|draft| !draft.is_empty() && !matches!(draft.field, Field::Answer { .. }))
        {
            self.by_field.insert(draft.field.clone(), draft);
        }
    }

    pub(super) fn save(&self, saved: &mut Saved) {
        if !self.by_field.is_empty() {
            let items: Vec<&Unsent> = self.by_field.values().collect();
            saved.insert(UNSENT.into(), json!(items));
        }
    }

    pub(super) fn follow(&mut self, from: &ProjectKey, to: &ProjectKey, active: bool) {
        let old = Field::Start { project: from.clone() };
        let new = Field::Start { project: to.clone() };
        let moved = if let Some(mut draft) = self.by_field.remove(&old) {
            draft.field = new.clone();
            self.by_field.entry(new.clone()).or_insert(draft);
            true
        } else {
            false
        };
        if moved || active {
            self.changes.push(DraftChange::Moved { from: old, to: new });
        }
    }
}

impl Store {
    pub fn draft(&self, field: &Field) -> Option<&Unsent> {
        self.drafts.by_field.get(field)
    }

    pub fn unsent(&self) -> Vec<Unsent> {
        self.drafts.by_field.values().cloned().collect()
    }

    pub fn keep_draft(&mut self, mut unsent: Unsent) {
        if matches!(unsent.field, Field::Answer { .. }) {
            return;
        }
        if unsent
            .field
            .row()
            .and_then(RowId::session_ids)
            .is_some_and(|(machine, id)| is_archived(&self.snapshot.state, machine, id))
        {
            self.drafts.by_field.remove(&unsent.field);
            return;
        }
        if unsent.words.trim().is_empty() {
            unsent.words.clear();
        }
        if unsent.is_empty() {
            self.drafts.by_field.remove(&unsent.field);
        } else {
            self.drafts.by_field.insert(unsent.field.clone(), unsent);
        }
    }

    pub fn forget_draft(&mut self, field: &Field) {
        self.drafts.by_field.remove(field);
    }

    pub fn has_draft_changes(&self) -> bool {
        !self.drafts.changes.is_empty()
    }

    pub fn take_draft_changes(&mut self) -> Vec<DraftChange> {
        std::mem::take(&mut self.drafts.changes)
    }

    pub(super) fn drop_archived_drafts(&mut self, removed_rows: &[RowId]) {
        let state = &self.snapshot.state;
        for row in removed_rows {
            let field = Field::Message { row: row.clone() };
            self.drafts.by_field.remove(&field);
            self.drafts.changes.push(DraftChange::Removed(field));
        }
        let archived: Vec<Field> = self
            .drafts
            .by_field
            .keys()
            .filter(|field| {
                field
                    .row()
                    .and_then(RowId::session_ids)
                    .is_some_and(|(machine, id)| is_archived(state, machine, id))
            })
            .cloned()
            .collect();
        for field in archived {
            self.drafts.by_field.remove(&field);
            self.drafts.changes.push(DraftChange::Removed(field));
        }
    }

    pub(super) fn drop_project_drafts(&mut self, project: &ProjectKey, removed_rows: &[RowId]) {
        let start = Field::Start {
            project: project.clone(),
        };
        self.drafts.by_field.remove(&start);
        self.drafts.changes.push(DraftChange::Removed(start));
        for row in removed_rows {
            let field = Field::Message { row: row.clone() };
            self.drafts.by_field.remove(&field);
            self.drafts.changes.push(DraftChange::Removed(field));
        }
    }
}

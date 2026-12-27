//! From apps/vibest-desktop/crates/app/src/model.rs.
//!
//! What the attention and issue pages show, worked out from the store's data.

use vibest_api::types::{AttentionInfo, IssueInfo};
use vibest_state::focus::Waiting;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, millis};

use crate::live::Snapshot;

/// The member a session or issue belongs to, by environment.
pub fn label_of<'g>(group: &'g ProjectGroup, environment_id: &str) -> Option<&'g str> {
    group
        .members
        .iter()
        .find(|m| m.place.environment_id == environment_id)
        .and_then(|m| m.place.label.as_deref())
}

/// What waits for the person in one project, in list order.
pub struct AskSection<'o, 'g, 's> {
    pub group: &'g ProjectGroup,
    pub asks: Vec<&'o Waiting<'g, 's>>,
}

/// What waits for the person grouped by project, each project where it first appears.
pub fn ask_sections<'o, 'g, 's>(waiting: &'o [Waiting<'g, 's>]) -> Vec<AskSection<'o, 'g, 's>> {
    let mut sections: Vec<AskSection> = vec![];
    for each in waiting {
        let group = each.group();
        match sections.iter_mut().find(|s| s.group.key == group.key) {
            Some(section) => section.asks.push(each),
            None => sections.push(AskSection {
                group,
                asks: vec![each],
            }),
        }
    }
    sections
}

/// The session an attention item asks from, whether it runs or not.
pub fn asker<'g>(group: &'g ProjectGroup, info: &AttentionInfo, environment_id: &str) -> Option<&'g Session> {
    let id = info.session_id.as_ref()?;
    group.listed().find(|s| s.is(environment_id, id))
}

/// The issue an attention item is about.
pub fn issue_of<'s>(snapshot: &'s Snapshot, info: &AttentionInfo, environment_id: &str) -> Option<&'s IssueInfo> {
    issue_in(
        snapshot,
        environment_id,
        info.project_id.as_str(),
        info.issue_id.as_ref()?.as_str(),
    )
}

/// An issue as its project lists it, or as it became since.
pub fn issue_in<'s>(
    snapshot: &'s Snapshot,
    environment_id: &str,
    project_id: &str,
    issue_id: &str,
) -> Option<&'s IssueInfo> {
    let updates = snapshot.state.issues.iter();
    let updates = updates.filter(|update| update.environment_id == environment_id);
    let listed = snapshot
        .issues
        .get(&(environment_id.to_string(), project_id.to_string()));
    updates
        .map(|update| &update.issue)
        .chain(listed.into_iter().flatten())
        .filter(|issue| issue.issue_id.as_str() == issue_id)
        .max_by_key(|issue| millis(&issue.updated_at) as i64)
}

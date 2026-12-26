//! From apps/vibest-desktop/crates/app/src/model.rs.
//!
//! What the attention and issue pages show, worked out from the store's data.

use vibest_api::types::{AttentionInfo, IssueInfo};
use vibest_state::focus::{Waiting, merge_issues};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;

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

/// The session an attention item asks from.
pub fn asker<'g>(group: &'g ProjectGroup, info: &AttentionInfo, environment_id: &str) -> Option<&'g Session> {
    let id = info.session_id.as_ref()?;
    group.sessions.iter().find(|s| s.is(environment_id, id))
}

/// The issue an attention item is about, as project_data would merge it.
pub fn issue_of(snapshot: &Snapshot, info: &AttentionInfo, environment_id: &str) -> Option<IssueInfo> {
    let id = info.issue_id.as_ref()?;
    let linked = |issue: &IssueInfo| issue.issue_id.as_str() == id.as_str();
    let listed: Vec<IssueInfo> = snapshot
        .issues
        .get(&(environment_id.to_string(), info.project_id.as_str().to_string()))
        .into_iter()
        .flatten()
        .filter(|i| linked(i))
        .cloned()
        .collect();
    let updates: Vec<IssueInfo> = snapshot
        .state
        .issues
        .iter()
        .filter(|u| u.environment_id == environment_id && linked(&u.issue))
        .map(|u| u.issue.clone())
        .collect();
    merge_issues(&listed, &updates).pop()
}

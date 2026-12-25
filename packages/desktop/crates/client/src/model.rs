//! From apps/vibest-desktop/crates/app/src/model.rs.
//!
//! What the attention and issue pages show, worked out from the store's data.

use vibest_api::types::{AttentionInfo, IssueInfo};
use vibest_state::focus::{OpenAsk, merge_issues};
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

/// One project's open attention, in list order.
pub struct AskSection<'o, 'g, 's> {
    pub group: &'g ProjectGroup,
    pub asks: Vec<&'o OpenAsk<'g, 's>>,
}

/// Open attention grouped by project, each project where it first appears.
pub fn ask_sections<'o, 'g, 's>(open: &'o [OpenAsk<'g, 's>]) -> Vec<AskSection<'o, 'g, 's>> {
    let mut sections: Vec<AskSection> = vec![];
    for ask in open {
        match sections.iter_mut().find(|s| s.group.key == ask.group.key) {
            Some(section) => section.asks.push(ask),
            None => sections.push(AskSection {
                group: ask.group,
                asks: vec![ask],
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

/// "I-1 · Launch film v2 · in review": the issue an attention item is about, as project_data would merge it.
pub fn issue_line(snapshot: &Snapshot, info: &AttentionInfo, environment_id: &str) -> Option<String> {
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
    let issue = merge_issues(&listed, &updates).pop()?;
    let status = serde_json::to_value(issue.status).ok()?;
    Some(format!(
        "I-{} · {} · {}",
        issue.number,
        issue.title,
        status.as_str().unwrap_or_default().replace('_', " ")
    ))
}

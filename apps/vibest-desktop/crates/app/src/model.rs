//! What the attention and issue pages show, worked out from the store's data.

use vibest_api::types::{AttentionInfo, IssueInfo, IssueStatus};
use vibest_state::focus::{ISSUE_ORDER, OpenAsk, is_closed_issue, merge_issues};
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

/// One status column of the issue board.
pub struct IssueColumn<'i> {
    pub status: IssueStatus,
    pub issues: Vec<&'i IssueInfo>,
}

fn matches(issue: &IssueInfo, query: &str) -> bool {
    let query = query.trim().to_lowercase();
    query.is_empty()
        || issue.title.to_lowercase().contains(&query)
        || format!("i-{}", issue.number).starts_with(&query)
        || issue.artifacts.iter().any(|a| a.to_lowercase().contains(&query))
}

/// The issues matching a search, by status in board order, without empty statuses; closed ones only when asked.
pub fn issue_columns<'i>(issues: &'i [IssueInfo], query: &str, closed: bool) -> Vec<IssueColumn<'i>> {
    ISSUE_ORDER
        .iter()
        .filter(|status| closed || !is_closed_issue(**status))
        .map(|status| IssueColumn {
            status: *status,
            issues: issues
                .iter()
                .filter(|i| i.status == *status && matches(i, query))
                .collect(),
        })
        .filter(|column| !column.issues.is_empty())
        .collect()
}

/// An artifact chip's text: a file's name, or a URL as written.
pub fn artifact_label(artifact: &str) -> &str {
    match artifact.contains("://") {
        true => artifact,
        false => artifact.rsplit('/').next().unwrap_or(artifact),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn artifact_labels() {
        assert_eq!(artifact_label("docs/STYLE.md"), "STYLE.md");
        assert_eq!(artifact_label("https://example.com/a/b"), "https://example.com/a/b");
    }
}

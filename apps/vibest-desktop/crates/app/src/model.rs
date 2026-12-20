//! What the views show, derived from a [`Snapshot`] the way apps/vibest-web/src/views/project-data.ts derives it: the
//! project groups (one per project, merged across machines), each group's attention, issues, agent cards and focus.

use vibest_api::types::{AttentionInfo, IssueInfo, SessionState};
use vibest_state::focus::{
    AgentCards, Attention, Focus, OpenAsk, agent_cards, focus_of, merge_issues, open_attention, open_issue_count,
};
use vibest_state::groups::{ProjectGroup, ProjectMember, project_groups};
use vibest_state::model::{Session, SessionReply};
use vibest_state::watch::watch_state;

use crate::live::Snapshot;

/// An issue with the environment it was read from.
#[derive(Clone, Debug, PartialEq)]
pub struct PlacedIssue {
    pub issue: IssueInfo,
    pub environment_id: String,
}

/// An attention item with the environment it was read from.
#[derive(Clone, Debug, PartialEq)]
pub struct PlacedAttention {
    pub info: AttentionInfo,
    pub environment_id: String,
}

/// What one project's pages show. It owns its data, so the window keeps it from one change to the next.
pub struct ProjectData {
    pub attention: Vec<PlacedAttention>,
    pub issues: Vec<PlacedIssue>,
    pub open_issues: usize,
    pub cards: AgentCards,
    pub focus: Focus,
}

pub fn groups(snapshot: &Snapshot) -> Vec<ProjectGroup> {
    project_groups(&watch_state(&snapshot.state))
}

fn key(member: &ProjectMember) -> (String, String) {
    (member.place.environment_id.clone(), member.project.id().to_string())
}

fn attention_of<'s>(snapshot: &'s Snapshot, member: &ProjectMember) -> Vec<Attention<'s>> {
    snapshot
        .attention
        .get_key_value(&key(member))
        .map(|((environment_id, _), list)| list.iter().map(|info| Attention { info, environment_id }).collect())
        .unwrap_or_default()
}

pub fn project_data(snapshot: &Snapshot, group: &ProjectGroup) -> ProjectData {
    let attention: Vec<Attention> = group.members.iter().flat_map(|m| attention_of(snapshot, m)).collect();
    let issues: Vec<PlacedIssue> = group
        .members
        .iter()
        .flat_map(|member| {
            let at = key(member);
            let listed = snapshot.issues.get(&at);
            let (environment_id, project_id) = at;
            let updates: Vec<IssueInfo> = snapshot
                .state
                .issues
                .iter()
                .filter(|u| u.environment_id == environment_id && u.issue.project_id.as_str() == project_id)
                .map(|u| u.issue.clone())
                .collect();
            merge_issues(listed.map_or(&[][..], Vec::as_slice), &updates)
                .into_iter()
                .map(move |issue| PlacedIssue {
                    issue,
                    environment_id: environment_id.clone(),
                })
        })
        .collect();
    let plain: Vec<IssueInfo> = issues.iter().map(|i| i.issue.clone()).collect();
    let cards = agent_cards(&group.sessions, &plain);
    let focus = focus_of(&cards, &plain, &attention);
    ProjectData {
        attention: attention
            .iter()
            .map(|a| PlacedAttention {
                info: a.info.clone(),
                environment_id: a.environment_id.to_string(),
            })
            .collect(),
        open_issues: open_issue_count(&plain),
        issues,
        cards,
        focus,
    }
}

/// Open attention across every project, in sidebar order.
pub fn open_asks<'g, 's>(snapshot: &'s Snapshot, groups: &'g [ProjectGroup]) -> Vec<OpenAsk<'g, 's>> {
    open_attention(groups, |member| attention_of(snapshot, member))
}

/// The sidebar's machine badge: "On a, b" for a project only on other machines, "Also on a" when this one has it too.
pub fn elsewhere(group: &ProjectGroup) -> Option<String> {
    let mut labels: Vec<&str> = vec![];
    for label in group.members.iter().filter_map(|m| m.place.label.as_deref()) {
        if !labels.contains(&label) {
            labels.push(label);
        }
    }
    if labels.is_empty() {
        return None;
    }
    let on = match group.members.iter().any(|m| m.place.label.is_none()) {
        true => "Also on",
        false => "On",
    };
    Some(format!("{on} {}", labels.join(", ")))
}

/// The member a session or issue belongs to, by environment.
pub fn label_of<'g>(group: &'g ProjectGroup, environment_id: &str) -> Option<&'g str> {
    group
        .members
        .iter()
        .find(|m| m.place.environment_id == environment_id)
        .and_then(|m| m.place.label.as_deref())
}

/// "Stopped" or "Archived", shown in place of the status.
pub fn state_word(state: SessionState) -> Option<&'static str> {
    match state {
        SessionState::Stopped => Some("Stopped"),
        SessionState::Archived => Some("Archived"),
        _ => None,
    }
}

const SNIPPET: usize = 160;

/// The newest reply of a session: the live one when it is newer than the last execution's summary.
pub fn latest_reply(session: &Session, replies: &[SessionReply]) -> Option<String> {
    let live = replies
        .iter()
        .rev()
        .find(|r| session.is(&r.environment_id, &r.session_id));
    let last = session
        .session
        .execution
        .as_ref()
        .filter(|e| !e.summary.trim().is_empty());
    let ended = last.map_or(0.0, |e| vibest_state::model::millis(&e.ended_at));
    let text = match (live, last) {
        (Some(live), _) if last.is_none() || live.reply.created as f64 > ended => live.reply.reply.clone(),
        (_, Some(last)) => last.summary.clone(),
        _ => return None,
    };
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    Some(match line.chars().count() > SNIPPET {
        true => line.chars().take(SNIPPET - 1).collect::<String>() + "…",
        false => line,
    })
}

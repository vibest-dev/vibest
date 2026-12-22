//! What the views show, derived from a [`Snapshot`] the way apps/vibest-web/src/views/project-data.ts derives it: the
//! project groups (one per project, merged across machines), each group's attention, issues, agent cards and focus.

use serde_json::Value;
use vibest_api::types::{AttentionInfo, AutomationInfo, IssueInfo, IssueStatus, SessionState};
use vibest_state::focus::{
    AgentCards, Attention, Focus, ISSUE_ORDER, OpenAsk, agent_cards, focus_of, is_closed_issue, merge_issues,
    open_attention, open_issue_count,
};
use vibest_state::groups::{ProjectGroup, ProjectMember, project_groups};
use vibest_state::model::{Session, SessionReply, relative_time};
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

/// "now", or "5m ago".
pub fn ago(at: i64, now: i64) -> String {
    match relative_time(Some(at), now) {
        text if text == "now" => text,
        text => format!("{text} ago"),
    }
}

/// An attention item's key: (environment id, attention id).
pub fn ask_key(environment_id: &str, info: &AttentionInfo) -> (String, String) {
    (environment_id.to_string(), info.attention_id.to_string())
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

/// The session "Open session" shows: the one that asks, else the project's first top-level session on the item's
/// machine (herdr-app hub-format.ts attentionTarget).
pub fn ask_target<'g>(group: &'g ProjectGroup, info: &AttentionInfo, environment_id: &str) -> Option<&'g Session> {
    if info.session_id.is_some() {
        return asker(group, info, environment_id);
    }
    group
        .tops
        .iter()
        .chain(group.sessions.iter().filter(|s| s.parent.is_none()))
        .find(|s| s.environment_id() == environment_id && s.session.project_id.as_str() == info.project_id.as_str())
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
    pub issues: Vec<&'i PlacedIssue>,
}

fn matches(issue: &IssueInfo, query: &str) -> bool {
    let query = query.trim().to_lowercase();
    query.is_empty()
        || issue.title.to_lowercase().contains(&query)
        || format!("i-{}", issue.number).starts_with(&query)
        || issue.artifacts.iter().any(|a| a.to_lowercase().contains(&query))
}

/// The issues matching a search, by status in board order, without empty statuses; closed ones only when asked.
pub fn issue_columns<'i>(issues: &'i [PlacedIssue], query: &str, closed: bool) -> Vec<IssueColumn<'i>> {
    ISSUE_ORDER
        .iter()
        .filter(|status| closed || !is_closed_issue(**status))
        .map(|status| IssueColumn {
            status: *status,
            issues: issues
                .iter()
                .filter(|i| i.issue.status == *status && matches(&i.issue, query))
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

/// One row of the Automation page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AutomationRow {
    pub key: String,
    pub name: String,
    /// "project · what it runs", after "disconnected" while its machine is.
    pub detail: String,
    pub trigger: String,
    pub status: String,
    pub active: bool,
    pub disconnected: bool,
    pub next: String,
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// "5m" → "5 minutes".
fn duration_text(every: &str) -> String {
    let every = every.trim();
    let digits = every.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let unit = match every[digits.len()..].to_lowercase().as_str() {
        "ms" => "millisecond",
        "s" => "second",
        "m" => "minute",
        "h" => "hour",
        "d" => "day",
        _ => return every.into(),
    };
    let n = digits.trim();
    if n.is_empty() || n.parse::<f64>().is_err() {
        return every.into();
    }
    format!("{n} {unit}{}", if n == "1" { "" } else { "s" })
}

fn trigger_label(trigger: &Value) -> String {
    let field = |key: &str| trigger[key].as_str().unwrap_or_default();
    match field("type") {
        "every" => format!("Every {}", duration_text(field("every"))),
        "cron" => format!("Cron {}", field("cron")),
        "at" => format!("At {}", field("at").replace('T', " ")),
        _ => format!("On {} {}", field("server"), field("event")),
    }
}

pub fn automation_row(
    automation: &AutomationInfo,
    environment_id: &str,
    groups: &[ProjectGroup],
    disconnected: bool,
    now: i64,
) -> AutomationRow {
    let a = serde_json::to_value(automation).unwrap_or_default();
    let text = |key: &str| a[key].as_str().unwrap_or_default().to_string();
    let project_id = text("projectId");
    let project = groups
        .iter()
        .find(|g| {
            g.members
                .iter()
                .any(|m| m.place.environment_id == environment_id && m.project.id() == project_id)
        })
        .map_or(project_id.clone(), |g| g.label.clone());
    let action = match a["action"]["type"].as_str() {
        Some("prompt") => one_line(a["action"]["prompt"].as_str().unwrap_or_default()),
        _ => a["action"]["codeFile"].as_str().unwrap_or("Code").to_string(),
    };
    let status = text("status");
    let next = match (status.as_str(), a["nextDueAt"].as_f64()) {
        ("active", Some(due)) if !disconnected => match relative_time(Some(now), due as i64) {
            left if left == "now" => "Now".to_string(),
            left => format!("in {left}"),
        },
        _ => "—".to_string(),
    };
    AutomationRow {
        key: format!("{environment_id}-{}", text("automationId")),
        name: text("name"),
        detail: match disconnected {
            true => format!("disconnected · {project} · {action}"),
            false => format!("{project} · {action}"),
        },
        trigger: trigger_label(&a["trigger"]),
        active: status == "active" && !disconnected,
        disconnected,
        status: match status.as_str() {
            "active" => "Active",
            "paused" => "Paused",
            "done" => "Done",
            other => other,
        }
        .to_string(),
        next,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn durations_and_triggers() {
        assert_eq!(duration_text("1h"), "1 hour");
        assert_eq!(duration_text("30 m"), "30 minutes");
        assert_eq!(duration_text("soon"), "soon");
        assert_eq!(
            trigger_label(&json!({"type": "every", "every": "5m"})),
            "Every 5 minutes"
        );
        assert_eq!(
            trigger_label(&json!({"type": "at", "at": "2026-12-20T09:00"})),
            "At 2026-12-20 09:00"
        );
        assert_eq!(
            trigger_label(&json!({"type": "event", "server": "github", "event": "pr"})),
            "On github pr"
        );
    }

    #[test]
    fn ago_reads_like_the_attention_list() {
        assert_eq!(ago(0, 30_000), "now");
        assert_eq!(ago(0, 21 * 60_000), "21m ago");
    }

    #[test]
    fn artifact_labels() {
        assert_eq!(artifact_label("docs/STYLE.md"), "STYLE.md");
        assert_eq!(artifact_label("https://example.com/a/b"), "https://example.com/a/b");
    }
}

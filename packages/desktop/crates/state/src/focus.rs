//! project-focus.ts: agent cards and the Overview focus of one project.

use std::cmp::Reverse;

use vibest_api::types::{AttentionInfo, AttentionInfoResolvedAt, IssueInfo, IssueStatus, SessionNeeds};

use crate::groups::{ProjectGroup, ProjectMember};
use crate::model::{
    AgentStatus, Session, Watched, failure, has_failed, is_busy, is_disconnected, live_status, millis, project_status,
    shown_status,
};

/// Issues read from the project merged with newer `issue.updated` events.
pub fn merge_issues(own: &[IssueInfo], updates: &[IssueInfo]) -> Vec<IssueInfo> {
    let newer: Vec<&IssueInfo> = updates
        .iter()
        .filter(|update| {
            own.iter()
                .all(|each| each.issue_id != update.issue_id || millis(&each.updated_at) < millis(&update.updated_at))
        })
        .collect();
    own.iter()
        .filter(|each| !newer.iter().any(|update| update.issue_id == each.issue_id))
        .chain(newer.iter().copied())
        .cloned()
        .collect()
}

#[derive(Clone, Debug, PartialEq)]
pub struct AgentCard {
    pub session: Session,
    pub role: Option<String>,
    pub started_by: Option<String>,
    pub issues: Vec<IssueInfo>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AgentCards {
    pub active: Vec<AgentCard>,
    pub finished: Vec<AgentCard>,
}

fn urgency(card: &AgentCard) -> u8 {
    match shown_status(&card.session) {
        AgentStatus::Blocked | AgentStatus::Error => 2,
        AgentStatus::Working => 1,
        AgentStatus::Idle | AgentStatus::Done | AgentStatus::Unknown => 0,
    }
}

fn by_urgency_then_recent(a: &AgentCard, b: &AgentCard) -> std::cmp::Ordering {
    urgency(b).cmp(&urgency(a)).then_with(|| {
        b.session
            .active_at()
            .partial_cmp(&a.session.active_at())
            .unwrap_or(std::cmp::Ordering::Equal)
    })
}

/// One card per session, busy ones first.
pub fn agent_cards(sessions: &[Session], issues: &[IssueInfo]) -> AgentCards {
    let title_of = |environment_id: &str, session_id: &str| {
        sessions
            .iter()
            .find(|s| s.is(environment_id, session_id))
            .map(|s| s.session.title.clone())
    };
    let (mut active, mut finished): (Vec<AgentCard>, Vec<AgentCard>) = sessions
        .iter()
        .map(|session| {
            let agent = &session.session.agent;
            AgentCard {
                session: session.clone(),
                started_by: session
                    .started_by()
                    .and_then(|(environment, id)| title_of(environment, id)),
                role: (!agent.is_empty() && agent.to_lowercase() != session.session.title.to_lowercase())
                    .then(|| agent.clone()),
                issues: card_issues(issues.iter().filter(|issue| {
                    issue
                        .sessions
                        .iter()
                        .any(|r| session.is(&r.environment_id, &r.session_id))
                })),
            }
        })
        .partition(|card| is_busy(shown_status(&card.session)));
    active.sort_by(by_urgency_then_recent);
    finished.sort_by(by_urgency_then_recent);
    AgentCards { active, finished }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FocusKind {
    Session,
    Issue,
    Attention,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FocusItem {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub session: Option<Session>,
    pub kind: FocusKind,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Focus {
    pub status: AgentStatus,
    pub needs_you: Vec<FocusItem>,
    pub to_review: Vec<FocusItem>,
    pub working: Vec<FocusItem>,
    pub headline: String,
}

pub fn waits_for_you(status: AgentStatus) -> bool {
    matches!(status, AgentStatus::Blocked | AgentStatus::Error)
}

/// The place of a session among others: what needs the person first, then what is done, then what works.
pub fn rank_of(status: AgentStatus) -> u8 {
    match status {
        status if waits_for_you(status) => 0,
        AgentStatus::Done => 1,
        AgentStatus::Working => 2,
        _ => 3,
    }
}

fn headline_of(status: AgentStatus, needs_you: usize, to_review: usize, working: usize) -> String {
    if waits_for_you(status) {
        format!("{needs_you} waiting for you")
    } else if to_review > 0 {
        format!("Nothing is waiting for you. {to_review} to review")
    } else if working > 0 {
        format!("Nothing needs you. {working} working")
    } else {
        "Nothing needs you".into()
    }
}

fn agent_item(card: &AgentCard, title: String) -> FocusItem {
    let issues: Vec<String> = card.issues.iter().map(|issue| format!("I-{}", issue.number)).collect();
    let issues = issues.join(" ");
    let detail = match failure(&card.session) {
        None => issues,
        Some(why) if issues.is_empty() => why.into(),
        Some(why) => format!("{why} · {issues}"),
    };
    FocusItem {
        id: card.session.widget(),
        kind: FocusKind::Session,
        title,
        detail,
        session: Some(card.session.clone()),
    }
}

#[derive(PartialEq)]
enum Quiet {
    Working,
    Stuck,
}

fn quiet_kind(status: AgentStatus) -> Option<Quiet> {
    match status {
        AgentStatus::Working => Some(Quiet::Working),
        AgentStatus::Blocked | AgentStatus::Error => Some(Quiet::Stuck),
        AgentStatus::Idle | AgentStatus::Done | AgentStatus::Unknown => None,
    }
}

/// An attention item with the environment it was read from.
#[derive(Clone, Copy, Debug)]
pub struct Attention<'a> {
    pub info: &'a AttentionInfo,
    pub environment_id: &'a str,
}

/// What the Overview says first: what waits for the person, what is in review, who is working.
pub fn working_among(focus: &Focus, agents: &[AgentCard]) -> usize {
    let listed = |item: &&FocusItem| agents.iter().any(|agent| agent.session.widget() == item.id);
    focus.working.iter().filter(listed).count()
}

pub fn focus_of(cards: &AgentCards, issues: &[IssueInfo], attention: &[Attention]) -> Focus {
    let all: Vec<&AgentCard> = cards.active.iter().chain(&cards.finished).collect();
    let open: Vec<&Attention> = attention
        .iter()
        .filter(|ask| matches!(ask.info.resolved_at, AttentionInfoResolvedAt::Null))
        .collect();
    let status = project_status(all.iter().map(|card| &card.session), open.len());
    let asks = |card: &AgentCard, ask: &Attention| {
        ask.info
            .session_id
            .as_ref()
            .is_some_and(|id| card.session.is(ask.environment_id, id))
    };
    let quiet = |card: &AgentCard, kind: Quiet| {
        quiet_kind(shown_status(&card.session)) == Some(kind) && !open.iter().any(|ask| asks(card, ask))
    };
    let asked = open.iter().map(|ask| {
        let session = all.iter().find(|card| asks(card, ask)).map(|card| card.session.clone());
        FocusItem {
            kind: FocusKind::Attention,
            id: ask.info.attention_id.to_string(),
            title: ask.info.summary.to_string(),
            detail: session.as_ref().map_or_else(String::new, |s| s.session.title.clone()),
            session,
        }
    });
    let stuck = all.iter().filter(|card| quiet(card, Quiet::Stuck)).map(|card| {
        let why = match failure(&card.session) {
            Some(_) => "stopped with an error",
            None => "is waiting for you",
        };
        agent_item(card, format!("{} {why}", card.session.session.title))
    });
    let needs_you: Vec<FocusItem> = asked.chain(stuck).collect();
    let to_review: Vec<FocusItem> = issues
        .iter()
        .filter(|issue| issue.status == IssueStatus::InReview)
        .map(|issue| FocusItem {
            id: issue.issue_id.to_string(),
            title: format!("I-{} {}", issue.number, issue.title.as_str()),
            detail: "In review".into(),
            kind: FocusKind::Issue,
            session: all
                .iter()
                .find(|card| card.issues.iter().any(|each| each.issue_id == issue.issue_id))
                .map(|card| card.session.clone()),
        })
        .collect();
    let working: Vec<FocusItem> = all
        .iter()
        .filter(|card| quiet(card, Quiet::Working))
        .map(|card| agent_item(card, card.session.session.title.clone()))
        .collect();
    Focus {
        status,
        headline: headline_of(status, needs_you.len(), to_review.len(), working.len()),
        needs_you,
        to_review,
        working,
    }
}

/// An open attention item and the project group it belongs to.
#[derive(Clone, Copy, Debug)]
pub struct OpenAsk<'g, 'a> {
    pub ask: Attention<'a>,
    pub group: &'g ProjectGroup,
}

/// Open attention in sidebar order: group by group, member by member, each list in the order it was read.
pub fn open_attention<'g, 'a>(
    groups: impl IntoIterator<Item = &'g ProjectGroup>,
    list_of: impl Fn(&'g ProjectMember) -> Vec<Attention<'a>>,
) -> Vec<OpenAsk<'g, 'a>> {
    let mut open = vec![];
    for group in groups {
        for member in &group.members {
            open.extend(
                list_of(member)
                    .into_iter()
                    .filter(|ask| matches!(ask.info.resolved_at, AttentionInfoResolvedAt::Null))
                    .map(|ask| OpenAsk { ask, group }),
            );
        }
    }
    open
}

/// What a session needs from the person, as vibestd says; one that failed waits as one with a question does. A vibestd
/// that does not keep it leaves it to the terminal's status.
pub fn needs(session: &Session) -> Option<SessionNeeds> {
    let status = shown_status(session);
    match session.session.needs {
        // vibestd can say that it failed before its terminal does, which still reads "Working" then.
        Some(Some(SessionNeeds::Look)) if status == AgentStatus::Error || has_failed(session) => {
            Some(SessionNeeds::Answer)
        }
        Some(needs) => needs,
        None if status == AgentStatus::Done => Some(SessionNeeds::Look),
        None => waits_for_you(status).then_some(SessionNeeds::Answer),
    }
}

/// Whether a session asks the person something, in its terminal or with an attention item. One that failed asks nothing.
pub fn is_asking(session: &Session) -> bool {
    session.session.needs == Some(Some(SessionNeeds::Answer)) || live_status(session) == AgentStatus::Blocked
}

/// What needs the person: a session, or an attention item for which no session waits.
#[derive(Clone, Copy, Debug)]
pub enum Needed<'a> {
    Session(&'a Session),
    Ask(Attention<'a>),
}

/// Everything that needs the person, over all projects: first what needs an answer, then what is done and not looked at,
/// each with the longest waiting first. A session waits since its oldest open question, and without one since it was last
/// active. What is on a machine that is away takes no answer, so it is left out.
pub fn needed<'a>(
    state: &Watched,
    groups: impl IntoIterator<Item = &'a ProjectGroup, IntoIter: Clone>,
    asks: &[OpenAsk<'_, 'a>],
) -> Vec<Needed<'a>> {
    let asks = asks.iter().map(|ask| ask.ask);
    let asks: Vec<Attention> = asks.filter(|ask| !is_disconnected(state, ask.environment_id)).collect();
    let since = |session: &Session| {
        let own = asks.iter().filter(|ask| {
            let id = ask.info.session_id.as_ref();
            id.is_some_and(|id| session.is(ask.environment_id, id))
        });
        let asked = own.map(|ask| millis(&ask.info.created_at));
        asked.reduce(f64::min).unwrap_or(session.active_at())
    };
    let sessions = groups.into_iter().flat_map(|group| &group.sessions);
    let sessions = sessions.filter(|session| !is_disconnected(state, session.environment_id()));
    let sessions = sessions.filter_map(|session| Some((needs(session)?, session)));
    let waiting: Vec<&Session> = sessions
        .clone()
        .filter(|(needs, _)| *needs == SessionNeeds::Answer)
        .map(|(_, session)| session)
        .collect();
    let asks = asks.iter().copied().filter(|ask| {
        let id = ask.info.session_id.as_ref();
        !id.is_some_and(|id| waiting.iter().any(|session| session.is(ask.environment_id, id)))
    });
    let asks = asks.map(|ask| (false, millis(&ask.info.created_at), Needed::Ask(ask)));
    let sessions =
        sessions.map(|(needs, session)| (needs == SessionNeeds::Look, since(session), Needed::Session(session)));
    let mut all: Vec<(bool, f64, Needed)> = sessions.chain(asks).collect();
    all.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    all.into_iter().map(|(_, _, needed)| needed).collect()
}

/// What stands on the page Attention: an open item, or an agent that waits in its terminal.
#[derive(Clone, Copy, Debug)]
pub enum Waiting<'g, 'a> {
    Item(OpenAsk<'g, 'a>),
    Agent {
        session: &'g Session,
        group: &'g ProjectGroup,
    },
}

impl<'g> Waiting<'g, '_> {
    pub fn group(&self) -> &'g ProjectGroup {
        match self {
            Self::Item(ask) => ask.group,
            Self::Agent { group, .. } => group,
        }
    }

    /// When it was last asked, or the agent last active.
    pub fn at(&self) -> f64 {
        match self {
            Self::Item(ask) => millis(&ask.ask.info.updated_at),
            Self::Agent { session, .. } => session.active_at(),
        }
    }
}

/// Everything that waits for the person's answer, over all projects, the newest first. An agent with an open item is
/// there with that alone, unless it stands at a question in its terminal or one of its own has come: a helper of it can
/// ask while it works on. An agent that another one started is there only while it asks something: that it failed, it
/// tells the one that started it. One on a machine that is away takes no answer, so it is left out.
pub fn waiting<'g, 'a>(
    state: &Watched,
    groups: impl IntoIterator<Item = &'g ProjectGroup>,
    asks: &[OpenAsk<'g, 'a>],
    has_question: impl Fn(&Session) -> bool,
) -> Vec<Waiting<'g, 'a>> {
    let has_item = |session: &Session| {
        asks.iter().any(|OpenAsk { ask, .. }| {
            let id = ask.info.session_id.as_ref();
            id.is_some_and(|id| session.is(ask.environment_id, id))
        })
    };
    let agents = groups
        .into_iter()
        .flat_map(|group| group.sessions.iter().map(move |session| (session, group)));
    let agents = agents
        .filter(|(session, _)| needs(session) == Some(SessionNeeds::Answer))
        .filter(|(session, _)| !session.is_helper() || is_asking(session))
        .filter(|(session, _)| {
            !has_item(session) || live_status(session) == AgentStatus::Blocked || has_question(session)
        })
        .filter(|(session, _)| !is_disconnected(state, session.environment_id()))
        .map(|(session, group)| Waiting::Agent { session, group });
    let mut all: Vec<Waiting> = asks.iter().copied().map(Waiting::Item).chain(agents).collect();
    all.sort_by(|a, b| b.at().total_cmp(&a.at()));
    all
}

pub const ISSUE_ORDER: [IssueStatus; 7] = [
    IssueStatus::InReview,
    IssueStatus::Blocked,
    IssueStatus::InProgress,
    IssueStatus::Todo,
    IssueStatus::Backlog,
    IssueStatus::Done,
    IssueStatus::Canceled,
];

pub fn issue_label(status: IssueStatus) -> &'static str {
    match status {
        IssueStatus::Backlog => "Backlog",
        IssueStatus::Todo => "Todo",
        IssueStatus::InProgress => "In progress",
        IssueStatus::InReview => "In review",
        IssueStatus::Blocked => "Blocked",
        IssueStatus::Done => "Done",
        IssueStatus::Canceled => "Canceled",
    }
}

pub fn is_closed_issue(status: IssueStatus) -> bool {
    matches!(status, IssueStatus::Done | IssueStatus::Canceled)
}

/// As a card names them: the open ones first, and the newest first.
pub fn card_issues<'a>(issues: impl IntoIterator<Item = &'a IssueInfo>) -> Vec<IssueInfo> {
    let mut issues: Vec<IssueInfo> = issues.into_iter().cloned().collect();
    issues.sort_by_key(|issue| (is_closed_issue(issue.status), Reverse(issue.number)));
    issues
}

pub fn open_issue_count(issues: &[IssueInfo]) -> usize {
    issues.iter().filter(|issue| !is_closed_issue(issue.status)).count()
}

/// "main, feat/x, fix/y" → "main +2".
pub fn first_branch(branch: &str) -> String {
    let mut parts = branch.split(',').map(str::trim);
    let first = parts.next().unwrap_or("");
    match parts.count() {
        0 => first.into(),
        rest => format!("{first} +{rest}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_needs_the_person_comes_before_what_is_done_and_what_works() {
        use AgentStatus::{Blocked, Done, Error, Idle, Working};
        let mut listed = [Idle, Working, Done, Error, Blocked];
        listed.sort_by_key(|status| rank_of(*status));
        assert_eq!(listed, [Error, Blocked, Done, Working, Idle]);
    }

    #[test]
    fn first_branches() {
        assert_eq!(first_branch(""), "");
        assert_eq!(first_branch("main"), "main");
        assert_eq!(first_branch("main, feat/x, fix/y"), "main +2");
    }
}

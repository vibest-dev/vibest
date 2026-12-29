//! What Overview lists under "Ready to review": finished agents the person started and has not
//! looked at yet, with their helpers folded under them, followed by in-review issues with no
//! person-started agent linked.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

use vibest_api::types::{IssueInfo, IssueStatus, SessionExecutionOutcome, SessionNeeds};

use crate::focus::{is_closed_issue, needs};
use crate::groups::by_creation;
use crate::identity::RowId;
use crate::issues::{IssuePull, issue_pulls};
use crate::model::{Session, SessionReply, is_busy, millis, shown_status};
use crate::panel_data::artifact_rel_path;
use crate::pulls::{PullRow, PullState};

#[derive(Clone, Debug, PartialEq)]
pub struct ReviewDocument<'a> {
    pub issue: &'a IssueInfo,
    pub path: &'a str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ReadyChild<'a> {
    pub session: &'a Session,
    pub reply: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ReadyAgent<'a> {
    pub session: &'a Session,
    pub reply: Option<String>,
    pub issues: Vec<&'a IssueInfo>,
    pub documents: Vec<ReviewDocument<'a>>,
    pub children: Vec<ReadyChild<'a>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ReadyToReview<'a> {
    pub agents: Vec<ReadyAgent<'a>>,
    pub issues: Vec<&'a IssueInfo>,
}

impl ReadyToReview<'_> {
    pub fn is_empty(&self) -> bool {
        self.agents.is_empty() && self.issues.is_empty()
    }
}

/// Whether a helper has finished cleanly and can fold under its listed starter. Helpers whose live
/// starter read their reply have `needs == None` with `Completed` outcome.
fn is_finished_helper(session: &Session) -> bool {
    if session.away || is_busy(shown_status(session)) || needs(session) == Some(SessionNeeds::Answer) {
        return false;
    }
    needs(session) == Some(SessionNeeds::Look)
        || session
            .session
            .execution
            .as_ref()
            .is_some_and(|last| last.outcome == Some(SessionExecutionOutcome::Completed))
}

/// The rows of "Ready to review" for one project:
/// - Finished unlooked-at agents started by the person, newest first, with their finished helpers
///   folded under them (helpers never have a row of their own).
/// - In-review issues with no agent started by the person linked to them.
pub fn ready_to_review<'a>(
    sessions: impl IntoIterator<Item = &'a Session>,
    issues: &'a [IssueInfo],
    replies: &'a [SessionReply],
    is_seen: impl Fn(&Session) -> bool,
) -> ReadyToReview<'a> {
    let all: Vec<&'a Session> = sessions.into_iter().collect();
    let by_key: HashMap<RowId, &'a Session> = all.iter().map(|s| (s.key(), *s)).collect();

    let mut tops: Vec<&'a Session> = all
        .iter()
        .copied()
        .filter(|s| {
            !s.is_helper()
                && !s.away
                && needs(s) == Some(SessionNeeds::Look)
                && !is_busy(shown_status(s))
                && !is_seen(s)
        })
        .collect();
    tops.sort_by(|a, b| b.active_at().total_cmp(&a.active_at()).then_with(|| a.id().cmp(b.id())));
    let top_keys: HashSet<RowId> = tops.iter().map(|s| s.key()).collect();

    let mut children_by_parent: HashMap<RowId, Vec<&'a Session>> = HashMap::new();
    for session in all
        .iter()
        .copied()
        .filter(|s| s.is_helper() && is_finished_helper(s) && !is_seen(s))
    {
        if let Some(parent) = starter_in(session, &by_key, &top_keys) {
            children_by_parent.entry(parent).or_default().push(session);
        }
    }

    let agents = tops
        .into_iter()
        .map(|session| {
            let mut linked: Vec<&'a IssueInfo> = issues
                .iter()
                .filter(|issue| {
                    issue
                        .sessions
                        .iter()
                        .any(|r| session.is(&r.environment_id, &r.session_id))
                })
                .collect();
            linked.sort_by_key(|issue| (is_closed_issue(issue.status), Reverse(issue.number)));
            let mut seen_docs = HashSet::new();
            let mut documents = vec![];
            for issue in &linked {
                for reference in &issue.artifacts {
                    if let Some(path) = artifact_rel_path(reference)
                        && seen_docs.insert(path)
                    {
                        documents.push(ReviewDocument { issue, path });
                    }
                }
            }
            let mut kids = children_by_parent.remove(&session.key()).unwrap_or_default();
            kids.sort_by(|a, b| by_creation(a, b));
            let children = kids
                .into_iter()
                .map(|child| ReadyChild {
                    session: child,
                    reply: reply_sentence(child, replies),
                })
                .collect();
            ReadyAgent {
                session,
                reply: reply_sentence(session, replies),
                issues: linked,
                documents,
                children,
            }
        })
        .collect();

    let has_own_agent = |issue: &IssueInfo| {
        issue.sessions.iter().any(|r| {
            by_key
                .get(&RowId::session(&r.environment_id, &r.session_id))
                .is_none_or(|s| !s.is_helper())
        })
    };
    let mut remaining: Vec<&'a IssueInfo> = issues
        .iter()
        .filter(|issue| issue.status == IssueStatus::InReview && !has_own_agent(issue))
        .collect();
    remaining.sort_by(|a, b| {
        millis(&b.updated_at)
            .total_cmp(&millis(&a.updated_at))
            .then_with(|| b.number.cmp(&a.number))
    });

    ReadyToReview {
        agents,
        issues: remaining,
    }
}

/// The listed starter of `session` in `top_keys`, walking through intermediate helpers.
fn starter_in<'a>(
    session: &'a Session,
    by_key: &HashMap<RowId, &'a Session>,
    top_keys: &HashSet<RowId>,
) -> Option<RowId> {
    let mut visited = HashSet::from([session.key()]);
    let mut current = session;
    while let Some((env, id)) = current.started_by() {
        let key = RowId::session(env, id);
        if !visited.insert(key.clone()) {
            break;
        }
        if top_keys.contains(&key) {
            return Some(key);
        }
        let Some(&starter) = by_key.get(&key) else {
            break;
        };
        current = starter;
    }
    None
}

fn reply_sentence(session: &Session, replies: &[SessionReply]) -> Option<String> {
    let summary = session
        .session
        .execution
        .as_ref()
        .map(|last| last.summary.trim())
        .filter(|text| !text.is_empty());
    let text = summary.or_else(|| {
        replies
            .iter()
            .rev()
            .find(|each| session.is(&each.environment_id, &each.session_id))
            .map(|each| each.reply.reply.trim())
            .filter(|text| !text.is_empty())
    })?;
    first_sentence(text)
}

/// The first sentence of an agent's reply, keeping decimals and file names intact and dropping
/// any ellipsis added at a line break after sentence punctuation.
pub fn first_sentence(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).find(|line| !line.is_empty())?;
    let mut chars = line.char_indices().peekable();
    while let Some((at, ch)) = chars.next() {
        if matches!(ch, '。' | '！' | '？') {
            let mut end = at + ch.len_utf8();
            while let Some(&(next_at, next)) = chars.peek() {
                if is_closing(next) {
                    end = next_at + next.len_utf8();
                    chars.next();
                } else {
                    break;
                }
            }
            return Some(line[..end].to_string());
        }
        if matches!(ch, '.' | '!' | '?') {
            let mut end = at + ch.len_utf8();
            let mut ahead = chars.clone();
            while let Some(&(next_at, next)) = ahead.peek() {
                if is_closing(next) {
                    end = next_at + next.len_utf8();
                    ahead.next();
                } else {
                    break;
                }
            }
            match ahead.peek().map(|&(_, next)| next) {
                None => return Some(line[..end].to_string()),
                Some(next) if next.is_whitespace() || next == '…' => return Some(line[..end].to_string()),
                Some(_) => {}
            }
        }
    }
    Some(line.to_string())
}

fn is_closing(ch: char) -> bool {
    matches!(ch, '"' | '\'' | '”' | '’' | ')' | ']' | '」' | '』' | '）' | '】')
}

/// The pull request of an agent: first the one on its non-base branch, else one linked on its issues.
pub fn agent_pull<'a>(
    session_branch: &str,
    worktree_branch: Option<&str>,
    base: Option<&str>,
    issues: &[&'a IssueInfo],
    pulls: &'a [PullRow],
) -> Option<IssuePull<'a>> {
    let is_base = |branch: &str| base.map_or(matches!(branch, "main" | "master"), |base| branch == base);
    let is_open = |state: PullState| matches!(state, PullState::Open | PullState::Draft);
    let candidates = worktree_branch
        .into_iter()
        .chain(session_branch.split(','))
        .map(str::trim)
        .filter(|branch| !branch.is_empty() && !is_base(branch));
    for branch in candidates {
        let best = pulls
            .iter()
            .filter(|row| row.branch == branch)
            .max_by_key(|row| (is_open(row.state), row.updated_at, row.number));
        if let Some(row) = best {
            return Some(IssuePull {
                url: &row.url,
                number: row.number,
                known: Some(row),
            });
        }
    }
    issues
        .iter()
        .flat_map(|issue| issue_pulls(issue, pulls))
        .max_by_key(|pull| (pull.is_open(), pull.known.is_some(), pull.number))
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vibest_api::types::IssueInfo;

    use super::*;
    use crate::model::{AgentStatus, TurnReply};

    const HERE: &str = "00000000-0000-4000-8000-000000000001";
    const PROJECT: &str = "prj_000000000001FixtureFixture";

    fn sid(n: u64) -> String {
        format!("ses_{n:012}FixtureFixture")
    }

    fn session(
        n: u64,
        title: &str,
        parent: Option<u64>,
        needs: Option<&str>,
        outcome: Option<&str>,
        summary: &str,
        (created, active): (u64, u64),
    ) -> Session {
        let execution = outcome.map(|outcome| {
            json!({
                "executionId": 1,
                "outcome": outcome,
                "summary": summary,
                "endedAt": active,
            })
        });
        let info = json!({
            "environmentId": HERE,
            "sessionId": sid(n),
            "projectId": PROJECT,
            "parentSessionId": parent.map(sid),
            "title": title,
            "agent": "general",
            "harness": "pi",
            "provider": null,
            "model": null,
            "runtime": "hc",
            "directory": "/work",
            "terminal": { "runtime": "hc", "target": { "address": format!("t{n}") } },
            "to": [],
            "task": null,
            "execution": execution,
            "state": "running",
            "needs": needs,
            "createdAt": created,
            "activeAt": active,
        });
        Session {
            session: serde_json::from_value(info).unwrap(),
            limit: None,
            local: true,
            parent: parent.map(sid),
            address: Some(format!("t{n}")),
            status: AgentStatus::Idle,
            branch: String::new(),
            away: false,
            is_starting: false,
        }
    }

    fn issue(n: u64, title: &str, status: &str, updated: u64, sessions: &[u64], artifacts: &[&str]) -> IssueInfo {
        let link = |id: &u64| json!({ "environmentId": HERE, "sessionId": sid(*id) });
        serde_json::from_value(json!({
            "issueId": format!("iss_{n:012}FixtureFixture"),
            "projectId": PROJECT,
            "number": n,
            "title": title,
            "status": status,
            "sessions": sessions.iter().map(link).collect::<Vec<_>>(),
            "artifacts": artifacts,
            "createdAt": updated,
            "updatedAt": updated,
        }))
        .unwrap()
    }

    fn pull(number: u64, branch: &str, state: &str, updated_at: i64) -> PullRow {
        let mut row: PullRow = serde_json::from_value(json!({
            "url": format!("https://github.com/me/shop/pull/{number}"),
            "repository": "me/shop",
            "number": number,
            "title": format!("PR {number}"),
            "state": state,
            "additions": 10,
            "deletions": 2,
            "updatedAt": updated_at,
            "blockers": [],
            "agent": null,
        }))
        .unwrap();
        row.branch = branch.into();
        row
    }

    #[test]
    fn rule_a_lists_finished_unseen_person_started_agents_newest_first() {
        let checkout = session(
            1,
            "Checkout",
            None,
            Some("look"),
            Some("completed"),
            "Discounts now come off before free delivery is counted. A cart of €27 pays again.…",
            (100, 900),
        );
        let search = session(
            2,
            "Colour search",
            None,
            Some("look"),
            Some("completed"),
            "",
            (200, 600),
        );
        let failed = session(
            3,
            "Broken",
            None,
            Some("look"),
            Some("failed"),
            "tests failed",
            (300, 950),
        );
        let seen = session(4, "Seen", None, None, Some("completed"), "Done.", (400, 960));
        let mut working = session(5, "Busy", None, Some("look"), Some("completed"), "Done.", (500, 970));
        working.status = AgentStatus::Working;
        let mut away = session(6, "Away", None, Some("look"), Some("completed"), "Done.", (600, 980));
        away.away = true;

        let issues = [
            issue(
                9,
                "Take discounts off",
                "in_review",
                900,
                &[1],
                &["artifacts/discounts.md", "https://github.com/me/shop/pull/40"],
            ),
            issue(14, "Find by colour", "in_progress", 600, &[2], &[]),
        ];
        let replies = [SessionReply {
            environment_id: HERE.into(),
            session_id: sid(2),
            reply: TurnReply {
                id: "e1".into(),
                created: 600,
                reply: "“Red cup” finds four cups now. It also knows crimson.".into(),
            },
        }];

        let all = [&checkout, &search, &failed, &seen, &working, &away];
        let review = ready_to_review(all, &issues, &replies, |_| false);
        let titles: Vec<_> = review.agents.iter().map(|a| a.session.session.title.as_str()).collect();
        assert_eq!(titles, ["Checkout", "Colour search"]);
        assert_eq!(
            review.agents[0].reply.as_deref(),
            Some("Discounts now come off before free delivery is counted.")
        );
        assert_eq!(review.agents[0].documents.len(), 1);
        assert_eq!(review.agents[0].documents[0].path, "discounts.md");
        assert_eq!(review.agents[0].issues.len(), 1);
        assert_eq!(review.agents[0].issues[0].number.get(), 9);
        assert_eq!(
            review.agents[1].reply.as_deref(),
            Some("“Red cup” finds four cups now.")
        );
        assert!(review.issues.is_empty());

        let after_mark = ready_to_review(all, &issues, &replies, |s| s.id() == sid(2));
        let titles: Vec<_> = after_mark
            .agents
            .iter()
            .map(|a| a.session.session.title.as_str())
            .collect();
        assert_eq!(titles, ["Checkout"]);
    }

    #[test]
    fn rule_a_helpers_only_fold_under_listed_starter_and_never_get_own_row() {
        let checkout = session(
            1,
            "Checkout",
            None,
            Some("look"),
            Some("completed"),
            "Ready.",
            (100, 900),
        );
        let totals = session(
            2,
            "Cart totals",
            Some(1),
            None,
            Some("completed"),
            "Percent first.",
            (110, 700),
        );
        let tests = session(
            3,
            "Discount tests",
            Some(1),
            Some("look"),
            Some("completed"),
            "Two tests pass.",
            (120, 800),
        );
        let page = session(
            4,
            "Cart page check",
            Some(3),
            Some("look"),
            Some("completed"),
            "Looks right.",
            (130, 850),
        );
        let failed_kid = session(
            11,
            "Failed kid",
            Some(1),
            Some("look"),
            Some("failed"),
            "Boom.",
            (135, 860),
        );
        let mut working_kid = session(
            12,
            "Busy kid",
            Some(1),
            None,
            Some("completed"),
            "Still running.",
            (136, 870),
        );
        working_kid.status = AgentStatus::Working;

        let looked_parent = session(5, "Looked lead", None, None, Some("completed"), "Earlier.", (50, 500));
        let helper_of_looked = session(
            6,
            "Helper of looked",
            Some(5),
            Some("look"),
            Some("completed"),
            "Done.",
            (140, 750),
        );
        let mut working_parent = session(7, "Working lead", None, None, None, "", (60, 550));
        working_parent.status = AgentStatus::Working;
        let helper_of_working = session(
            8,
            "Helper of working",
            Some(7),
            Some("look"),
            Some("completed"),
            "Done.",
            (150, 760),
        );
        let helper_of_archived = session(
            9,
            "Helper of archived",
            Some(99),
            Some("look"),
            Some("completed"),
            "Done.",
            (160, 770),
        );

        let all = [
            &checkout,
            &totals,
            &tests,
            &page,
            &failed_kid,
            &working_kid,
            &looked_parent,
            &helper_of_looked,
            &working_parent,
            &helper_of_working,
            &helper_of_archived,
        ];
        let review = ready_to_review(all, &[], &[], |_| false);
        let tops: Vec<_> = review.agents.iter().map(|a| a.session.session.title.as_str()).collect();
        assert_eq!(tops, ["Checkout"]);
        let kids: Vec<_> = review.agents[0]
            .children
            .iter()
            .map(|c| c.session.session.title.as_str())
            .collect();
        assert_eq!(kids, ["Cart totals", "Discount tests", "Cart page check"]);

        // Looking at Checkout removes the whole group and none of its helpers come back on their own.
        let after_look = ready_to_review(all, &[], &[], |s| s.id() == sid(1));
        assert!(after_look.agents.is_empty());
    }

    #[test]
    fn rule_c_only_lists_in_review_issues_without_a_person_started_agent() {
        let checkout = session(
            1,
            "Checkout",
            None,
            Some("look"),
            Some("completed"),
            "Done.",
            (100, 900),
        );
        let helper = session(
            2,
            "Helper",
            Some(1),
            Some("look"),
            Some("completed"),
            "Subtask.",
            (110, 850),
        );
        let looked = session(3, "Earlier", None, None, Some("completed"), "Seen.", (90, 800));
        let issues = [
            issue(9, "Take discounts off", "in_review", 900, &[1], &[]),
            issue(10, "Helper-only issue", "in_review", 880, &[2], &[]),
            issue(8, "Archived agent issue", "in_review", 850, &[99], &[]),
            issue(
                6,
                "Say when an order will arrive",
                "in_review",
                700,
                &[],
                &["https://github.com/me/shop/pull/38"],
            ),
            issue(7, "Reviewed by seen agent", "in_review", 800, &[3], &[]),
            issue(14, "Find by colour", "in_progress", 950, &[], &[]),
        ];

        let all = [&checkout, &helper, &looked];
        let review = ready_to_review(all, &issues, &[], |_| false);
        let numbers: Vec<_> = review.issues.iter().map(|i| i.number.get()).collect();
        assert_eq!(numbers, [10, 6]);

        // Looking at Checkout does not bring I-9 back as an issue row.
        let after_seen = ready_to_review(all, &issues, &[], |s| s.id() == sid(1) || s.id() == sid(2));
        let numbers: Vec<_> = after_seen.issues.iter().map(|i| i.number.get()).collect();
        assert_eq!(numbers, [10, 6]);
    }

    #[test]
    fn extracts_first_sentence_without_breaking_decimals_or_filenames() {
        assert_eq!(
            first_sentence("Until today every order paid €4.90. The real price depends on weight."),
            Some("Until today every order paid €4.90.".into())
        );
        assert_eq!(
            first_sentence("Details are in prices.md for review. Next paragraph."),
            Some("Details are in prices.md for review.".into())
        );
        assert_eq!(
            first_sentence("Two tests pass now.…"),
            Some("Two tests pass now.".into())
        );
        assert_eq!(
            first_sentence("已经修好了。下一步跑测试。"),
            Some("已经修好了。".into())
        );
        assert_eq!(first_sentence("   \n  "), None);
    }

    #[test]
    fn matches_pull_request_by_branch_before_issue_link_and_ignores_base() {
        let pulls = [
            pull(40, "feat/discounts", "open", 200),
            pull(35, "feat/discounts", "closed", 100),
            pull(38, "fix/order", "merged", 150),
            pull(12, "main", "open", 300),
        ];
        let i9 = issue(
            9,
            "Discounts",
            "in_review",
            200,
            &[1],
            &["https://github.com/me/shop/pull/38"],
        );
        let found = agent_pull("", Some("feat/discounts"), Some("main"), &[&i9], &pulls).unwrap();
        assert_eq!((found.number, found.state()), (40, Some(PullState::Open)));

        let fallback = agent_pull("main", Some("main"), Some("main"), &[&i9], &pulls).unwrap();
        assert_eq!((fallback.number, fallback.state()), (38, Some(PullState::Merged)));

        let none = agent_pull("main", Some("main"), Some("main"), &[], &pulls);
        assert_eq!(none, None);
    }
}

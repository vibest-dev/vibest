//! What a row of the list says about checks and review, which the TypeScript code does not have.

use serde_json::json;
use vibest_state::pulls::{GitHubRepository, Progress, pull_rows};
use vibest_state::worktrees::{OwnerSession, Worktree};

#[test]
fn an_open_pull_request_says_how_far_its_checks_and_its_review_are() {
    let pull = |number: u64, state: &str, checks: &str, review: Option<&str>| {
        json!({
            "number": number, "title": "Add a cart", "url": "https://github.com/shop/web/pull/1", "state": state,
            "isDraft": false, "additions": 1, "deletions": 0, "updatedAt": "2026-02-03T12:00:00Z",
            "headRefName": "cart", "mergeable": "MERGEABLE", "reviewDecision": review,
            "commits": { "nodes": [{ "commit": { "statusCheckRollup": { "state": checks } } }] }
        })
    };
    let pulls = [
        pull(1, "OPEN", "SUCCESS", Some("APPROVED")),
        pull(2, "OPEN", "PENDING", Some("REVIEW_REQUIRED")),
        pull(3, "OPEN", "FAILURE", None),
        pull(4, "MERGED", "SUCCESS", Some("APPROVED")),
    ];
    let reply = json!({ "data": { "r0": { "pullRequests": { "totalCount": 4, "nodes": pulls } } } });
    let repository = GitHubRepository {
        name: "shop/web".into(),
        worktrees: vec![],
    };
    let (rows, _) = pull_rows(&reply.to_string(), &[repository], &[]).unwrap();
    let progress: Vec<&[Progress]> = rows.iter().map(|row| row.progress.as_slice()).collect();
    assert_eq!(
        progress,
        [
            &[Progress::ChecksPassed, Progress::Approved][..],
            &[Progress::ChecksRunning, Progress::NotReviewed],
            &[],
            &[]
        ]
    );
}

#[test]
fn a_branch_that_several_work_on_names_no_agent() {
    let pull = json!({
        "number": 1, "title": "Add a cart", "url": "https://github.com/shop/web/pull/1", "state": "OPEN",
        "isDraft": false, "additions": 1, "deletions": 0, "updatedAt": "2026-02-03T12:00:00Z",
        "headRefName": "cart", "mergeable": "MERGEABLE", "reviewDecision": null, "commits": { "nodes": [] }
    });
    let reply = json!({ "data": { "r0": { "pullRequests": { "totalCount": 1, "nodes": [pull] } } } });
    let repository = GitHubRepository {
        name: "shop/web".into(),
        worktrees: vec![Worktree {
            path: "/repo".into(),
            branch: Some("cart".into()),
            head: "1111111".into(),
        }],
    };
    let owner = |session_id: &str| OwnerSession {
        session_id: session_id.into(),
        directory: "/repo".into(),
        title: "Fix the cart".into(),
    };
    let agent = |owners: &[OwnerSession]| {
        let (rows, _) = pull_rows(&reply.to_string(), std::slice::from_ref(&repository), owners).unwrap();
        rows[0].agent.clone()
    };
    assert_eq!(agent(&[owner("ses_a"), owner("ses_a")]), Some("Fix the cart".into()));
    assert_eq!(agent(&[owner("ses_a"), owner("ses_b")]), None);
}

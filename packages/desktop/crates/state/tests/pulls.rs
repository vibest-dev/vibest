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
    let page = |nodes| json!({ "totalCount": 3, "nodes": nodes });
    let open = [
        pull(1, "OPEN", "SUCCESS", Some("APPROVED")),
        pull(2, "OPEN", "PENDING", Some("REVIEW_REQUIRED")),
        pull(3, "OPEN", "FAILURE", None),
    ];
    let merged = [pull(4, "MERGED", "SUCCESS", Some("APPROVED"))];
    let reply = json!({ "data": { "r0": {
        "open": page(json!(open)), "merged": page(json!(merged)), "closed": page(json!([])),
    } } });
    let repository = GitHubRepository {
        name: "shop/web".into(),
        worktrees: vec![],
    };
    let list = pull_rows(&reply.to_string(), &[repository], &[]).unwrap();
    let progress: Vec<&[Progress]> = list.rows.iter().map(|row| row.progress.as_slice()).collect();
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
    let empty = json!({ "totalCount": 0, "nodes": [] });
    let reply = json!({ "data": { "r0": {
        "open": { "totalCount": 1, "nodes": [pull] }, "merged": empty, "closed": empty,
    } } });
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
        let list = pull_rows(&reply.to_string(), std::slice::from_ref(&repository), owners).unwrap();
        list.rows[0].agent.clone()
    };
    assert_eq!(agent(&[owner("ses_a"), owner("ses_a")]), Some("Fix the cart".into()));
    assert_eq!(agent(&[owner("ses_a"), owner("ses_b")]), None);
}

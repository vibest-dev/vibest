//! What a row of the list says about checks and review, which the TypeScript code does not have.

use serde_json::json;
use vibest_state::pulls::{GitHubRepository, Progress, pull_rows};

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

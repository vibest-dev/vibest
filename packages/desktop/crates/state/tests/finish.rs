//! What is next for changes and for a pull request, from what git and GitHub say.

use serde_json::{Value, json};
use vibest_api::types::AutomationInfo;
use vibest_state::finish::{
    BranchPull, Changed, ChangesNext, LOOKS, PullNext, branch_pull, changes_next, gh_refused, is_followed, pull_follow,
    pull_next,
};
use vibest_state::pulls::{CheckState, PullCheck, PullCommit, PullDetail, PullState, is_no_failure};

const ON_A_BRANCH: Changed = Changed {
    machine: "m1",
    folder: "/work/shop",
    has_others: false,
    branch: Some("cart"),
    tip: "aaa",
    base: Some("origin/main"),
    has_changes: true,
    has_commits: true,
    is_unpushed: true,
    can_open: true,
    pull: None,
};

fn pull_of_the_branch(state: PullState, tip: &str) -> BranchPull {
    BranchPull {
        title: String::new(),
        number: 12,
        url: "https://github.com/shop/web/pull/12".into(),
        state,
        tip: tip.into(),
    }
}

/// The button, and what the agent of the changes is told.
fn asked(changed: &Changed) -> Option<(&'static str, String)> {
    match changes_next(changed)? {
        ChangesNext::Ask(errand) => Some((errand.label, errand.words)),
        ChangesNext::Show(pull) => Some(("Show", pull.url)),
    }
}

#[test]
fn changes_lead_to_a_pull_request() {
    let words = |changed: &Changed| asked(changed).unwrap_or_default().1;
    assert_eq!(words(&ON_A_BRANCH), "Commit, push and open a pull request.");
    let committed = Changed {
        has_changes: false,
        ..ON_A_BRANCH
    };
    assert_eq!(words(&committed), "Push and open a pull request.");

    let open = pull_of_the_branch(PullState::Draft, "aaa");
    let in_pull = |changed| Changed {
        pull: Some(&open),
        ..changed
    };
    assert_eq!(words(&in_pull(ON_A_BRANCH)), "Commit and push.");
    assert_eq!(words(&in_pull(committed)), "Push.");
    let pushed = Changed {
        is_unpushed: false,
        ..committed
    };
    assert_eq!(asked(&in_pull(pushed)), Some(("Show", open.url.clone())));

    let merged = pull_of_the_branch(PullState::Merged, "aaa");
    let after = |tip| Changed {
        pull: Some(&merged),
        tip,
        ..pushed
    };
    assert_eq!(asked(&after("aaa")), None);
    assert_eq!(words(&after("bbb")), "Push and open a pull request.");
}

#[test]
fn a_pull_request_gets_a_branch_of_its_own() {
    for branch in [Some("main"), None] {
        let changed = Changed { branch, ..ON_A_BRANCH };
        let label = "Commit, push and open a pull request";
        let words = "Commit on a new branch, push it and open a pull request.";
        assert_eq!(asked(&changed), Some((label, words.into())));
        // Elsewhere than on GitHub the client opens none.
        let elsewhere = Changed {
            can_open: false,
            ..changed
        };
        assert_eq!(asked(&elsewhere), Some(("Commit and push", "Commit and push.".into())));
    }
}

#[test]
fn one_agent_for_several_repositories_is_told_which() {
    let one = Changed {
        has_others: true,
        ..ON_A_BRANCH
    };
    let words = |changed: &Changed| asked(changed).unwrap_or_default().1;
    assert_eq!(words(&one), "Commit, push and open a pull request in shop.");
    let on_main = Changed {
        branch: Some("main"),
        ..one
    };
    let new_branch = "Commit on a new branch, push it and open a pull request in shop.";
    assert_eq!(words(&on_main), new_branch);
}

#[test]
fn what_is_next_stays_about_the_same_while_the_agent_works() {
    let about = |changed: &Changed| match changes_next(changed) {
        Some(ChangesNext::Ask(errand)) => errand.about,
        other => panic!("nothing is asked: {other:?}"),
    };
    let committed = Changed {
        has_changes: false,
        branch: Some("cart-2"),
        ..ON_A_BRANCH
    };
    assert_eq!(about(&committed), about(&ON_A_BRANCH));
    let elsewhere = Changed {
        machine: "mini",
        ..ON_A_BRANCH
    };
    assert_ne!(about(&elsewhere), about(&ON_A_BRANCH));
}

#[test]
fn a_new_agent_is_told_where_the_changes_are() {
    let Some(ChangesNext::Ask(errand)) = changes_next(&ON_A_BRANCH) else {
        panic!("nothing is asked");
    };
    let task = "Commit, push and open a pull request.\nThe changes are in /work/shop, on the branch cart.\n";
    assert_eq!((errand.task.as_str(), errand.name.as_str()), (task, "cart"));
}

#[test]
fn a_branch_has_its_newest_pull_request_or_none() {
    let reply = |nodes: Value| json!({ "data": { "r0": { "pullRequests": { "nodes": nodes } } } }).to_string();
    let open = json!([{ "number": 12, "url": "https://github.com/shop/web/pull/12", "state": "OPEN", "isDraft": true,
        "headRefOid": "aaa", "isCrossRepository": false }]);
    let mut of_a_fork = open.clone();
    of_a_fork[0]["isCrossRepository"] = json!(true);
    let pull = pull_of_the_branch(PullState::Draft, "aaa");
    assert_eq!(branch_pull(&reply(open)), Ok(Some(pull)));
    assert_eq!(branch_pull(&reply(of_a_fork)), Ok(None));
    assert_eq!(branch_pull(&reply(json!([]))), Ok(None));
}

fn detail(state: PullState, checks: &[(&str, CheckState)]) -> PullDetail {
    let checks: Vec<_> = checks
        .iter()
        .map(|(name, state)| PullCheck {
            name: (*name).into(),
            state: *state,
        })
        .collect();
    PullDetail {
        number: 12,
        title: "Add a cart".into(),
        url: "https://github.com/shop/web/pull/12".into(),
        state,
        head: "cart".into(),
        base: "main".into(),
        check_count: checks.len(),
        checks,
        body: String::new(),
        author: None,
        additions: 0,
        deletions: 0,
        files: vec![],
        file_count: 0,
        commits: vec![],
        commit_count: 0,
        passed: 0,
        reviews: vec![],
        review_count: 0,
    }
}

/// The reply about a pull request that can be merged in every way, but for this.
fn reply(but: &Value) -> String {
    let mut repository = json!({
        "viewerPermission": "WRITE", "squashMergeAllowed": true, "mergeCommitAllowed": true, "rebaseMergeAllowed": true,
        "pullRequest": { "id": "PR_1", "headRefOid": "aaabbb", "isCrossRepository": false, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN",
            "reviewDecision": null },
    });
    for (name, value) in but.as_object().into_iter().flatten() {
        let is_of_pull = repository.get(name).is_none();
        let of = if is_of_pull {
            &mut repository["pullRequest"]
        } else {
            &mut repository
        };
        of[name] = value.clone();
    }
    json!({ "data": { "r0": repository } }).to_string()
}

fn next(but: &Value, pull: &PullDetail) -> PullNext {
    match pull_next(&reply(but), pull) {
        Ok(Some(next)) => next,
        other => panic!("nothing is next: {other:?}"),
    }
}

#[test]
fn a_pull_request_that_can_be_merged_is_merged_as_the_repository_allows() {
    let green = detail(PullState::Open, &[("test", CheckState::Pass)]);
    let merge = |but: Value| match next(&but, &green) {
        PullNext::Do(act) => (act.mutation, act.question.unwrap_or_default().1),
        other => panic!("not merged: {other:?}"),
    };
    assert_eq!(
        merge(json!({})),
        (
            "mutation { mergePullRequest(input: {pullRequestId: \"PR_1\", mergeMethod: SQUASH, expectedHeadOid: \
             \"aaabbb\"}) { clientMutationId } }"
                .into(),
            "Add a cart goes into main as one commit.".into()
        )
    );
    let no_squash = json!({ "squashMergeAllowed": false });
    assert!(merge(no_squash).0.contains("mergeMethod: MERGE"));
    let only_rebase = json!({ "squashMergeAllowed": false, "mergeCommitAllowed": false });
    assert!(merge(only_rebase).0.contains("mergeMethod: REBASE"));
    let reader = json!({ "viewerPermission": "READ" });
    assert_eq!(next(&reader, &green), PullNext::Wait("Can be merged"));
    // A push came between the page and what GitHub says of its merge.
    let shows = |oid: &str| {
        let commit = PullCommit {
            oid: oid.into(),
            headline: "Add a cart".into(),
            at: 0,
            author: None,
        };
        let shown = PullDetail {
            commits: vec![commit],
            commit_count: 1,
            ..green.clone()
        };
        next(&json!({}), &shown)
    };
    assert!(matches!(shows("aaa"), PullNext::Do(_)));
    assert_eq!(shows("ccc"), PullNext::Wait(LOOKS));
}

#[test]
fn a_pull_request_of_a_fork_is_on_no_branch_of_the_project() {
    let red = detail(PullState::Open, &[("test", CheckState::Fail)]);
    let branch = |is_fork: bool| match next(&json!({ "isCrossRepository": is_fork }), &red) {
        PullNext::Ask(errand) => errand.branch,
        other => panic!("no agent is asked: {other:?}"),
    };
    assert_eq!((branch(false), branch(true)), (Some("cart".into()), None));
}

#[test]
fn a_pull_request_says_what_is_between_it_and_its_merge() {
    let red = [
        ("test", CheckState::Fail),
        ("lint", CheckState::Fail),
        ("docs", CheckState::Pass),
    ];
    let words = |but: Value| match next(&but, &detail(PullState::Open, &red)) {
        PullNext::Ask(errand) => (errand.label, errand.words),
        other => panic!("no agent is asked: {other:?}"),
    };
    let checks = "Fix the failing checks (test, lint) of https://github.com/shop/web/pull/12";
    assert_eq!(words(json!({})), ("Fix the failing checks", checks.into()));
    let conflicts = "Resolve the conflicts with main of https://github.com/shop/web/pull/12";
    let conflicting = json!({ "mergeable": "CONFLICTING", "mergeStateStatus": "DIRTY" });
    assert_eq!(words(conflicting), ("Resolve the conflicts", conflicts.into()));

    let running = detail(PullState::Open, &[("test", CheckState::Pending)]);
    assert_eq!(next(&json!({}), &running), PullNext::Wait("Checks running"));
    let open = detail(PullState::Open, &[]);
    let waits = |status: &str, review: Option<&str>| {
        next(&json!({ "mergeStateStatus": status, "reviewDecision": review }), &open)
    };
    assert_eq!(
        waits("BLOCKED", Some("REVIEW_REQUIRED")),
        PullNext::Wait("Not reviewed")
    );
    let PullNext::Ask(review) = waits("BLOCKED", Some("CHANGES_REQUESTED")) else {
        panic!("no agent is asked to address the review");
    };
    let words = "Address the review of https://github.com/shop/web/pull/12";
    assert_eq!((review.label, review.words.as_str()), ("Address the review", words));
    assert_eq!(waits("UNKNOWN", None), PullNext::Wait(LOOKS));
}

#[test]
fn an_agent_follows_an_open_pull_request_by_an_automation_with_its_name() {
    let open = detail(PullState::Open, &[]);
    let follow = pull_follow(&reply(&json!({})), &open).unwrap();
    assert_eq!(follow.branch.as_deref(), Some("cart"));
    assert!(
        follow
            .words
            .starts_with(&format!("Follow {} until it is merged or closed", open.url))
    );
    assert!(follow.words.contains("\"Follow shop/web#12\""));
    assert!(pull_follow(&reply(&json!({})), &detail(PullState::Draft, &[])).is_some());
    assert!(pull_follow(&reply(&json!({})), &detail(PullState::Merged, &[])).is_none());

    let automation = |name: &str, status: &str| -> AutomationInfo {
        serde_json::from_value(json!({
            "automationId": "aut_000000000001FixtureFixture", "name": name, "projectId": "prj_1",
            "actor": { "type": "user" }, "timeZone": "UTC", "trigger": { "type": "every", "every": "5m" },
            "action": { "type": "prompt", "prompt": "Look at it." }, "status": status, "runCount": 0, "failures": 0,
            "createdAt": 1, "updatedAt": 1
        }))
        .unwrap()
    };
    let is_followed = |name, status| is_followed(&open.url, &[automation(name, status)]);
    assert!(is_followed("Follow shop/web#12", "active"));
    assert!(!is_followed("Follow shop/web#12", "done"));
    assert!(!is_followed("Follow shop/web#1", "active"));
}

#[test]
fn a_draft_becomes_ready_and_a_merged_one_has_nothing_next() {
    let PullNext::Do(ready) = next(&json!({}), &detail(PullState::Draft, &[])) else {
        panic!("a draft is not made ready");
    };
    assert_eq!((ready.label, ready.question), ("Ready for review", None));
    assert_eq!(pull_next(&reply(&json!({})), &detail(PullState::Merged, &[])), Ok(None));
}

#[test]
fn the_conflicts_and_the_failing_checks_of_a_draft_are_repaired_before_it_is_ready() {
    let label = |but: Value, checks| match next(&but, &detail(PullState::Draft, &[("test", checks)])) {
        PullNext::Ask(errand) => errand.label,
        PullNext::Do(act) => act.label,
        PullNext::Wait(why) => why,
    };
    let conflicting = json!({ "mergeable": "CONFLICTING" });
    assert_eq!(label(conflicting, CheckState::Fail), "Resolve the conflicts");
    assert_eq!(label(json!({}), CheckState::Fail), "Fix the failing checks");
    assert_eq!(label(json!({}), CheckState::Pending), "Ready for review");
}

#[test]
fn a_refusal_is_told_in_the_words_of_github() {
    let refused = gh_refused(1, "gh: Pull request is not mergeable\n", None);
    assert_eq!(refused, "Pull request is not mergeable");
    let sign_in = gh_refused(4, "gh: To get started, run: gh auth login", Some("studio"));
    assert_eq!(sign_in, "Run gh auth login on studio");
    let is_grey = [refused, sign_in].map(|notice| is_no_failure(&notice, Some("studio")));
    assert_eq!(is_grey, [false, true]);
}

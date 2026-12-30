//! From a change to a merged pull request, over a vibestd, a git and a gh played from memory.

#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test ends where something is not as it should be"
)]

mod playing;

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use vibest_state::identity::{ProjectKey, RowId};

use serde_json::{Value, json};
use vibest_client::changes_page::{ChangesPage, News};
use vibest_client::exec::{Command, Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch, Section, watch_for};
use vibest_client::store::Page;
use vibest_state::finish::{ChangesNext, PullNext};
use vibest_state::panel_state::{FIRST, PanelItem, TabDrop};
use vibest_state::panel_tabs::{FilePull, PanelFile, PanelTab};
use vibest_state::pulls::PullState;
use vibest_state::split_layout::Side;

use playing::{store_running, until};

const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
const ID: &str = "ses_2ab7c0315001Qm4RtY8uIoPaSd";
const SHOP: &str = "/home/me/shop";
const PULL: &str = "https://github.com/me/shop/pull/14";
const OTHER_PULL: &str = "https://github.com/me/shop/pull/15";

/// A project on GitHub whose agent works.
fn vibestd() -> FakeVibestd {
    FakeVibestd::from_state_fixture(&serde_json::from_str(include_str!("../../state/fixtures/chat.json")).unwrap())
}

fn is(command: &Command, word: &str) -> bool {
    command.argv.iter().any(|arg| arg == word)
}

/// Whether this asks GitHub for something with these words in it.
fn asks(command: &Command, words: &str) -> bool {
    is(command, "graphql") && command.argv.last().is_some_and(|query| query.contains(words))
}

fn said(stdout: impl Into<String>) -> Output {
    Output {
        code: Some(0),
        stdout: stdout.into().into_bytes(),
        ..Output::default()
    }
}

fn replied(repository: &Value) -> Output {
    said(json!({ "data": { "r0": repository } }).to_string())
}

fn tree() -> Output {
    said(format!("worktree {SHOP}\nHEAD aaa\nbranch refs/heads/fix/retry\n"))
}

#[tokio::test]
async fn the_agent_opens_a_pull_request_and_the_page_shows_it_when_the_agent_rests() {
    let is_open = Arc::new(AtomicBool::new(false));
    let opened = is_open.clone();
    let exec = Exec::fake(move |command| {
        let has_changes = !opened.load(Ordering::Relaxed);
        if asks(command, "pullRequests(headRefName: \"fix/retry\"") {
            let pull = json!({ "number": 14, "url": PULL, "state": "OPEN", "isDraft": false, "headRefOid": "bbb",
                "isCrossRepository": false });
            let nodes = if has_changes { json!([]) } else { json!([pull]) };
            replied(&json!({ "pullRequests": { "nodes": nodes } }))
        } else if is(command, "worktree") {
            tree()
        } else if is(command, "--name-status") && !is(command, "--cached") && has_changes {
            said("M\0src/retry.ts\0")
        } else if is(command, "--numstat") && !is(command, "--cached") && has_changes {
            said("1\t1\tsrc/retry.ts\0")
        } else {
            said("")
        }
    });
    let vibestd = vibestd();
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    store.show_tab(PanelTab::Changes);
    let mut changes = ChangesPage::default();
    until(&woken, || {
        changes.poll(&mut store);
        changes.next(&store).is_some()
    })
    .await;
    let Some(ChangesNext::Ask(errand)) = changes.next(&store) else {
        panic!("nothing is asked");
    };
    let agent = changes.worker(&store).map(|session| session.key());
    assert_eq!(agent, Some(RowId::session(LOCAL, ID)));

    let send = format!("POST /api/session/{ID}/send");
    let rests = json!({ "type": "session.status", "eventId": "evt_000000000099FixtureFixture", "createdAt": 99,
        "environmentId": LOCAL, "data": { "status": { "environmentId": LOCAL, "sessionId": ID, "status": "done",
            "git": null } } });
    vibestd.data().answers.insert(send.clone(), json!({ "sessionId": ID }));
    vibestd.data().after.insert(send.clone(), vec![rests]);
    store.send_errand(agent.as_ref(), errand.clone());
    assert!(store.is_under_way(&errand));
    is_open.store(true, Ordering::Relaxed);
    until(&woken, || {
        store.poll();
        changes.poll(&mut store);
        matches!(changes.next(&store), Some(ChangesNext::Show(pull)) if pull.url == PULL)
    })
    .await;
    assert!(!store.is_under_way(&errand));
    let asked = vibestd.asked(&send);
    let words = json!({ "text": "Commit, push and open a pull request." });
    assert_eq!(
        asked.iter().map(|call| call.body.clone()).collect::<Vec<_>>(),
        [Some(words)]
    );
}

#[tokio::test]
async fn a_pull_request_is_merged_or_says_why_not() {
    let (refusal, is_merged) = (
        Arc::new(Mutex::new("gh: Base branch was modified")),
        Arc::new(AtomicBool::new(false)),
    );
    let (refuses, merged) = (refusal.clone(), is_merged.clone());
    let exec = Exec::fake(move |command| {
        if asks(
            command,
            "mergePullRequest(input: {pullRequestId: \"PR_14\", mergeMethod: SQUASH",
        ) {
            let why = *refuses.lock().unwrap();
            merged.store(why.is_empty(), Ordering::Relaxed);
            Output {
                code: Some(i32::from(!why.is_empty())),
                stderr: why.into(),
                ..Output::default()
            }
        } else if asks(command, "mergeStateStatus") {
            replied(&json!({
                "viewerPermission": "WRITE", "squashMergeAllowed": true, "mergeCommitAllowed": true,
                "rebaseMergeAllowed": true, "pullRequest": { "id": "PR_14", "headRefOid": "aaa",
                    "isCrossRepository": false, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": null },
            }))
        } else if is(command, "graphql") {
            let state = if merged.load(Ordering::Relaxed) {
                "MERGED"
            } else {
                "OPEN"
            };
            let none = json!({ "totalCount": 0, "nodes": [] });
            replied(&json!({ "pullRequest": {
                "number": 14, "title": "Wait longer", "url": PULL, "state": state, "isDraft": false, "body": "",
                "author": null, "headRefName": "fix/retry", "baseRefName": "main", "additions": 1, "deletions": 1,
                "files": none, "commits": none, "tip": { "nodes": [] }, "reviews": none,
            } }))
        } else if is(command, "worktree") {
            tree()
        } else {
            said("")
        }
    });
    let (mut store, woken) = store_running(&vibestd(), exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    assert!(store.open_pull(PULL));
    let mut pulls = PullsPage::default();
    let item = Some(store.panel().focused().active());
    until(&woken, || {
        pulls.poll(&store, item, PullsWatch::Live);
        matches!(pulls.page().and_then(|page| page.next.as_ref()), Some(PullNext::Do(act)) if act.label == "Merge")
    })
    .await;
    let Some(PullNext::Do(merge)) = pulls.page().and_then(|page| page.next.clone()) else {
        panic!("it is not merged");
    };
    pulls.act(&store, merge.clone());
    until(&woken, || {
        assert!(!pulls.poll(&store, item, PullsWatch::Live).regroup);
        !pulls.page().unwrap().is_acting()
    })
    .await;
    assert_eq!(
        pulls.page().unwrap().refused.as_deref(),
        Some("Base branch was modified")
    );

    *refusal.lock().unwrap() = "";
    pulls.act(&store, merge);
    until(&woken, || {
        // The tab shows it at once.
        let update = pulls.poll(&store, item, PullsWatch::Live);
        update.regroup && update.states.get(PULL) == Some(&PullState::Merged)
    })
    .await;
    let page = pulls.page().unwrap();
    assert_eq!((page.next.as_ref(), page.refused.as_ref()), (None, None));
}

#[tokio::test]
async fn the_open_pull_requests_are_shown_also_when_github_does_not_answer_for_the_others() {
    let is_back = Arc::new(AtomicBool::new(false));
    let answers = is_back.clone();
    let exec = Exec::fake(move |command| {
        if asks(command, "states: OPEN") {
            let pull = json!({ "number": 14, "title": "Wait longer", "url": PULL, "state": "OPEN", "isDraft": false,
                "additions": 1, "deletions": 1, "updatedAt": "2026-02-03T12:00:00Z", "headRefName": "fix/retry",
                "mergeable": "MERGEABLE", "reviewDecision": null, "commits": { "nodes": [] } });
            replied(&json!({ "pullRequests": { "totalCount": 1, "nodes": [pull] } }))
        } else if is(command, "worktree") {
            tree()
        } else if answers.load(Ordering::Relaxed) {
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        } else {
            Output {
                code: Some(1),
                stderr: "gh: HTTP 502".into(),
                ..Output::default()
            }
        }
    });
    let (mut store, woken) = store_running(&vibestd(), exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    store.show_tab(PanelTab::Prs);
    let item = Some(store.panel().focused().active());
    let mut pulls = PullsPage::default();
    let said = |pulls: &PullsPage| {
        let list = &pulls.list()?.list;
        list.at?;
        let numbers: Vec<u64> = list.value.as_ref()?.rows.iter().map(|row| row.number).collect();
        Some((list.notice.clone(), numbers))
    };
    until(&woken, || {
        pulls.poll(&store, item, PullsWatch::Live);
        said(&pulls).is_some()
    })
    .await;
    assert_eq!(said(&pulls), Some(("GitHub did not answer".into(), vec![14])));

    is_back.store(true, Ordering::Relaxed);
    pulls.refresh(&store);
    until(&woken, || {
        pulls.poll(&store, item, PullsWatch::Live);
        said(&pulls).is_some()
    })
    .await;
    assert_eq!(said(&pulls), Some((String::new(), vec![14])));
    assert!(pulls.is_resting(), "the PRs page refreshes on a timer");
}

#[tokio::test]
async fn overview_reads_pulls_once_without_a_timer_and_again_only_on_change_or_return() {
    let opens = Arc::new(AtomicUsize::new(0));
    let worktrees = Arc::new(AtomicUsize::new(0));
    let count = opens.clone();
    let tree_count = worktrees.clone();
    let exec = Exec::fake(move |command| {
        if asks(command, "states: OPEN") {
            count.fetch_add(1, Ordering::Relaxed);
            let pull = json!({ "number": 14, "title": "Wait longer", "url": PULL, "state": "OPEN", "isDraft": false,
                "additions": 1, "deletions": 1, "updatedAt": "2026-02-03T12:00:00Z", "headRefName": "fix/retry",
                "mergeable": "MERGEABLE", "reviewDecision": null, "commits": { "nodes": [] } });
            replied(&json!({ "pullRequests": { "totalCount": 1, "nodes": [pull] } }))
        } else if is(command, "worktree") {
            tree_count.fetch_add(1, Ordering::Relaxed);
            tree()
        } else {
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        }
    });
    let vibestd = vibestd();
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    assert_eq!(
        store.review_pulls_key(),
        None,
        "no pull request linked on Overview: no read"
    );

    let tab = vibest_state::panel_state::PanelItem::Tab(PanelTab::Prs);
    let mut pulls = PullsPage::default();
    macro_rules! finish {
        ($watch:expr) => {{
            let before = pulls.list().and_then(|list| list.list.at);
            until(&woken, || {
                pulls.poll(&store, Some(&tab), $watch);
                pulls.list().and_then(|list| list.list.at) != before
            })
            .await;
        }};
    }

    finish!(PullsWatch::Once(1));
    assert_eq!(
        (opens.load(Ordering::Relaxed), worktrees.load(Ordering::Relaxed)),
        (1, 1)
    );
    assert!(!pulls.is_resting(), "Overview never starts a refresh timer");
    assert!(!pulls.has_news(&store, Some(&tab), PullsWatch::Once(1)));

    // Unrelated live session activity changes GitHub.owners, which must not trigger another read.
    let owners_before = store.project_place().unwrap().place.owners;
    vibestd.say(&[json!({
        "type": "session.updated",
        "eventId": "evt_000000000098FixtureFixture",
        "createdAt": 1800000001000i64,
        "environmentId": LOCAL,
        "data": {
            "session": {
                "environmentId": LOCAL,
                "sessionId": ID,
                "projectId": "prj_2ab7c0000001ShopShopShopSh",
                "parentSessionId": null,
                "title": "Fix the retry test (renamed)",
                "agent": "general",
                "harness": "claude",
                "provider": null,
                "model": "claude-opus-5-6",
                "variant": "high",
                "runtime": "hc",
                "directory": SHOP,
                "terminal": { "runtime": "hc", "target": { "address": "t1" } },
                "to": [],
                "task": null,
                "execution": null,
                "state": "running",
                "createdAt": 1799996400000i64,
                "activeAt": 1800000001000i64
            }
        }
    })]);
    until(&woken, || {
        store.poll();
        store.project_place().unwrap().place.owners != owners_before
    })
    .await;
    assert!(!pulls.has_news(&store, Some(&tab), PullsWatch::Once(1)));
    pulls.poll(&store, Some(&tab), PullsWatch::Once(1));
    assert_eq!(
        (opens.load(Ordering::Relaxed), worktrees.load(Ordering::Relaxed)),
        (1, 1)
    );
    assert!(!pulls.is_resting());

    // Rows changed: read once again, still no timer.
    finish!(PullsWatch::Once(2));
    assert_eq!(
        (opens.load(Ordering::Relaxed), worktrees.load(Ordering::Relaxed)),
        (2, 2)
    );
    assert!(!pulls.is_resting());

    // Leave Overview, then come back with the same rows: read once on return, still no timer.
    pulls.poll(&store, None, PullsWatch::Once(2));
    assert!(!pulls.is_resting());
    finish!(PullsWatch::Once(2));
    assert_eq!(
        (opens.load(Ordering::Relaxed), worktrees.load(Ordering::Relaxed)),
        (3, 3)
    );
    assert!(!pulls.is_resting());
}

#[tokio::test]
async fn an_action_finishes_after_selecting_another_pull_request_in_the_list() {
    let (refusal, is_merged) = (
        Arc::new(Mutex::new("gh: Base branch was modified")),
        Arc::new(AtomicBool::new(false)),
    );
    let (refuses, merged) = (refusal.clone(), is_merged.clone());
    let exec = Exec::fake(move |command| {
        if asks(
            command,
            "mergePullRequest(input: {pullRequestId: \"PR_14\", mergeMethod: SQUASH",
        ) {
            let why = *refuses.lock().unwrap();
            merged.store(why.is_empty(), Ordering::Relaxed);
            Output {
                code: Some(i32::from(!why.is_empty())),
                stderr: why.into(),
                ..Output::default()
            }
        } else if asks(command, "pullRequest(number: 15)") && asks(command, "mergeStateStatus") {
            replied(&json!({
                "viewerPermission": "WRITE", "squashMergeAllowed": true, "mergeCommitAllowed": true,
                "rebaseMergeAllowed": true, "pullRequest": { "id": "PR_15", "headRefOid": "bbb",
                    "isCrossRepository": false, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": null },
            }))
        } else if asks(command, "mergeStateStatus") {
            replied(&json!({
                "viewerPermission": "WRITE", "squashMergeAllowed": true, "mergeCommitAllowed": true,
                "rebaseMergeAllowed": true, "pullRequest": { "id": "PR_14", "headRefOid": "aaa",
                    "isCrossRepository": false, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": null },
            }))
        } else if asks(command, "pullRequest(number: 15)") {
            let none = json!({ "totalCount": 0, "nodes": [] });
            replied(&json!({ "pullRequest": {
                "number": 15, "title": "Another pull", "url": OTHER_PULL, "state": "OPEN", "isDraft": false, "body": "",
                "author": null, "headRefName": "feat/other", "baseRefName": "main", "additions": 2, "deletions": 1,
                "files": none, "commits": none, "tip": { "nodes": [] }, "reviews": none,
            } }))
        } else if asks(command, "pullRequest(number: 14)") {
            let state = if merged.load(Ordering::Relaxed) {
                "MERGED"
            } else {
                "OPEN"
            };
            let none = json!({ "totalCount": 0, "nodes": [] });
            replied(&json!({ "pullRequest": {
                "number": 14, "title": "Wait longer", "url": PULL, "state": state, "isDraft": false, "body": "",
                "author": null, "headRefName": "fix/retry", "baseRefName": "main", "additions": 1, "deletions": 1,
                "files": none, "commits": none, "tip": { "nodes": [] }, "reviews": none,
            } }))
        } else if asks(command, "pullRequests(") {
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        } else if is(command, "worktree") {
            tree()
        } else {
            said("")
        }
    });
    let (mut store, woken) = store_running(&vibestd(), exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    assert!(store.open_pull(PULL));
    let mut pulls = PullsPage::default();
    let prs = PanelItem::Tab(PanelTab::Prs);
    until(&woken, || {
        pulls.poll(&store, Some(&prs), PullsWatch::Live);
        matches!(pulls.page().and_then(|page| page.next.as_ref()), Some(PullNext::Do(act)) if act.label == "Merge")
    })
    .await;
    let Some(PullNext::Do(merge)) = pulls.page().and_then(|page| page.next.clone()) else {
        panic!("it is not merged");
    };

    // Start Merge on #14, then immediately select #15 in the list beside it.
    pulls.act(&store, merge.clone());
    assert!(store.open_pull(OTHER_PULL));
    let mut refused = vec![];
    until(&woken, || {
        let update = pulls.poll(&store, Some(&prs), PullsWatch::Live);
        refused.extend(update.refused);
        !refused.is_empty()
    })
    .await;
    assert_eq!(
        refused,
        vec![("Couldn't merge #14".into(), "Base branch was modified".into())]
    );
    assert_eq!(pulls.pull().map(|pull| pull.url.as_str()), Some(OTHER_PULL));
    assert_eq!(pulls.page().unwrap().refused, None);

    // Returning to #14 keeps why the last action was refused even after the detail reloads with the Merge button,
    // and a retry succeeds after switching away.
    assert!(store.open_pull(PULL));
    until(&woken, || {
        pulls.poll(&store, Some(&prs), PullsWatch::Live);
        pulls.page().is_some_and(|page| {
            page.detail.value.is_some() && matches!(page.next.as_ref(), Some(PullNext::Do(act)) if act.label == "Merge")
        })
    })
    .await;
    assert_eq!(
        pulls.page().unwrap().refused.as_deref(),
        Some("Base branch was modified")
    );
    *refusal.lock().unwrap() = "";
    pulls.act(&store, merge);
    assert!(store.open_pull(OTHER_PULL));
    let mut saw_merged = false;
    until(&woken, || {
        let update = pulls.poll(&store, Some(&prs), PullsWatch::Live);
        if update.regroup && update.states.get(PULL) == Some(&PullState::Merged) {
            saw_merged = true;
        }
        saw_merged
    })
    .await;
    assert_eq!(pulls.pull().map(|pull| pull.url.as_str()), Some(OTHER_PULL));
}

#[tokio::test]
async fn a_hidden_open_pull_request_does_not_ask_github_while_the_list_loads_for_another_tab() {
    let asked_detail = Arc::new(AtomicBool::new(false));
    let detail_seen = asked_detail.clone();
    let exec = Exec::fake(move |command| {
        if asks(command, "pullRequest(number:") {
            detail_seen.store(true, Ordering::Relaxed);
            said("")
        } else if asks(command, "states: OPEN") {
            let pull = json!({ "number": 14, "title": "Wait longer", "url": PULL, "state": "OPEN", "isDraft": false,
                "additions": 1, "deletions": 1, "updatedAt": "2026-02-03T12:00:00Z", "headRefName": "fix/retry",
                "mergeable": "MERGEABLE", "reviewDecision": null, "commits": { "nodes": [] } });
            replied(&json!({ "pullRequests": { "totalCount": 1, "nodes": [pull] } }))
        } else if asks(command, "pullRequests(") {
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        } else if is(command, "worktree") {
            tree()
        } else {
            said("")
        }
    });
    let (mut store, woken) = store_running(&vibestd(), exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    assert!(store.open_pull(PULL));
    // Switch away to Issues so PRs tab is hidden, while PR #14 stays remembered in lists.open(Prs).
    store.show_tab(PanelTab::Issues);
    assert!(!store.shows(PanelTab::Prs));
    let mut pulls = PullsPage::default();
    let prs = PanelItem::Tab(PanelTab::Prs);
    until(&woken, || {
        pulls.poll(&store, Some(&prs), PullsWatch::Live);
        pulls.list().is_some_and(|list| list.list.at.is_some())
    })
    .await;
    assert!(!asked_detail.load(Ordering::Relaxed));
}

#[tokio::test]
async fn returning_to_changes_reads_a_diff_invalidated_while_hidden() {
    let pushed = Arc::new(AtomicBool::new(false));
    let is_pushed = pushed.clone();
    let exec = Exec::fake(move |command| {
        let after = is_pushed.load(Ordering::Relaxed);
        if is(command, "repos/me/shop/pulls/14") {
            let diff = if after {
                "diff --git a/a.rs b/a.rs\n+after\n"
            } else {
                "diff --git a/a.rs b/a.rs\n+before\n"
            };
            said(diff)
        } else if asks(command, "mergeStateStatus") {
            replied(&json!({
                "viewerPermission": "WRITE", "squashMergeAllowed": true, "mergeCommitAllowed": true,
                "rebaseMergeAllowed": true, "pullRequest": { "id": "PR_14", "headRefOid": if after { "bbb" } else { "aaa" },
                    "isCrossRepository": false, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": null },
            }))
        } else if asks(command, "pullRequest(number: 14)") {
            let none = json!({ "totalCount": 0, "nodes": [] });
            replied(&json!({ "pullRequest": {
                "number": 14, "title": "Wait longer", "url": PULL, "state": "OPEN", "isDraft": false, "body": "",
                "author": null, "headRefName": "fix/retry", "baseRefName": "main",
                "additions": if after { 2 } else { 1 }, "deletions": 1,
                "files": none, "commits": none, "tip": { "nodes": [] }, "reviews": none,
            } }))
        } else if asks(command, "pullRequests(") {
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        } else if is(command, "worktree") {
            tree()
        } else {
            said("")
        }
    });
    let (mut store, woken) = store_running(&vibestd(), exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    assert!(store.open_pull(PULL));
    let mut pulls = PullsPage::default();
    let prs = PanelItem::Tab(PanelTab::Prs);
    pulls.poll(&store, Some(&prs), PullsWatch::Live);
    pulls.show_section(&store, Section::Changes);
    until(&woken, || {
        pulls.poll(&store, Some(&prs), PullsWatch::Live);
        pulls.page().is_some_and(|page| {
            page.detail.value.is_some() && matches!(&page.patch, Patch::Read(diff) if diff.contains("+before"))
        })
    })
    .await;

    // Refresh after another push, then switch to Issues while GitHub answers.
    pushed.store(true, Ordering::Relaxed);
    pulls.refresh_page(&store);
    store.show_tab(PanelTab::Issues);
    until(&woken, || {
        pulls.poll(&store, Some(&prs), PullsWatch::Live);
        matches!(pulls.page().map(|page| &page.patch), Some(Patch::Unread))
    })
    .await;

    // Returning to PRs reads the invalidated diff at once instead of waiting for the next refresh.
    store.show_tab(PanelTab::Prs);
    until(&woken, || {
        pulls.poll(&store, Some(&prs), PullsWatch::Live);
        matches!(
            pulls.page().map(|page| &page.patch),
            Some(Patch::Read(diff)) if diff.contains("+after")
        )
    })
    .await;
}

#[tokio::test]
async fn overview_beside_a_kept_pull_request_watches_the_list_once_and_ignores_hidden_pull_state_changes() {
    let opens = Arc::new(AtomicUsize::new(0));
    let count = opens.clone();
    let exec = Exec::fake(move |command| {
        if asks(command, "states: OPEN") {
            count.fetch_add(1, Ordering::Relaxed);
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        } else if asks(command, "states: MERGED") {
            let pull = json!({ "number": 14, "title": "Wait longer", "url": PULL, "state": "MERGED", "isDraft": false,
                "additions": 1, "deletions": 1, "updatedAt": "2026-02-03T12:00:00Z", "headRefName": "fix/retry" });
            replied(&json!({ "pullRequests": { "totalCount": 1, "nodes": [pull] } }))
        } else if is(command, "worktree") {
            tree()
        } else {
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        }
    });
    let vibestd = vibestd();
    vibestd.data().answers.insert(
        format!("GET /api/issue {LOCAL}"),
        json!({
            "data": [{
                "issueId": "iss_000000000014FixtureFixture",
                "projectId": "prj_2ab7c0000001ShopShopShopSh",
                "number": 14,
                "title": "Wait longer",
                "status": "in_review",
                "sessions": [],
                "artifacts": [PULL],
                "createdAt": 1,
                "updatedAt": 2
            }],
            "cursor": {}
        }),
    );
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    until(&woken, || {
        store.poll();
        store.review_pulls_key().is_some()
    })
    .await;

    // Remember PR #14 as open inside the PRs tab, then show Overview beside a kept PR #15 tab in a split.
    assert!(store.open_pull(PULL));
    let kept = PanelItem::File(PanelFile {
        path: OTHER_PULL.into(),
        pull: Some(Box::new(FilePull::new(15, PullState::Open))),
        ..PanelFile::default()
    });
    store.open_item(kept.clone(), true);
    store.change_panel(|panel| {
        panel.layout.move_tab(&kept, FIRST, TabDrop::Edge(Side::Right));
        panel.layout.tree.focus(FIRST);
        panel.open_item(PanelItem::Tab(PanelTab::Overview), true);
    });
    assert!(store.shows(PanelTab::Overview));
    assert!(!store.shows(PanelTab::Prs));
    assert!(store.panel().layout.visible().any(|item| item.same(&kept)));
    let key = store.review_pulls_key().unwrap();

    let prs = PanelItem::Tab(PanelTab::Prs);
    assert_eq!(
        watch_for(&store, Some(&prs)),
        PullsWatch::Once(key),
        "a kept pull request beside Overview must not put the list on a timer"
    );
    assert_eq!(watch_for(&store, Some(&kept)), PullsWatch::Live);

    // Reading the list updates the hidden PR #14 state from Open to Merged; Overview must not re-read because of it.
    let mut pulls = PullsPage::default();
    let mut states = std::collections::HashMap::new();
    until(&woken, || {
        let update = pulls.poll(&store, Some(&prs), PullsWatch::Once(key));
        states.extend(update.states);
        pulls.list().is_some_and(|list| list.list.at.is_some())
    })
    .await;
    assert_eq!(states.get(PULL), Some(&PullState::Merged));
    store.change_panel(|panel| panel.set_pull_states(&states));
    assert_eq!(
        store
            .panel()
            .lists
            .open(PanelTab::Prs)
            .and_then(|file| file.pull.as_ref())
            .map(|pull| pull.state),
        Some(PullState::Merged)
    );
    assert!(!pulls.has_news(&store, Some(&prs), PullsWatch::Once(key)));
    pulls.poll(&store, Some(&prs), PullsWatch::Once(key));
    assert_eq!(opens.load(Ordering::Relaxed), 1);
    assert!(!pulls.is_resting());

    // A visible Issues tab with pull links still gets Live; returning to Overview returns to Once.
    store.change_panel(|panel| {
        panel.layout.tree.focus(FIRST);
        panel.open_item(PanelItem::Tab(PanelTab::Issues), true);
    });
    assert_eq!(watch_for(&store, Some(&prs)), PullsWatch::Live);
    store.change_panel(|panel| {
        panel.layout.tree.focus(FIRST);
        panel.open_item(PanelItem::Tab(PanelTab::Overview), true);
    });
    assert_eq!(watch_for(&store, Some(&prs)), PullsWatch::Once(key));
}

#[tokio::test]
async fn refreshing_changes_picks_up_a_remote_added_while_open() {
    let mut fixture: Value = serde_json::from_str(include_str!("../../state/fixtures/chat.json")).unwrap();
    let project_with_remote = fixture["steps"][2]["lists"]["projects"][0].clone();
    fixture["steps"][2]["lists"]["projects"][0]["repositories"][0]["identity"] = Value::Null;
    let has_remote_base = Arc::new(AtomicBool::new(false));
    let pull_queries = Arc::new(AtomicUsize::new(0));
    let remote_base = has_remote_base.clone();
    let queries = pull_queries.clone();
    let exec = Exec::fake(move |command| {
        if asks(command, "pullRequests(headRefName: \"fix/retry\"") {
            queries.fetch_add(1, Ordering::Relaxed);
            replied(&json!({ "pullRequests": { "nodes": [] } }))
        } else if is(command, "worktree") {
            tree()
        } else if is(command, "--format=%(refname)%09%(symref)") {
            match remote_base.load(Ordering::Relaxed) {
                true => said("refs/remotes/origin/main\t\n"),
                false => said("refs/heads/main\t\n"),
            }
        } else if is(command, "--name-status") && !is(command, "--cached") {
            said("M\0src/retry.ts\0")
        } else if is(command, "--numstat") && !is(command, "--cached") {
            said("1\t1\tsrc/retry.ts\0")
        } else {
            said("")
        }
    });
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::Folder {
        environment_id: LOCAL.into(),
        directory: SHOP.into(),
    }));
    store.show_tab(PanelTab::Changes);
    let mut changes = ChangesPage::default();
    until(&woken, || {
        store.poll();
        changes.poll(&mut store);
        changes.read().is_some()
    })
    .await;
    assert!(changes.next(&store).is_none());

    has_remote_base.store(true, Ordering::Relaxed);
    vibestd.data().answers.insert(
        format!("GET /api/project {LOCAL}"),
        json!({ "data": [project_with_remote], "cursor": {} }),
    );
    changes.refresh(&store);
    until(&woken, || {
        store.poll();
        changes.poll(&mut store);
        changes.next(&store).is_some()
    })
    .await;
    let Some(ChangesNext::Ask(errand)) = changes.next(&store) else {
        panic!("expected push and pull request action after remote was added");
    };
    assert_eq!(errand.label, "Commit, push and open a pull request");

    let queries_while_shown = pull_queries.load(Ordering::Relaxed);
    changes.commit(&store, "Ship fix");
    store.show_tab(PanelTab::Overview);
    let mut committed = vec![];
    until(&woken, || {
        store.poll();
        committed.extend(changes.poll(&mut store));
        !changes.is_committing()
    })
    .await;
    assert!(
        committed
            .iter()
            .any(|news| matches!(news, News::Committed(m) if m == "Ship fix"))
    );
    tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    store.poll();
    assert!(changes.poll(&mut store).is_empty());
    assert!(!changes.has_news(&store));
    assert_eq!(pull_queries.load(Ordering::Relaxed), queries_while_shown);
}

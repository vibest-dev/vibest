//! Verifies that a pull request opened for a project member on another computer reads, diffs, and acts on that exact
//! computer rather than the active conversation's computer.

#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test ends where something is not as it should be"
)]

mod playing;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use vibest_client::exec::{Command, Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch, Section};
use vibest_client::store::Page;
use vibest_state::finish::PullNext;
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FilePull, PanelFile};
use vibest_state::pulls::PullState;

use playing::{store_running, until};

const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
const REMOTE: &str = "00000000-0000-4000-8000-000000000002";
const REMOTE_PROJ: &str = "prj_2ab7c0000002ShopShopShopSh";
const REMOTE_HC: &str = "studio-hc";
const PULL: &str = "https://github.com/me/shop/pull/14";

fn two_computer_vibestd() -> FakeVibestd {
    let fixture = json!({
        "steps": [
            {
                "inventory": {
                    "environmentId": LOCAL,
                    "data": [{
                        "name": "studio",
                        "environmentId": REMOTE,
                        "target": { "type": "ssh", "destination": "studio" },
                        "status": "connected",
                        "here": [{ "runtime": "hc", "visible": true, "as": REMOTE_HC }]
                    }]
                }
            },
            {
                "event": {
                    "type": "server.connected",
                    "data": { "stream": "s1" },
                    "eventId": "evt_000000000001FixtureFixture",
                    "createdAt": 1,
                    "environmentId": LOCAL
                },
                "now": 1800000000000i64
            },
            {
                "lists": {
                    "environmentId": LOCAL,
                    "projects": [{
                        "projectId": "prj_2ab7c0000001ShopShopShopSh",
                        "directory": "/home/me/shop",
                        "archivedAt": null,
                        "repositories": [{ "path": "/home/me/shop", "identity": "github.com/me/shop" }]
                    }],
                    "sessions": [{
                        "environmentId": LOCAL,
                        "sessionId": "ses_2ab7c0315001Qm4RtY8uIoPaSd",
                        "projectId": "prj_2ab7c0000001ShopShopShopSh",
                        "parentSessionId": null,
                        "title": "Local work",
                        "agent": "general",
                        "harness": "claude",
                        "provider": null,
                        "model": null,
                        "variant": null,
                        "runtime": "hc",
                        "directory": "/home/me/shop",
                        "terminal": { "runtime": "hc", "target": { "address": "t1" } },
                        "to": [],
                        "task": null,
                        "execution": null,
                        "state": "running",
                        "createdAt": 1799996400000i64,
                        "activeAt": 1799996400000i64
                    }],
                    "statuses": []
                }
            },
            {
                "event": {
                    "type": "server.connected",
                    "data": { "stream": "s2" },
                    "eventId": "evt_000000000002FixtureFixture",
                    "createdAt": 2,
                    "environmentId": REMOTE
                },
                "now": 1800000000000i64
            },
            {
                "lists": {
                    "environmentId": REMOTE,
                    "projects": [{
                        "projectId": REMOTE_PROJ,
                        "directory": "/srv/me/shop",
                        "archivedAt": null,
                        "repositories": [{ "path": "/srv/me/shop", "identity": "github.com/me/shop" }]
                    }],
                    "sessions": [],
                    "statuses": []
                }
            }
        ]
    });
    FakeVibestd::from_state_fixture(&fixture)
}

fn is(command: &Command, word: &str) -> bool {
    command.argv.iter().any(|arg| arg == word)
}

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

#[tokio::test]
async fn remote_pull_opened_from_overview_reads_diffs_and_acts_on_its_own_computer() {
    let seen_pull_on = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
    let seen_diff_on = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
    let seen_act_on = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
    let merged = Arc::new(AtomicBool::new(false));

    let (pull_log, diff_log, act_log, is_merged) = (
        seen_pull_on.clone(),
        seen_diff_on.clone(),
        seen_act_on.clone(),
        merged.clone(),
    );
    let exec = Exec::fake(move |command| {
        if asks(command, "mergePullRequest(") {
            act_log.lock().unwrap().push(command.on.clone());
            is_merged.store(true, Ordering::Relaxed);
            said("{}")
        } else if is(command, "repos/me/shop/pulls/14") {
            diff_log.lock().unwrap().push(command.on.clone());
            said("diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs\n@@ -1 +1 @@\n-old\n+new\n")
        } else if asks(command, "mergeStateStatus") {
            pull_log.lock().unwrap().push(command.on.clone());
            replied(&json!({
                "viewerPermission": "WRITE",
                "squashMergeAllowed": true,
                "mergeCommitAllowed": true,
                "rebaseMergeAllowed": true,
                "pullRequest": {
                    "id": "PR_14",
                    "headRefOid": "aaa",
                    "isCrossRepository": false,
                    "mergeable": "MERGEABLE",
                    "mergeStateStatus": "CLEAN",
                    "reviewDecision": null
                }
            }))
        } else if asks(command, "pullRequest(number:") {
            pull_log.lock().unwrap().push(command.on.clone());
            let state = if is_merged.load(Ordering::Relaxed) {
                "MERGED"
            } else {
                "OPEN"
            };
            let none = json!({ "totalCount": 0, "nodes": [] });
            replied(&json!({
                "pullRequest": {
                    "number": 14,
                    "title": "Remote change",
                    "url": PULL,
                    "state": state,
                    "isDraft": false,
                    "body": "",
                    "author": null,
                    "headRefName": "feat/remote",
                    "baseRefName": "main",
                    "additions": 1,
                    "deletions": 1,
                    "files": none,
                    "commits": none,
                    "tip": { "nodes": [] },
                    "reviews": none
                }
            }))
        } else if is(command, "worktree") {
            said("worktree /srv/me/shop\nHEAD aaa\nbranch refs/heads/feat/remote\n")
        } else {
            replied(&json!({ "pullRequests": { "totalCount": 0, "nodes": [] } }))
        }
    });

    let vibestd = two_computer_vibestd();
    let (mut store, woken) = store_running(&vibestd, exec).await;
    let project = ProjectKey::repository("github.com/me/shop");
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        store.group_of(&project).is_some_and(|group| {
            group
                .members
                .iter()
                .any(|m| m.place.environment_id == REMOTE && m.project.id() == REMOTE_PROJ)
        })
    })
    .await;
    store.open(Page::Project(project));
    assert_eq!(store.project_place().unwrap().place.environment_id, LOCAL);

    let github = store
        .github_for(store.group().unwrap(), REMOTE, REMOTE_PROJ)
        .unwrap()
        .unwrap();
    let file = PanelFile {
        path: PULL.into(),
        on: github.on,
        pull: Some(Box::new(FilePull {
            number: 14,
            state: PullState::Open,
            environment_id: Some(REMOTE.into()),
            project_id: Some(REMOTE_PROJ.into()),
        })),
        ..PanelFile::default()
    };
    store.open_item(PanelItem::File(file), false);

    let mut pulls = PullsPage::default();
    let item = store.panel().focused().active().clone();
    until(&woken, || {
        pulls.poll(&store, Some(&item), PullsWatch::Live);
        matches!(
            pulls.page().and_then(|page| page.next.as_ref()),
            Some(PullNext::Do(act)) if act.label == "Merge"
        )
    })
    .await;
    assert_eq!(pulls.on(), Some(REMOTE_HC));
    assert_eq!(pulls.pull_environment_id(), Some(REMOTE));

    pulls.show_section(&store, Section::Changes);
    until(&woken, || {
        pulls.poll(&store, Some(&item), PullsWatch::Live);
        matches!(pulls.page().map(|page| &page.patch), Some(Patch::Read(_)))
    })
    .await;

    let Some(PullNext::Do(merge)) = pulls.page().and_then(|page| page.next.clone()) else {
        panic!("expected Merge action");
    };
    pulls.act(&store, merge);
    until(&woken, || {
        let update = pulls.poll(&store, Some(&item), PullsWatch::Live);
        update.states.get(PULL) == Some(&PullState::Merged)
    })
    .await;

    let pull_machines = seen_pull_on.lock().unwrap().clone();
    let diff_machines = seen_diff_on.lock().unwrap().clone();
    let act_machines = seen_act_on.lock().unwrap().clone();
    assert!(!pull_machines.is_empty());
    assert!(pull_machines.iter().all(|on| on.as_deref() == Some(REMOTE_HC)));
    assert_eq!(diff_machines, vec![Some(REMOTE_HC.to_owned())]);
    assert_eq!(act_machines, vec![Some(REMOTE_HC.to_owned())]);
}

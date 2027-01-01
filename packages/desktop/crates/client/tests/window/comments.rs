//! Pull request and Markdown document comments: default recipients, persistence and sending one message to an agent.

use std::sync::{Arc, Mutex};

use serde_json::json;
use vibest_client::changes_page::ChangesPage;
use vibest_client::exec::{Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::files_page::FilesPage;
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch, Section};
use vibest_client::store::{Page, Store, doc_review_key, pull_review_key};
use vibest_state::changes::{GroupKind, Selection};
use vibest_state::comments::{Comment, Line, Lines, Side, split_file_patches};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FileProject, FilePull, PanelFile};
use vibest_state::pulls::PullState;
use vibest_ui::comments::CommentBox;

use super::{PATCH, changes_of, comment, fixture, follow, github, store_running, until};

const PR_PATCH: &str = "diff --git a/app/cart.go b/app/cart.go
index 1111111..2222222 100644
--- a/app/cart.go
+++ b/app/cart.go
@@ -1,3 +1,4 @@
 package app
 
-var total = sum(items)
+var total = sum(items) - sum(discounts)
+var freeDelivery = total >= 25
";

#[tokio::test]
async fn pull_request_comments_send_one_message_to_the_branch_agent_without_writing_to_github() {
    let mut machines = fixture("machines");
    let sessions = machines["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    let branch_session = sessions
        .iter_mut()
        .find(|session| session["title"] == "Fix slow session list")
        .unwrap();
    branch_session["directory"] = json!("/trees/tab-close");
    let vibestd = FakeVibestd::from_state_fixture(&machines);
    let detail = github("pullDetail");
    let patch = Arc::new(Mutex::new(PR_PATCH.to_string()));
    let now_patch = patch.clone();
    let mut_calls = Arc::new(Mutex::new(Vec::<Vec<String>>::new()));
    let calls = mut_calls.clone();
    let exec = Exec::fake(move |command| {
        calls.lock().unwrap().push(command.argv.clone());
        let is_diff = command.argv.last().is_some_and(|last| last.starts_with("repos/"));
        let is_worktree = command.argv.iter().any(|arg| arg == "worktree");
        let stdout = if is_diff {
            now_patch.lock().unwrap().clone()
        } else if is_worktree {
            "worktree /work\nHEAD 1111111\nbranch refs/heads/main\n\nworktree /trees/tab-close\nHEAD 2222222\nbranch refs/heads/tab-close\n"
                .into()
        } else {
            detail.clone()
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));
    let url = "https://github.com/acme/vibest/pull/25";
    let pull = PanelFile {
        path: url.into(),
        pull: Some(Box::new(FilePull::new(25, PullState::Open))),
        ..PanelFile::default()
    };
    store.open_item(PanelItem::File(pull), true);
    let mut pulls = PullsPage::default();
    until(&woken, || {
        pulls.poll(&store, Some(store.panel().focused().active()), PullsWatch::Live);
        pulls.page().is_some_and(|page| page.detail.value.is_some())
    })
    .await;
    pulls.show_section(&store, Section::Changes);
    until(&woken, || {
        pulls.poll(&store, Some(store.panel().focused().active()), PullsWatch::Live);
        matches!(pulls.page().unwrap().patch, Patch::Read(_))
    })
    .await;

    let agent = pulls.agent(&store).unwrap().clone();
    assert_eq!(agent.session.title.as_str(), "Fix slow session list");
    let send = format!("POST /api/session/{}/send", agent.id());
    vibestd.data().answers.insert(
        send.clone(),
        json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() }),
    );
    let key = pull_review_key(url);
    let files = split_file_patches(PR_PATCH);
    let mut first = Comment::on_diff(
        "app/cart.go".into(),
        Lines {
            start: Line {
                side: Side::New,
                number: 3,
            },
            end: Line {
                side: Side::New,
                number: 4,
            },
        },
        files[0].1,
    )
    .unwrap();
    first.text = "Clamp negative totals to zero.".into();
    store.write_comment(&key, first);
    store.keep_writing_comment(&key);

    // A new line was pushed above before sending.
    *patch.lock().unwrap() = PR_PATCH.replace("+1,4 @@\n", "+1,5 @@\n+// Cart helpers\n");
    pulls.send_comments(&mut store);
    until(&woken, || {
        store.poll();
        !store.is_sending_comments(&key)
    })
    .await;

    let asked = vibestd.asked(&send);
    assert_eq!(asked.len(), 1);
    let text = asked[0].body.as_ref().unwrap()["text"].as_str().unwrap();
    assert!(text.contains("pull request #25"));
    assert!(text.contains("app/cart.go, lines 4-5:"));
    assert!(text.contains("Clamp negative totals to zero."));
    assert!(store.review(&key).unwrap().unsent().is_empty());
    // Nothing was posted to GitHub.
    assert!(
        mut_calls
            .lock()
            .unwrap()
            .iter()
            .all(|argv| !argv.iter().any(|arg| arg.contains("mutation") || arg == "POST"))
    );
}

#[tokio::test]
async fn markdown_document_comments_route_to_the_writer_and_quote_the_words() {
    let mut focus = fixture("focus");
    focus["issues"]["00000000-0000-4000-8000-000000000001"][0]["artifacts"] = json!(["artifacts/plan.md"]);
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let doc = Arc::new(Mutex::new(
        "# Delivery Plan\n\nKeep the checkout button visible while scrolling.\n".to_string(),
    ));
    let read_doc = doc.clone();
    let exec = Exec::fake(move |command| {
        let is_file = command.argv.last().is_some_and(|arg| arg.ends_with("plan.md"));
        let stdout = if is_file {
            read_doc.lock().unwrap().clone()
        } else {
            String::new()
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let file = PanelFile {
        path: "/home/.vibest/projects/prj_00000000000bFixtureFixture/artifacts/plan.md".into(),
        project: Some(FileProject {
            directory: "/home/.vibest/projects/prj_00000000000bFixtureFixture".into(),
            label: "cards".into(),
        }),
        ..PanelFile::default()
    };
    store.open_file(file.clone(), None);
    let mut files = FilesPage::default();
    let item = Some(store.panel().focused().active().clone());
    until(&woken, || {
        files.poll(&store, item.as_ref());
        files.file().is_some()
    })
    .await;

    // Issue 2 links artifacts/plan.md and session Helper A (`ses_000000000015FixtureFixture`).
    let agent = files.agent(&store).unwrap().clone();
    assert_eq!(agent.session.title.as_str(), "Helper A");

    let send = format!("POST /api/session/{}/send", agent.id());
    vibestd.data().answers.insert(
        send.clone(),
        json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() }),
    );
    let body = doc.lock().unwrap().clone();
    let quote = "Keep the checkout button visible";
    let start = body.find(quote).unwrap();
    let key = doc_review_key(&file);
    let mut comment = Comment::on_passage("plan.md".into(), quote.into(), start..start + quote.len(), &body).unwrap();
    comment.text = "Test this on mobile viewports too.".into();
    store.write_comment(&key, comment);
    store.keep_writing_comment(&key);

    files.send_comments(&mut store);
    until(&woken, || {
        store.poll();
        !store.is_sending_comments(&key)
    })
    .await;

    let asked = vibestd.asked(&send);
    assert_eq!(asked.len(), 1);
    let text = asked[0].body.as_ref().unwrap()["text"].as_str().unwrap();
    assert_eq!(
        text,
        format!(
            "Please go through these comments on {}.\n\nplan.md:\n> Keep the checkout button visible\nTest this on mobile viewports too.\n",
            file.path
        )
    );
    assert!(store.review(&key).unwrap().unsent().is_empty());
    assert_eq!(store.unsent_comments_on(&file), 0);
}

#[tokio::test]
async fn half_written_comments_survive_reopening_and_switching_kept_documents() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, _) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    let doc_a = "# A\n\nAlpha words here.\n";
    let doc_b = "# B\n\nBeta words here.\n";
    let key_a = doc_review_key(&PanelFile {
        path: "/work/a.md".into(),
        ..PanelFile::default()
    });
    let key_b = doc_review_key(&PanelFile {
        path: "/work/b.md".into(),
        ..PanelFile::default()
    });

    let mut ca = Comment::on_passage("a.md".into(), "Alpha".into(), 5..10, doc_a).unwrap();
    ca.text = "Half-written on A".into();
    store.write_comment(&key_a, ca);

    let mut cb = Comment::on_passage("b.md".into(), "Beta".into(), 5..9, doc_b).unwrap();
    cb.text = "Half-written on B".into();
    store.write_comment(&key_b, cb);

    // Reopening A with a fresh empty CommentBox loads A's half-written text instead of overwriting it with "".
    let mut box_a = CommentBox::default();
    box_a.poll(&mut store, &key_a);
    assert_eq!(box_a.words(), "Half-written on A");
    assert_eq!(
        store.review(&key_a).unwrap().writing.as_ref().unwrap().text,
        "Half-written on A"
    );

    // Switching one shared frame from kept doc B back to kept doc A flushes B to B and loads A's draft intact.
    let mut shared = CommentBox::default();
    shared.poll(&mut store, &key_b);
    assert_eq!(shared.words(), "Half-written on B");
    shared.words.replace_text("Half-written on B plus more");
    shared.poll(&mut store, &key_a);
    assert_eq!(shared.words(), "Half-written on A");
    assert_eq!(
        store.review(&key_a).unwrap().writing.as_ref().unwrap().text,
        "Half-written on A"
    );
    assert_eq!(
        store.review(&key_b).unwrap().writing.as_ref().unwrap().text,
        "Half-written on B plus more"
    );
}

#[tokio::test]
async fn send_does_not_take_an_unfinished_comment_along() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let doc = "# Plan\n\nFirst sentence. Second sentence.\n";
    let exec = Exec::fake(move |command| {
        let stdout = if command.argv.last().is_some_and(|arg| arg.ends_with("plan.md")) {
            doc.into()
        } else {
            String::new()
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let file = PanelFile {
        path: "/work/plan.md".into(),
        ..PanelFile::default()
    };
    store.open_file(file.clone(), None);
    let mut files = FilesPage::default();
    let item = Some(store.panel().focused().active().clone());
    until(&woken, || {
        files.poll(&store, item.as_ref());
        files.file().is_some()
    })
    .await;

    let agent = files.agent(&store).unwrap().clone();
    let send = format!("POST /api/session/{}/send", agent.id());
    vibestd.data().answers.insert(
        send.clone(),
        json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() }),
    );
    let key = doc_review_key(&file);
    let mut first = Comment::on_passage("plan.md".into(), "First".into(), 8..13, doc).unwrap();
    first.text = "Keep this one.".into();
    store.write_comment(&key, first);
    store.keep_writing_comment(&key);

    // Open a second comment in the editor without pressing Comment yet.
    let mut second = Comment::on_passage("plan.md".into(), "Second".into(), 24..30, doc).unwrap();
    second.text = "Still typing".into();
    store.write_comment(&key, second);

    files.send_comments(&mut store);
    store.poll();
    assert!(!store.is_sending_comments(&key));
    assert!(vibestd.asked(&send).is_empty());
    assert_eq!(store.review(&key).unwrap().comments.len(), 1);
    assert_eq!(
        store.review(&key).unwrap().writing.as_ref().unwrap().text,
        "Still typing"
    );

    // After cancelling the unfinished comment, Send sends only the first comment.
    store.stop_writing_comment(&key);
    files.send_comments(&mut store);
    until(&woken, || {
        store.poll();
        !store.is_sending_comments(&key)
    })
    .await;
    let asked = vibestd.asked(&send);
    assert_eq!(asked.len(), 1);
    let text = asked[0].body.as_ref().unwrap()["text"].as_str().unwrap();
    assert!(text.contains("Keep this one."));
    assert!(!text.contains("Still typing"));
}

#[test]
fn pull_request_links_share_one_review_key() {
    let base = pull_review_key("https://github.com/acme/vibest/pull/25");
    assert_eq!(base, "pull\0acme/vibest#25");
    assert_eq!(pull_review_key("https://github.com/Acme/Vibest/pull/25/files"), base);
    assert_eq!(
        pull_review_key("https://github.com/acme/vibest/pull/25#discussion_r12345"),
        base
    );
    assert_eq!(
        pull_review_key("https://github.com/acme/vibest/pull/25/commits?w=1"),
        base
    );
}

#[tokio::test]
async fn fork_pull_request_does_not_match_a_local_branch_with_the_same_name() {
    let mut machines = fixture("machines");
    let sessions = machines["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    let branch_session = sessions
        .iter_mut()
        .find(|session| session["title"] == "Fix slow session list")
        .unwrap();
    branch_session["directory"] = json!("/trees/tab-close");
    let vibestd = FakeVibestd::from_state_fixture(&machines);
    let detail = github("pullDetail");
    let next = json!({
        "data": {
            "r0": {
                "viewerPermission": "WRITE",
                "squashMergeAllowed": true,
                "mergeCommitAllowed": false,
                "rebaseMergeAllowed": false,
                "pullRequest": {
                    "id": "PR_fork",
                    "headRefOid": "abc123",
                    "isCrossRepository": true,
                    "mergeable": "MERGEABLE",
                    "mergeStateStatus": "CLEAN",
                    "reviewDecision": null
                }
            }
        }
    })
    .to_string();
    let exec = Exec::fake(move |command| {
        let joined = command.argv.join(" ");
        let stdout = if command.argv.iter().any(|arg| arg == "worktree") {
            "worktree /work\nHEAD 1111111\nbranch refs/heads/main\n\nworktree /trees/tab-close\nHEAD 2222222\nbranch refs/heads/tab-close\n"
                .into()
        } else if joined.contains("isCrossRepository") {
            next.clone()
        } else {
            detail.clone()
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));
    let pull = PanelFile {
        path: "https://github.com/acme/vibest/pull/25".into(),
        pull: Some(Box::new(FilePull::new(25, PullState::Open))),
        ..PanelFile::default()
    };
    store.open_item(PanelItem::File(pull), true);
    let mut pulls = PullsPage::default();
    until(&woken, || {
        pulls.poll(&store, Some(store.panel().focused().active()), PullsWatch::Live);
        pulls.page().is_some_and(|page| page.detail.value.is_some())
    })
    .await;

    // Even though `/trees/tab-close` is on `tab-close`, the fork PR must fall back to the main agent.
    let agent = pulls.agent(&store).unwrap();
    assert_eq!(agent.session.title.as_str(), "Plan the release");
}

#[tokio::test]
async fn document_writer_is_looked_up_in_the_project_that_owns_the_file() {
    let mut machines = fixture("machines");
    machines["issues"] = json!({
        "00000000-0000-4000-8000-000000000001": [
            {
                "issueId": "iss_000000000001FixtureFixture",
                "projectId": "prj_000000000001FixtureFixture",
                "number": 1,
                "title": "Local vibest plan",
                "status": "in_progress",
                "sessions": [{
                    "environmentId": "00000000-0000-4000-8000-000000000001",
                    "sessionId": "ses_000000000002FixtureFixture"
                }],
                "artifacts": ["artifacts/plan.md"],
                "createdAt": 1,
                "updatedAt": 2
            },
            {
                "issueId": "iss_000000000002FixtureFixture",
                "projectId": "prj_000000000004FixtureFixture",
                "number": 2,
                "title": "Shop plan",
                "status": "in_progress",
                "sessions": [{
                    "environmentId": "00000000-0000-4000-8000-000000000001",
                    "sessionId": "ses_000000000008FixtureFixture"
                }],
                "artifacts": ["artifacts/plan.md"],
                "createdAt": 1,
                "updatedAt": 2
            }
        ],
        "00000000-0000-4000-8000-000000000002": [
            {
                "issueId": "iss_000000000003FixtureFixture",
                "projectId": "prj_000000000002FixtureFixture",
                "number": 3,
                "title": "Mini vibest plan",
                "status": "in_progress",
                "sessions": [{
                    "environmentId": "00000000-0000-4000-8000-000000000002",
                    "sessionId": "ses_000000000004FixtureFixture"
                }],
                "artifacts": ["artifacts/plan.md"],
                "createdAt": 1,
                "updatedAt": 2
            }
        ]
    });
    let vibestd = FakeVibestd::from_state_fixture(&machines);
    let (mut store, woken) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    until(&woken, || {
        store.poll();
        store
            .snapshot()
            .issues
            .contains_key("00000000-0000-4000-8000-000000000001")
            && store
                .snapshot()
                .issues
                .contains_key("00000000-0000-4000-8000-000000000002")
    })
    .await;
    // Active conversation in front is on env_1 / prj_000000000001FixtureFixture (github.com/acme/vibest).
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));

    // Document owned by mac-mini's member (prj_000000000002FixtureFixture) picks mac-mini's writer, not env_1's.
    let mini_doc = PanelFile {
        path: "/mini/.vibest/projects/prj_000000000002FixtureFixture/artifacts/plan.md".into(),
        on: Some("mini-hc".into()),
        project: Some(FileProject {
            directory: "/mini/.vibest/projects/prj_000000000002FixtureFixture".into(),
            label: "vibest".into(),
        }),
        ..PanelFile::default()
    };
    let mini_agent = store
        .document_comment_agent(&doc_review_key(&mini_doc), &mini_doc)
        .unwrap();
    assert_eq!(mini_agent.environment_id(), "00000000-0000-4000-8000-000000000002");
    assert_eq!(mini_agent.id(), "ses_000000000004FixtureFixture");

    // Document owned by another project (shop / prj_000000000004FixtureFixture) picks shop's writer, not vibest's.
    let shop_doc = PanelFile {
        path: "/home/.vibest/projects/prj_000000000004FixtureFixture/artifacts/plan.md".into(),
        project: Some(FileProject {
            directory: "/home/.vibest/projects/prj_000000000004FixtureFixture".into(),
            label: "shop".into(),
        }),
        ..PanelFile::default()
    };
    let shop_agent = store
        .document_comment_agent(&doc_review_key(&shop_doc), &shop_doc)
        .unwrap();
    assert_eq!(shop_agent.id(), "ses_000000000008FixtureFixture");
    assert_eq!(shop_agent.session.title.as_str(), "Checkout page copy");
}

#[tokio::test]
async fn text_file_comments_send_current_line_numbers_and_note_changed_lines() {
    let mut focus = fixture("focus");
    focus["issues"]["00000000-0000-4000-8000-000000000001"][0]["artifacts"] = json!(["artifacts/build.log"]);
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let initial = "\
09:41:10  info   starting build
09:41:10  info   reading pricing.json
09:41:11  info   rendering /
09:41:11  info   rendering /pricing
09:41:12  error  /pricing: price of \"Team\" is missing
09:41:12  error  1 page was left out
09:41:12  info   done
";
    let file_body = Arc::new(Mutex::new(initial.to_string()));
    let read_body = file_body.clone();
    let exec = Exec::fake(move |command| {
        let is_file = command.argv.last().is_some_and(|arg| arg.ends_with("build.log"));
        let stdout = if is_file {
            read_body.lock().unwrap().clone()
        } else {
            String::new()
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let file = PanelFile {
        path: "/work/artifacts/build.log".into(),
        ..PanelFile::default()
    };
    store.open_file(file.clone(), None);
    let mut files = FilesPage::default();
    let item = Some(store.panel().focused().active().clone());
    until(&woken, || {
        files.poll(&store, item.as_ref());
        files.file().is_some()
    })
    .await;

    let agent = files.agent(&store).unwrap().clone();
    assert_eq!(agent.session.title.as_str(), "Helper A");
    let send = format!("POST /api/session/{}/send", agent.id());
    vibestd.data().answers.insert(
        send.clone(),
        json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() }),
    );
    let key = doc_review_key(&file);
    assert_eq!(store.unsent_comments_on(&file), 0);
    let mut first = Comment::on_text_lines("build.log".into(), 1..=1, initial).unwrap();
    first.text = "Include the git revision here.".into();
    store.write_comment(&key, first);
    store.keep_writing_comment(&key);
    assert_eq!(store.unsent_comments_on(&file), 1);

    let mut second = Comment::on_text_lines("build.log".into(), 5..=6, initial).unwrap();
    second.text = "Why did this not stop the build?".into();
    store.write_comment(&key, second);
    store.keep_writing_comment(&key);
    assert_eq!(store.unsent_comments_on(&file), 2);

    // Before Send, line 1 changes and a new line shifts lines 5-6 down to 6-7.
    *file_body.lock().unwrap() = "\
09:41:09  info   cache warm
09:41:10  info   starting clean build
09:41:10  info   reading pricing.json
09:41:11  info   rendering /
09:41:11  info   rendering /pricing
09:41:12  error  /pricing: price of \"Team\" is missing
09:41:12  error  1 page was left out
09:41:12  info   done
"
    .into();

    files.send_comments(&mut store);
    until(&woken, || {
        store.poll();
        !store.is_sending_comments(&key)
    })
    .await;

    let asked = vibestd.asked(&send);
    assert_eq!(asked.len(), 1);
    let text = asked[0].body.as_ref().unwrap()["text"].as_str().unwrap();
    assert_eq!(
        text,
        "Please go through these comments on /work/artifacts/build.log.

build.log, this passage has changed since:
> 09:41:10  info   starting build
Include the git revision here.

build.log, lines 6-7:
> 09:41:12  error  /pricing: price of \"Team\" is missing
> 09:41:12  error  1 page was left out
Why did this not stop the build?
"
    );
    assert!(store.review(&key).unwrap().unsent().is_empty());
    assert_eq!(store.unsent_comments_on(&file), 0);
}

#[tokio::test]
async fn sent_changes_comments_leave_only_when_their_file_is_gone() {
    struct State {
        branch: &'static str,
        files: Vec<&'static str>,
        changed_b: bool,
        fail: bool,
    }
    let state = Arc::new(Mutex::new(State {
        branch: "feature",
        files: vec!["src/a.rs", "src/b.rs", "src/c.rs", "src/d.rs"],
        changed_b: false,
        fail: false,
    }));
    let now = state.clone();
    let exec = Exec::fake(move |command| {
        let state = now.lock().unwrap();
        if state.fail {
            return Output {
                code: Some(1),
                stderr: "git failed".into(),
                ..Output::default()
            };
        }
        let is = |word: &str| command.argv.iter().any(|arg| arg == word);
        let folder = command.cwd.as_deref().unwrap_or_default();
        let stdout = if is("worktree") {
            format!("worktree {folder}\nHEAD aaa\nbranch refs/heads/{}\n", state.branch)
        } else if is("refs/heads") {
            "feature\nother\n".into()
        } else if is("--no-color") {
            let asked: &[String] = command
                .argv
                .iter()
                .position(|arg| arg == "--")
                .map_or(&[], |pos| &command.argv[pos + 1..]);
            asked
                .iter()
                .filter(|path| state.files.contains(&path.as_str()))
                .map(|path| {
                    let patch = PATCH.replace("src/a.rs", path);
                    if path.as_str() == "src/b.rs" && state.changed_b {
                        patch.replace("fn main() {", "fn start() {")
                    } else {
                        patch
                    }
                })
                .collect()
        } else if is("--cached") {
            String::new()
        } else if is("--numstat") {
            state.files.iter().map(|path| format!("1\t1\t{path}\0")).collect()
        } else if is("--name-status") {
            state.files.iter().map(|path| format!("M\0{path}\0")).collect()
        } else {
            String::new()
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_running(&vibestd, exec).await;
    let mut changes = changes_of(&mut store, &woken).await;
    let agent = store.group().unwrap().sessions[0].clone();
    let ack = json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() });
    vibestd
        .data()
        .answers
        .insert(format!("POST /api/session/{}/send", agent.id()), ack);
    changes.choose_agent(&mut store, agent.key());

    let pick = |path: &str| Selection {
        group: GroupKind::Unstaged,
        path: path.into(),
    };
    for (path, text) in [
        ("src/a.rs", "Sent and gone."),
        ("src/b.rs", "Sent and still there."),
        ("src/d.rs", "Sent then edited."),
    ] {
        let file = pick(path);
        changes.select(&store, file.clone());
        follow(&mut changes, &mut store, &woken, |c, _| c.shown() == Some(&file)).await;
        comment(&mut changes, &mut store, text);
    }
    changes.send_comments(&mut store);
    follow(&mut changes, &mut store, &woken, |c, s| {
        !c.is_sending(s) && c.review(s).is_some_and(|r| r.unsent().is_empty())
    })
    .await;

    let d_id = changes
        .review(&store)
        .unwrap()
        .comments
        .iter()
        .find(|c| c.path() == "src/d.rs")
        .unwrap()
        .id;
    changes.edit_comment(&mut store, d_id);
    changes.keep_words(&mut store, "Edited after it was sent.");
    changes.keep_writing(&mut store);

    let file_c = pick("src/c.rs");
    changes.select(&store, file_c.clone());
    follow(&mut changes, &mut store, &woken, |c, _| c.shown() == Some(&file_c)).await;
    comment(&mut changes, &mut store, "Unsent and gone.");

    let paths = |c: &ChangesPage, s: &Store| -> Vec<String> {
        c.review(s)
            .unwrap()
            .comments
            .iter()
            .map(|c| c.path().to_owned())
            .collect()
    };
    let all = ["src/a.rs", "src/b.rs", "src/c.rs", "src/d.rs"];
    assert_eq!(paths(&changes, &store), all);

    state.lock().unwrap().fail = true;
    changes.refresh(&store);
    follow(&mut changes, &mut store, &woken, |c, _| c.problem().is_some()).await;
    assert_eq!(paths(&changes, &store), all);

    let project = changes.target().unwrap().place.project.clone();
    let root = changes.read().unwrap().branch.path.clone();
    *state.lock().unwrap() = State {
        branch: "other",
        files: vec![],
        changed_b: false,
        fail: false,
    };
    store.pick_branch(project.clone(), format!("{root}#feature"));
    follow(&mut changes, &mut store, &woken, |c, _| {
        c.read()
            .is_some_and(|r| r.branch.reference.as_deref() == Some("feature"))
    })
    .await;
    assert_eq!(paths(&changes, &store), all);

    *state.lock().unwrap() = State {
        branch: "feature",
        files: vec!["src/b.rs"],
        changed_b: true,
        fail: false,
    };
    store.pick_branch(project, root);
    follow(&mut changes, &mut store, &woken, |c, _| {
        c.read()
            .is_some_and(|r| r.branch.reference.is_none() && r.groups.iter().flat_map(|g| &g.files).count() == 1)
    })
    .await;
    assert_eq!(paths(&changes, &store), ["src/b.rs", "src/c.rs", "src/d.rs"]);
    let b = changes
        .review(&store)
        .unwrap()
        .comments
        .iter()
        .find(|c| c.path() == "src/b.rs")
        .unwrap();
    assert!(changes.place(b).is_none());
}

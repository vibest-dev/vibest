//! Pull request and Markdown document comments: default recipients, persistence and sending one message to an agent.

use std::sync::{Arc, Mutex};

use serde_json::json;
use vibest_client::exec::{Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::files_page::FilesPage;
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch, Section};
use vibest_client::store::{Page, doc_review_key, pull_review_key};
use vibest_state::comments::{Comment, Line, Lines, Side, split_file_patches};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FileProject, FilePull, PanelFile};
use vibest_state::pulls::PullState;

use super::{fixture, github, store_running, until};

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
        pull: Some(FilePull {
            number: 25,
            state: PullState::Open,
        }),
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
}

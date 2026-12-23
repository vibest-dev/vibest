//! The Changes page, on a repository whose git is played from memory.

use std::sync::{Arc, Mutex};

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, Entity, TestAppContext, Window, WindowHandle};
use serde_json::{Value, json};
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::store::Store;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, no_start, open_with, snapshot_of, until, with_screens};

const PATCH: &str = "diff --git a/src/a.rs b/src/a.rs
--- a/src/a.rs
+++ b/src/a.rs
@@ -1,2 +1,2 @@
 fn main() {
-    old();
+    new();
";

/// The branch `feature` has one commit, a staged file and an edited one; `other` is not checked out.
fn answer(command: &Command) -> Output {
    let folder = command.cwd.as_deref().unwrap_or_default();
    let argv: Vec<&str> = command.argv.iter().map(String::as_str).collect();
    let is = |word: &str| argv.contains(&word);
    let text = if is("worktree") {
        format!("worktree {folder}\nHEAD aaa\nbranch refs/heads/feature\n")
    } else if is("refs/heads") {
        "feature\nmain\nother\n".into()
    } else if is("for-each-ref") {
        "refs/heads/main\t\n".into()
    } else if is("merge-base") {
        "aaa\n".into()
    } else if is("rev-list") {
        "1\n".into()
    } else if is("--no-color") {
        PATCH.into()
    } else if is("diff") {
        let file = match (is("--cached"), is("aaa")) {
            (true, _) => "src/staged.rs",
            (_, true) => "README.md",
            _ => "src/a.rs",
        };
        match is("--numstat") {
            true => format!("1\t1\t{file}\0"),
            false => format!("M\0{file}\0"),
        }
    } else {
        String::new()
    };
    Output {
        code: Some(0),
        stdout: text.into_bytes(),
        ..Output::default()
    }
}

fn open_changes(cx: &mut TestAppContext) -> (WindowHandle<Root>, Entity<Store>) {
    let (window, store, _) = open_on(cx, Exec::fake(answer), Value::Null);
    (window, store)
}

/// Opens the page with the reviews that were kept at the last start.
fn open_on(cx: &mut TestAppContext, exec: Exec, reviews: Value) -> (WindowHandle<Root>, Entity<Store>, FakeVibestd) {
    let snapshot = snapshot_of("focus");
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), exec);
    store.update(cx, |store, cx| {
        store.keep("reviews", reviews, cx);
        store.show_tab(PanelTab::Changes, cx);
    });
    (window, store, vibestd)
}

/// Marks the first line of the open file by its number, and writes a comment on it.
fn comment(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    let number = ("line", 0usize);
    until(cx, window, |window| !window.find_all(number).is_empty());
    cx.update_window(window.into(), |_, window, cx| {
        let new = window.find_all(number).pop().unwrap().bounds().center();
        window.drag(new, new, cx);
    })
    .unwrap();
    click(cx, window, ("add-annotation", 0usize));
    until(cx, window, |window| shows(window, "comment-keep"));
    cx.update_window(window.into(), |_, window, cx| window.input(text, cx))
        .unwrap();
    click(cx, window, "comment-keep");
}

fn shows(window: &Window, id: &str) -> bool {
    window.try_find(id.to_string()).is_some()
}

#[gpui_kit::test]
fn each_group_lists_its_files_and_folds(cx: &mut TestAppContext) {
    let (window, _) = open_changes(cx);
    until(cx, window, |window| {
        shows(window, "change-Staged-src/staged.rs")
            && shows(window, "change-Unstaged-src/a.rs")
            && shows(window, "change-Commits-README.md")
    });
    click(cx, window, "changes-Staged");
    until(cx, window, |window| !shows(window, "change-Staged-src/staged.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    until(cx, window, |window| !window.find_all("source").is_empty());
}

#[gpui_kit::test]
fn a_branch_that_is_not_checked_out_shows_its_commits(cx: &mut TestAppContext) {
    let (window, store) = open_changes(cx);
    let repository = store.read_with(cx, |store, _| {
        let place = store.project_place().unwrap().place;
        place.repositories[0].path.clone()
    });
    let other = format!("changes-branch-{repository}#other");
    until(cx, window, |window| shows(window, "change-Staged-src/staged.rs"));
    click(cx, window, "changes-branch");
    until(cx, window, |window| shows(window, &other));
    click(cx, window, other);
    until(cx, window, |window| {
        shows(window, "change-Commits-README.md") && !shows(window, "change-Staged-src/staged.rs")
    });
}

#[gpui_kit::test]
fn the_comments_go_to_the_agent_in_one_message(cx: &mut TestAppContext) {
    let (window, store, vibestd) = open_on(cx, Exec::fake(answer), Value::Null);
    let (session, environment) = store.read_with(cx, |store, _| {
        let session = store.session().unwrap();
        (session.id().to_string(), session.environment_id().to_string())
    });
    let send = format!("POST /api/session/{session}/send");
    let ack = json!({ "sessionId": session, "environmentId": environment });
    vibestd.data().answers.insert(send.clone(), ack);

    until(cx, window, |window| shows(window, "change-Unstaged-src/a.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    comment(cx, window, "Say what it does.");
    until(cx, window, |window| shows(window, "shown-comment-1"));
    click(cx, window, "change-Staged-src/staged.rs");
    comment(cx, window, "Not here.");
    until(cx, window, |window| shows(window, "shown-comment-2"));
    click(cx, window, "comments");
    until(cx, window, |window| {
        shows(window, "listed-comment-1") && shows(window, "listed-comment-2")
    });
    click(cx, window, "listed-remove-2");
    click(cx, window, "comments-send");
    until(cx, window, |window| shows(window, "listed-sent-1"));

    let sent = |vibestd: &FakeVibestd| -> Vec<String> {
        let texts = vibestd.asked(&send).into_iter().map(|request| request.body.unwrap());
        texts.map(|body| body["text"].as_str().unwrap().to_string()).collect()
    };
    let first = sent(&vibestd);
    assert_eq!(first.len(), 1);
    assert!(first[0].starts_with("Please go through these comments on the changes of feature in /"));
    assert!(first[0].ends_with("\nsrc/a.rs, line 1:\n```diff\n fn main() {\n```\nSay what it does.\n"));

    // What was sent stays out of the next message until it is edited.
    click(cx, window, "change-Staged-src/staged.rs");
    comment(cx, window, "Nor here.");
    click(cx, window, "comments-send");
    until(cx, window, |_| sent(&vibestd).len() == 2);
    assert!(!sent(&vibestd)[1].contains("src/a.rs"));
    until(cx, window, |window| shows(window, "listed-sent-2"));
    click(cx, window, "listed-edit-1");
    until(cx, window, |window| shows(window, "comment-keep"));
    cx.update_window(window.into(), |_, window, cx| window.input(" Please.", cx))
        .unwrap();
    click(cx, window, "comments-send");
    until(cx, window, |_| sent(&vibestd).len() == 3);
    let last = sent(&vibestd).pop().unwrap();
    assert!(last.contains("Say what it does. Please.") && last.contains("src/a.rs") && !last.contains("src/staged.rs"));
}

#[gpui_kit::test]
fn comments_and_seen_files_outlive_a_restart(cx: &mut TestAppContext) {
    let version = Arc::new(Mutex::new("one"));
    let now = version.clone();
    let exec = Exec::fake(
        move |command| match command.argv.iter().any(|word| word.contains("hash-object")) {
            true => Output {
                code: Some(0),
                stdout: now.lock().unwrap().as_bytes().to_vec(),
                ..Output::default()
            },
            false => answer(command),
        },
    );
    let (window, store, _) = open_on(cx, exec.clone(), Value::Null);
    until(cx, window, |window| shows(window, "change-Unstaged-src/a.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    comment(cx, window, "Say what it does.");
    click(cx, window, "changes-seen");
    until(cx, window, |window| shows(window, "seen-src/a.rs"));
    let kept = store.read_with(cx, |store, _| store.kept::<Value>("reviews").unwrap());

    let (window, _, _) = open_on(cx, exec, kept);
    until(cx, window, |window| shows(window, "seen-src/a.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    until(cx, window, |window| shows(window, "shown-comment-1"));
    // The agent changes the file again.
    *version.lock().unwrap() = "two";
    click(cx, window, "changes-refresh");
    until(cx, window, |window| !shows(window, "seen-src/a.rs"));
    assert!(
        cx.update_window(window.into(), |_, window, _| shows(window, "shown-comment-1"))
            .unwrap()
    );
}

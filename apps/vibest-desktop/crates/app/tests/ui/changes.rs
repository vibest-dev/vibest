//! The Changes page, on a repository whose git is played from memory.

use std::sync::{Arc, Mutex};

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, Entity, TestAppContext, Window, WindowHandle};
use serde_json::{Value, json};
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::live::Snapshot;
use vibest_desktop::store::Store;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, frame, no_start, open_with, snapshot_of, until, with_screens};

const PATCH: &str = "diff --git a/src/a.rs b/src/a.rs
index 1111..2222 100644
--- a/src/a.rs
+++ b/src/a.rs
@@ -1,2 +1,2 @@
 fn main() {
-    old();
+    new();
";

/// A repository with one commit, a staged file and an edited one.
struct Repo {
    /// The one that is checked out, of `feature`, `main` and `other`.
    branch: &'static str,
    staged: &'static str,
    /// The patch of src/a.rs, which is edited.
    edited: String,
}

/// Git in that repository, and a way to change it.
fn repository() -> (Arc<Mutex<Repo>>, Exec) {
    let repo = Arc::new(Mutex::new(Repo {
        branch: "feature",
        staged: "src/staged.rs",
        edited: PATCH.into(),
    }));
    let now = repo.clone();
    (repo, Exec::fake(move |command| answer(&now.lock().unwrap(), command)))
}

fn answer(repo: &Repo, command: &Command) -> Output {
    let folder = command.cwd.as_deref().unwrap_or_default();
    let argv: Vec<&str> = command.argv.iter().map(String::as_str).collect();
    let is = |word: &str| argv.contains(&word);
    let text = if is("worktree") {
        format!("worktree {folder}\nHEAD aaa\nbranch refs/heads/{}\n", repo.branch)
    } else if is("refs/heads") {
        "feature\nmain\nother\n".into()
    } else if is("for-each-ref") {
        "refs/heads/main\t\n".into()
    } else if is("merge-base") {
        "aaa\n".into()
    } else if is("rev-list") {
        "1\n".into()
    } else if is("--no-color") {
        let paths = argv.iter().skip_while(|word| **word != "--").skip(1);
        let patch = |path: &&str| match is("--cached") || *path != "src/a.rs" {
            true => PATCH.replace("src/a.rs", path),
            false => repo.edited.clone(),
        };
        paths.map(patch).collect()
    } else if is("diff") {
        let file = match (is("--cached"), is("aaa")) {
            (true, _) => repo.staged,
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
    let (window, store, _) = open_on(cx, repository().1, "focus", Value::Null);
    (window, store)
}

/// Opens the page with the reviews that were kept at the last start.
fn open_on(
    cx: &mut TestAppContext,
    exec: Exec,
    fixture: &str,
    reviews: Value,
) -> (WindowHandle<Root>, Entity<Store>, FakeVibestd) {
    let snapshot = snapshot_of(fixture);
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), exec);
    store.update(cx, |store, cx| {
        store.keep("reviews", reviews, cx);
        store.show_tab(PanelTab::Changes, cx);
    });
    (window, store, vibestd)
}

/// The reviews as state.json gets them.
fn kept(cx: &mut TestAppContext, store: &Entity<Store>) -> Value {
    store.read_with(cx, |store, _| store.kept("reviews").unwrap())
}

/// Lets vibestd take messages for the open conversation. Returns its session, and what asks for them.
fn takes_messages(cx: &mut TestAppContext, store: &Entity<Store>, vibestd: &FakeVibestd) -> (String, String) {
    let (key, session, environment) = store.read_with(cx, |store, _| {
        let session = store.session().unwrap();
        (
            session.key(),
            session.id().to_string(),
            session.environment_id().to_string(),
        )
    });
    let send = format!("POST /api/session/{session}/send");
    let ack = json!({ "sessionId": session, "environmentId": environment });
    vibestd.data().answers.insert(send.clone(), ack);
    (key, send)
}

fn sent(vibestd: &FakeVibestd, send: &str) -> Vec<String> {
    let texts = vibestd.asked(send).into_iter().map(|request| request.body.unwrap());
    texts.map(|body| body["text"].as_str().unwrap().to_string()).collect()
}

/// Opens the edited file and comments on its first line.
fn comment_on_edited(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    until(cx, window, |window| shows(window, "change-Unstaged-src/a.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    comment(cx, window, text);
    until(cx, window, |window| shows(window, "shown-comment-1"));
}

fn comment(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    write(cx, window, text);
    click(cx, window, "comment-keep");
}

/// Marks the first line of the open file by its number, and writes on it.
fn write(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    let number = ("line", 0usize);
    until(cx, window, |window| !window.find_all(number).is_empty());
    cx.update_window(window.into(), |_, window, cx| {
        let new = window.find_all(number).pop().unwrap().bounds().center();
        window.drag(new, new, cx);
    })
    .unwrap();
    click(cx, window, ("add-annotation", 0usize));
    until(cx, window, |window| shows(window, "comment-keep"));
    input(cx, window, text);
}

fn input(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    cx.update_window(window.into(), |_, window, cx| window.input(text, cx))
        .unwrap();
}

fn says(window: &Window, id: &str, label: &str) -> bool {
    let found = window.try_find(id.to_string());
    found.is_some_and(|found| found.label() == Some(label))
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
    let (window, store, vibestd) = open_on(cx, repository().1, "focus", Value::Null);
    let (_, send) = takes_messages(cx, &store, &vibestd);
    comment_on_edited(cx, window, "Say what it does.");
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

    let first = sent(&vibestd, &send);
    assert_eq!(first.len(), 1);
    assert!(first[0].starts_with("Please go through these comments on the changes of feature in /"));
    assert!(first[0].ends_with("\nsrc/a.rs, line 1:\n```diff\n fn main() {\n```\nSay what it does.\n"));

    // What was sent stays out of the next message until it is edited.
    click(cx, window, "change-Staged-src/staged.rs");
    comment(cx, window, "Nor here.");
    click(cx, window, "comments-send");
    until(cx, window, |_| sent(&vibestd, &send).len() == 2);
    assert!(!sent(&vibestd, &send)[1].contains("src/a.rs"));
    until(cx, window, |window| shows(window, "listed-sent-2"));
    click(cx, window, "listed-edit-1");
    until(cx, window, |window| shows(window, "comment-keep"));
    input(cx, window, " Please.");
    click(cx, window, "comments-send");
    until(cx, window, |_| sent(&vibestd, &send).len() == 3);
    let last = sent(&vibestd, &send).pop().unwrap();
    assert!(last.contains("Say what it does. Please.") && last.contains("src/a.rs") && !last.contains("src/staged.rs"));
}

#[gpui_kit::test]
fn the_message_names_the_lines_as_they_are_when_it_goes(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    let (window, store, vibestd) = open_on(cx, exec, "focus", Value::Null);
    let (_, send) = takes_messages(cx, &store, &vibestd);
    comment_on_edited(cx, window, "Say what it does.");
    click(cx, window, "comments");
    until(cx, window, |window| says(window, "listed-lines-1", "src/a.rs, line 1"));

    // The agent writes a line above it, which the page has not read yet.
    repo.lock().unwrap().edited = PATCH.replace("+1,2 @@\n", "+1,3 @@\n+// The start.\n");
    click(cx, window, "comments-send");
    until(cx, window, |window| shows(window, "listed-sent-1"));
    assert!(sent(&vibestd, &send)[0].contains("\nsrc/a.rs, line 2:\n```diff\n fn main() {\n"));
    until(cx, window, |window| {
        says(window, "listed-lines-1", "src/a.rs, line 2") && says(window, "shown-lines-1", "line 2")
    });

    // Now it changes the line itself.
    click(cx, window, "listed-edit-1");
    until(cx, window, |window| shows(window, "comment-keep"));
    input(cx, window, " Please.");
    repo.lock().unwrap().edited = PATCH.replace("main", "start");
    click(cx, window, "comments-send");
    until(cx, window, |_| sent(&vibestd, &send).len() == 2);
    assert!(sent(&vibestd, &send)[1].contains(
        "\nsrc/a.rs, these lines have changed since:\n```diff\n fn main() {\n```\nSay what it does. Please."
    ));
    until(cx, window, |window| {
        says(window, "listed-lines-1", "src/a.rs, these lines have changed since") && !shows(window, "shown-comment-1")
    });
}

#[gpui_kit::test]
fn comments_and_seen_files_stay_with_their_branch(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    let (window, store, _) = open_on(cx, exec, "focus", Value::Null);
    comment_on_edited(cx, window, "Say what it does.");
    click(cx, window, "changes-seen");
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));

    // The folder goes to another branch, and takes the edited file along.
    repo.lock().unwrap().branch = "other";
    click(cx, window, "changes-refresh");
    until(cx, window, |window| {
        !shows(window, "comments") && !shows(window, "shown-comment-1") && !shows(window, "seen-Unstaged-src/a.rs")
    });
    repo.lock().unwrap().branch = "feature";
    click(cx, window, "changes-refresh");
    until(cx, window, |window| {
        shows(window, "shown-comment-1") && shows(window, "seen-Unstaged-src/a.rs")
    });

    // They are there without a folder too.
    repo.lock().unwrap().branch = "other";
    let repository = store.read_with(cx, |store, _| {
        let place = store.project_place().unwrap().place;
        place.repositories[0].path.clone()
    });
    let feature = format!("changes-branch-{repository}#feature");
    click(cx, window, "changes-refresh");
    until(cx, window, |window| !shows(window, "comments"));
    click(cx, window, "changes-branch");
    until(cx, window, |window| shows(window, &feature));
    click(cx, window, feature);
    until(cx, window, |window| shows(window, "comments"));
}

#[gpui_kit::test]
fn what_is_being_written_is_kept_until_it_is_cancelled(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    let (window, store, _) = open_on(cx, exec.clone(), "focus", Value::Null);
    until(cx, window, |window| shows(window, "change-Unstaged-src/a.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    write(cx, window, "Say what");
    repo.lock().unwrap().branch = "other";
    click(cx, window, "changes-refresh");
    until(cx, window, |window| !shows(window, "comment-keep"));
    repo.lock().unwrap().branch = "feature";
    click(cx, window, "changes-refresh");
    until(cx, window, |window| shows(window, "comment-keep"));

    let (window, store, _) = {
        let kept = kept(cx, &store);
        open_on(cx, exec, "focus", kept)
    };
    until(cx, window, |window| shows(window, "comment-keep"));
    click(cx, window, "comment-keep");
    until(cx, window, |window| shows(window, "comments"));
    assert!(kept(cx, &store).to_string().contains("\"text\":\"Say what\""));

    click(cx, window, "change-Staged-src/staged.rs");
    write(cx, window, "Never mind");
    assert!(kept(cx, &store).to_string().contains("Never mind"));
    click(cx, window, "comment-cancel");
    until(cx, window, |window| !shows(window, "comment-keep"));
    assert!(!kept(cx, &store).to_string().contains("Never mind"));
}

#[gpui_kit::test]
fn the_comments_wait_for_another_choice_when_the_chosen_agent_is_gone(cx: &mut TestAppContext) {
    let (window, store, vibestd) = open_on(cx, repository().1, "machines", Value::Null);
    let (open, send) = takes_messages(cx, &store, &vibestd);
    comment_on_edited(cx, window, "Say what it does.");
    // Both machines have a session of this name.
    let snapshot = snapshot_of("machines");
    let mut sessions = snapshot.state.sessions.iter();
    let chosen = sessions.find(|session| session.id().to_string() == "ses_000000000004FixtureFixture");
    let chosen = chosen.unwrap().key();
    let choose = |cx: &mut TestAppContext, key: &str| {
        let row = format!("agent-{key}");
        click(cx, window, "comments-agent");
        until(cx, window, |window| shows(window, &row));
        click(cx, window, row);
    };
    choose(cx, &chosen);
    until(cx, window, |window| {
        says(window, "comments-agent", "Send to: entry, mac-mini")
    });

    let mut ended = Snapshot::clone(&snapshot);
    ended.state.sessions.retain(|session| session.key() != chosen);
    store.update(cx, |store, cx| store.set(Arc::new(ended), cx));
    until(cx, window, |window| {
        says(window, "comments-agent", "Send to: Choose an agent")
    });
    click(cx, window, "comments-send");
    frame(cx, window);
    let requests = vibestd.data().requests.clone();
    assert!(requests.iter().all(|request| !request.path.ends_with("/send")));

    choose(cx, &open);
    click(cx, window, "comments-send");
    until(cx, window, |_| !sent(&vibestd, &send).is_empty());
}

#[gpui_kit::test]
fn a_file_is_seen_in_its_group_as_it_was_on_screen(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    repo.lock().unwrap().staged = "src/a.rs";
    let (window, _, _) = open_on(cx, exec, "focus", Value::Null);
    until(cx, window, |window| shows(window, "change-Unstaged-src/a.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    until(cx, window, |window| !window.find_all("source").is_empty());
    click(cx, window, "changes-seen");
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));
    click(cx, window, "changes-refresh");
    frame(cx, window);
    cx.update_window(window.into(), |_, window, _| {
        assert!(shows(window, "seen-Unstaged-src/a.rs") && !shows(window, "seen-Staged-src/a.rs"));
    })
    .unwrap();
    click(cx, window, "changes-seen");
    until(cx, window, |window| !shows(window, "seen-Unstaged-src/a.rs"));

    // The agent changes the file before the person marks what is still on screen.
    repo.lock().unwrap().edited = PATCH.replace("2222", "3333");
    click(cx, window, "changes-seen");
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));
    click(cx, window, "changes-refresh");
    until(cx, window, |window| !shows(window, "seen-Unstaged-src/a.rs"));
}

#[gpui_kit::test]
fn comments_and_seen_files_outlive_a_restart(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    let (window, store, _) = open_on(cx, exec.clone(), "focus", Value::Null);
    comment_on_edited(cx, window, "Say what it does.");
    click(cx, window, "changes-seen");
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));
    let kept = kept(cx, &store);

    let (window, _, _) = open_on(cx, exec, "focus", kept);
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));
    click(cx, window, "change-Unstaged-src/a.rs");
    until(cx, window, |window| shows(window, "shown-comment-1"));
    // The agent changes the file again.
    repo.lock().unwrap().edited = PATCH.replace("2222", "3333");
    click(cx, window, "changes-refresh");
    until(cx, window, |window| {
        !shows(window, "seen-Unstaged-src/a.rs") && shows(window, "shown-comment-1")
    });
}

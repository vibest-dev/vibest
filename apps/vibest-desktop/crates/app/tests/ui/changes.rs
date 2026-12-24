//! The Changes page, on a repository whose git is played from memory.

use std::sync::{Arc, Mutex};

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, Entity, TestAppContext, Window, WindowHandle};
use serde_json::{Value, json};
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::live::{Snapshot, now};
use vibest_desktop::store::Store;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, frame, no_start, open_with, press, snapshot_of, until, with_screens};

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
    /// Git answers nothing but an error.
    refused: bool,
}

/// Git in that repository, and a way to change it.
fn repository() -> (Arc<Mutex<Repo>>, Exec) {
    let repo = Arc::new(Mutex::new(Repo {
        branch: "feature",
        staged: "src/staged.rs",
        edited: PATCH.into(),
        refused: false,
    }));
    let now = repo.clone();
    (repo, Exec::fake(move |command| answer(&now.lock().unwrap(), command)))
}

fn answer(repo: &Repo, command: &Command) -> Output {
    if repo.refused {
        return Output {
            code: Some(128),
            stderr: "fatal: not now".into(),
            ..Output::default()
        };
    }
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
    let (window, store, _) = open_on(cx, repository().1, snapshot_of("focus"), Value::Null);
    (window, store)
}

/// Opens the page with the reviews that were kept at the last start.
fn open_on(
    cx: &mut TestAppContext,
    exec: Exec,
    snapshot: Arc<Snapshot>,
    reviews: Value,
) -> (WindowHandle<Root>, Entity<Store>, FakeVibestd) {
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

/// Picks a branch that is not checked out.
fn pick(cx: &mut TestAppContext, window: WindowHandle<Root>, store: &Entity<Store>, branch: &str) {
    let repository = store.read_with(cx, |store, _| {
        let place = store.project_place().unwrap().place;
        place.repositories[0].path.clone()
    });
    let row = format!("changes-branch-{repository}#{branch}");
    click(cx, window, "changes-branch");
    until(cx, window, |window| shows(window, &row));
    click(cx, window, row);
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
    // A click on the open file closes it, and no other one opens.
    click(cx, window, "change-Unstaged-src/a.rs");
    click(cx, window, "changes-refresh");
    until(cx, window, |window| window.find_all("source").is_empty());
}

#[gpui_kit::test]
fn the_keyboard_walks_the_groups_and_their_files(cx: &mut TestAppContext) {
    let (window, _) = open_changes(cx);
    until(cx, window, |window| !window.find_all("source").is_empty());
    click(cx, window, "changes-Staged");
    until(cx, window, |window| !shows(window, "change-Staged-src/staged.rs"));
    press(cx, window, "enter");
    until(cx, window, |window| shows(window, "change-Staged-src/staged.rs"));
    // The open file closes, and the one of the next group opens.
    press(cx, window, "down");
    press(cx, window, "enter");
    until(cx, window, |window| window.find_all("source").is_empty());
    press(cx, window, "down");
    press(cx, window, "down");
    press(cx, window, "enter");
    until(cx, window, |window| !window.find_all("source").is_empty());
}

#[gpui_kit::test]
fn what_git_refuses_is_said_beside_the_files_of_the_last_time(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    let (window, ..) = open_on(cx, exec, snapshot_of("focus"), Value::Null);
    until(cx, window, |window| shows(window, "change-Commits-README.md"));
    repo.lock().unwrap().refused = true;
    click(cx, window, "change-Commits-README.md");
    until(cx, window, |window| {
        says(window, "diff-note", "Can't read this diff. fatal: not now")
    });
    click(cx, window, "changes-refresh");
    until(cx, window, |window| {
        shows(window, "changes-stale") && shows(window, "change-Commits-README.md")
    });
    repo.lock().unwrap().refused = false;
    click(cx, window, "changes-refresh");
    until(cx, window, |window| {
        !shows(window, "changes-stale") && !window.find_all("source").is_empty()
    });
}

#[gpui_kit::test]
fn a_commit_takes_what_is_staged(cx: &mut TestAppContext) {
    let (repo, _) = repository();
    let asked = Arc::new(Mutex::new(vec![]));
    let ran = asked.clone();
    let exec = Exec::fake(move |command| {
        if ["add", "commit"].contains(&command.argv[1].as_str()) {
            ran.lock().unwrap().push(command.argv.clone());
        }
        answer(&repo.lock().unwrap(), command)
    });
    let (window, ..) = open_on(cx, exec, snapshot_of("focus"), Value::Null);
    until(cx, window, |window| shows(window, "commit-message"));
    click(cx, window, "commit-message");
    input(cx, window, "Say hello");
    press(cx, window, "enter");
    until(cx, window, |_| !asked.lock().unwrap().is_empty());
    assert_eq!(*asked.lock().unwrap(), [["git", "commit", "--message=Say hello"]]);
}

#[gpui_kit::test]
fn a_branch_that_is_not_checked_out_shows_its_commits(cx: &mut TestAppContext) {
    let (window, store) = open_changes(cx);
    until(cx, window, |window| shows(window, "change-Staged-src/staged.rs"));
    pick(cx, window, &store, "other");
    until(cx, window, |window| {
        shows(window, "change-Commits-README.md") && !shows(window, "change-Staged-src/staged.rs")
    });
    // Overview and Files lead to the changes of the folder they show.
    store.update(cx, |store, cx| store.show_changes(cx));
    until(cx, window, |window| shows(window, "change-Staged-src/staged.rs"));
}

#[gpui_kit::test]
fn the_comments_go_to_the_agent_in_one_message(cx: &mut TestAppContext) {
    let (window, store, vibestd) = open_on(cx, repository().1, snapshot_of("focus"), Value::Null);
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
    let (window, store, vibestd) = open_on(cx, exec, snapshot_of("focus"), Value::Null);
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
    let (window, store, _) = open_on(cx, exec, snapshot_of("focus"), Value::Null);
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
    click(cx, window, "changes-refresh");
    until(cx, window, |window| !shows(window, "comments"));
    pick(cx, window, &store, "feature");
    until(cx, window, |window| shows(window, "comments"));
}

#[gpui_kit::test]
fn a_file_stays_seen_while_its_branch_has_no_folder(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    let (window, store, _) = open_on(cx, exec, snapshot_of("focus"), Value::Null);
    comment_on_edited(cx, window, "Say what it does.");
    click(cx, window, "changes-seen");
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));
    repo.lock().unwrap().branch = "other";
    click(cx, window, "changes-refresh");
    until(cx, window, |window| !shows(window, "comments"));
    pick(cx, window, &store, "feature");
    // The edited file is not there to be compared.
    until(cx, window, |window| {
        shows(window, "comments") && !shows(window, "change-Unstaged-src/a.rs")
    });
    repo.lock().unwrap().branch = "feature";
    click(cx, window, "changes-refresh");
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));
}

#[gpui_kit::test]
fn what_is_being_written_is_kept_until_it_is_cancelled(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    let (window, store, _) = open_on(cx, exec.clone(), snapshot_of("focus"), Value::Null);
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
        open_on(cx, exec, snapshot_of("focus"), kept)
    };
    until(cx, window, |window| shows(window, "comment-keep"));
    click(cx, window, "comment-keep");
    until(cx, window, |window| shows(window, "comments"));
    assert!(kept(cx, &store).to_string().contains("\"text\":\"Say what\""));

    write(cx, window, "Never mind");
    assert!(kept(cx, &store).to_string().contains("Never mind"));
    click(cx, window, "comment-cancel");
    until(cx, window, |window| !shows(window, "comment-keep"));
    assert!(!kept(cx, &store).to_string().contains("Never mind"));
}

#[gpui_kit::test]
fn the_comments_wait_for_another_choice_when_the_chosen_agent_is_gone(cx: &mut TestAppContext) {
    let (window, store, vibestd) = open_on(cx, repository().1, snapshot_of("machines"), Value::Null);
    let (open, send) = takes_messages(cx, &store, &vibestd);
    comment_on_edited(cx, window, "Say what it does.");
    // Both machines have a session of this name.
    let snapshot = snapshot_of("machines");
    let mut sessions = snapshot.state.sessions.iter();
    let chosen = sessions.find(|session| session.id() == "ses_000000000004FixtureFixture");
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
fn agents_of_one_name_say_when_they_were_active_and_which_is_open(cx: &mut TestAppContext) {
    let (window, store, _) = open_on(cx, repository().1, snapshot_of("focus"), Value::Null);
    comment_on_edited(cx, window, "Say what it does.");
    let (open, others) = store.read_with(cx, |store, _| {
        let open = store.session().unwrap().key();
        let sessions = store.group().unwrap().sessions.iter().map(|session| session.key());
        (open.clone(), sessions.filter(|key| *key != open).collect::<Vec<_>>())
    });
    // The open one and another have one name; a third has its own.
    let mut snapshot = Snapshot::clone(&snapshot_of("focus"));
    for session in &mut snapshot.state.sessions {
        let minutes = if session.key() == open { 5 } else { 120 };
        session.session.active_at = serde_json::from_value(json!(now() - minutes * 60_000)).unwrap();
        match session.key() {
            key if key == open || key == others[0] => session.session.title = "Same".into(),
            key if key == others[1] => session.session.title = "Alone".into(),
            _ => {}
        }
    }
    store.update(cx, |store, cx| store.set(Arc::new(snapshot), cx));
    click(cx, window, "comments-agent");
    let row = format!("agent-{open}");
    until(cx, window, |window| shows(window, &row));
    let labels = cx
        .update_window(window.into(), |_, window, _| {
            let menu = window.within("popup-menu");
            let label = |row: usize| menu.find(row).label().unwrap_or_default().to_string();
            (0..=others.len()).map(label).collect::<Vec<_>>()
        })
        .unwrap();
    let count = |label: &str| labels.iter().filter(|each| *each == label).count();
    assert_eq!(count("Same, This machine · Active 5m ago · Open"), 1, "{labels:?}");
    assert_eq!(count("Same, This machine · Active 2h ago"), 1, "{labels:?}");
    assert_eq!(count("Alone"), 1, "{labels:?}");
}

#[gpui_kit::test]
fn a_file_is_seen_in_its_group_as_it_was_on_screen(cx: &mut TestAppContext) {
    let (repo, exec) = repository();
    repo.lock().unwrap().staged = "src/a.rs";
    let (window, _, _) = open_on(cx, exec, snapshot_of("focus"), Value::Null);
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
    let (window, store, _) = open_on(cx, exec.clone(), snapshot_of("focus"), Value::Null);
    comment_on_edited(cx, window, "Say what it does.");
    click(cx, window, "changes-seen");
    until(cx, window, |window| shows(window, "seen-Unstaged-src/a.rs"));
    let kept = kept(cx, &store);

    let (window, _, _) = open_on(cx, exec, snapshot_of("focus"), kept);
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

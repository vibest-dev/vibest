//! The Changes page, on a repository whose git is played from memory.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{Entity, TestAppContext, Window, WindowHandle};
use vibest_desktop::exec::{Command, Exec, Output};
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
    let snapshot = snapshot_of("focus");
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), Exec::fake(answer));
    store.update(cx, |store, cx| store.show_tab(PanelTab::Changes, cx));
    (window, store)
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

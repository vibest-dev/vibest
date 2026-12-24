//! The PRs page, on a GitHub played from memory.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, ElementId, Entity, TestAppContext, WindowHandle};
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::live::Snapshot;
use vibest_desktop::store::Store;
use vibest_state::panel_tabs::PanelTab;

use crate::{
    click, counted, fixture, frame, groups_of, no_start, open_with, press, snapshot_from, snapshot_of, until,
    with_screens,
};

const ROW: &str = "pull-https://github.com/shop/web/pull/12";
const TAB: &str = "tab-file-:https://github.com/shop/web/pull/12";
const PATCH: &str = "diff --git a/app/view.go b/app/view.go
--- a/app/view.go
+++ b/app/view.go
@@ -1,2 +1,2 @@
 package app
-var close = \"x\"
+var close = icon(\"x\")
";

/// What GitHub replied in a case of the logic fixture.
fn reply(call: &str) -> String {
    let cases = fixture("logic/pulls");
    let mut cases = cases.as_array().unwrap().iter();
    let case = cases.find(|case| case["call"] == call).unwrap();
    case["input"]["reply"].to_string()
}

fn github() -> impl Fn(&Command) -> Output {
    let (list, detail) = (reply("pullRows"), reply("pullDetail"));
    move |command| {
        let last = command.argv.last().map_or("", String::as_str);
        let text = match last {
            query if query.contains("pullRequest(number") => detail.as_str(),
            query if query.starts_with("query=") => list.as_str(),
            path if path.starts_with("repos/") => PATCH,
            _ => "",
        };
        Output {
            code: Some(0),
            stdout: text.into(),
            ..Output::default()
        }
    }
}

/// The projects of the fixture, on GitHub, their sessions in `folder`.
fn on_github(folder: &str) -> Arc<Snapshot> {
    let state = fixture("focus").to_string().replace("\"h/", "\"github.com/h/");
    let state = state.replace("\"/work\"", &format!("\"{folder}\""));
    snapshot_from(&serde_json::from_str(&state).unwrap())
}

/// The page of a project whose repository is on GitHub.
fn open_pulls(cx: &mut TestAppContext, exec: Exec) -> (WindowHandle<Root>, Entity<Store>) {
    let snapshot = on_github("/work");
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), exec);
    store.update(cx, |store, cx| store.show_tab(PanelTab::Prs, cx));
    (window, store)
}

fn shows(cx: &mut TestAppContext, window: WindowHandle<Root>, id: impl Into<ElementId>) {
    let id = id.into();
    until(cx, window, |window| window.try_find(id.clone()).is_some());
}

#[gpui_kit::test]
fn a_status_filter_leaves_its_group(cx: &mut TestAppContext) {
    let (window, _) = open_pulls(cx, Exec::fake(github()));
    shows(cx, window, "prs-group-Open");
    click(cx, window, "prs-filter-button");
    shows(cx, window, "prs-filter-Status");
    click(cx, window, "prs-filter-Status");
    shows(cx, window, "prs-choice-Merged");
    click(cx, window, "prs-choice-Merged");
    until(cx, window, |window| {
        window.try_find("prs-group-Open").is_none() && window.try_find("prs-group-Merged").is_some()
    });
}

#[gpui_kit::test]
fn a_pull_request_shows_its_five_parts_and_copies_its_link(cx: &mut TestAppContext) {
    let (window, store) = open_pulls(cx, Exec::fake(github()));
    shows(cx, window, "prs-group-Open");
    click(cx, window, "prs-group-Open");
    shows(cx, window, ROW);
    click(cx, window, ROW);
    shows(cx, window, "pull-section-Description");
    for (section, row) in [
        ("pull-section-Commits", "pull-commit-abc1234".into()),
        ("pull-section-Checks", "pull-check-0".into()),
        ("pull-section-Reviews", ElementId::from(("pull-review", 0_usize))),
    ] {
        click(cx, window, section);
        shows(cx, window, row);
    }
    click(cx, window, "pull-section-Changes");
    until(cx, window, |window| !window.find_all("source").is_empty());

    click(cx, window, "pull-copy-link");
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(copied.as_deref(), Some("https://github.com/shop/web/pull/12"));
    shows(cx, window, "tick");
    until(cx, window, |window| window.try_find("tick").is_none());
    let open = store.read_with(cx, |store, _| store.panel().visible_doc().is_some());
    assert!(open);
}

#[gpui_kit::test]
fn the_keyboard_chooses_a_filter_and_opens_a_pull_request(cx: &mut TestAppContext) {
    let (window, _) = open_pulls(cx, Exec::fake(github()));
    shows(cx, window, "prs-group-Merged");
    click(cx, window, "prs-filter-button");
    shows(cx, window, "prs-filter-Status");
    press(cx, window, "enter");
    shows(cx, window, "prs-choice-Open");
    press(cx, window, "enter");
    until(cx, window, |window| window.try_find("prs-group-Merged").is_none());
    press(cx, window, "escape");
    until(cx, window, |window| window.try_find("prs-choice-Open").is_none());

    click(cx, window, "prs-group-Open");
    shows(cx, window, ROW);
    press(cx, window, "down");
    press(cx, window, "enter");
    shows(cx, window, "pull-section-Description");
    press(cx, window, "right");
    press(cx, window, "right");
    shows(cx, window, "pull-commit-abc1234");
}

#[gpui_kit::test]
fn each_project_has_its_own_search_for_pull_requests(cx: &mut TestAppContext) {
    let (window, store) = open_pulls(cx, Exec::fake(github()));
    let project = store.read_with(cx, |store, _| store.group().unwrap().key.clone());
    shows(cx, window, "prs-group-Open");
    click(cx, window, "prs-search");
    cx.update_window(window.into(), |_, window, cx| window.input("no such title", cx))
        .unwrap();
    until(cx, window, |window| window.try_find("prs-group-Open").is_none());
    click(cx, window, "project-github.com/h/quiet");
    store.update(cx, |store, cx| store.show_tab(PanelTab::Prs, cx));
    shows(cx, window, "prs-group-Open");
    click(cx, window, format!("project-{project}"));
    until(cx, window, |window| {
        window.try_find("prs-filter-button").is_some() && window.try_find("prs-group-Open").is_none()
    });
}

#[gpui_kit::test]
fn the_next_refresh_knows_who_works_on_a_branch_now(cx: &mut TestAppContext) {
    let github = github();
    let (window, store) = open_pulls(
        cx,
        Exec::fake(move |command| match command.argv.iter().any(|arg| arg == "worktree") {
            true => Output {
                code: Some(0),
                stdout: "worktree /trees/42\nHEAD 2222222\nbranch refs/heads/fix/cart\n".into(),
                ..Output::default()
            },
            false => github(command),
        }),
    );
    shows(cx, window, "prs-group-Open");

    let later = on_github("/trees/42");
    let sessions = groups_of(&later)[0].sessions.clone();
    store.update(cx, |store, cx| store.set(later, cx));
    cx.executor().advance_clock(Duration::from_secs(61));
    frame(cx, window);
    click(cx, window, "prs-filter-button");
    shows(cx, window, "prs-filter-Agent");
    click(cx, window, "prs-filter-Agent");
    until(cx, window, |window| {
        let choice = |title: &str| window.try_find(format!("prs-choice-{title}"));
        sessions.iter().any(|session| choice(&session.session.title).is_some())
    });
}

#[gpui_kit::test]
fn the_diff_goes_with_the_tab(cx: &mut TestAppContext) {
    let diff = |command: &Command| command.argv.last().is_some_and(|last| last.starts_with("repos/"));
    let (exec, reads) = counted(github(), diff);
    let (window, _) = open_pulls(cx, exec);
    shows(cx, window, "prs-group-Open");
    click(cx, window, "prs-group-Open");
    for read in 1..=2 {
        shows(cx, window, ROW);
        click(cx, window, ROW);
        shows(cx, window, "pull-section-Changes");
        click(cx, window, "pull-section-Changes");
        until(cx, window, |window| !window.find_all("source").is_empty());
        assert_eq!(reads.load(Ordering::Relaxed), read);
        // The x of a tab is there while the pointer is on it.
        cx.update_window(window.into(), |_, window, cx| {
            window.hover(TAB, cx);
            window.render_frame(cx);
            window.click(format!("{TAB}-close"), cx);
        })
        .unwrap();
    }
}

#[gpui_kit::test]
fn a_refresh_reads_a_diff_again_that_github_did_not_give(cx: &mut TestAppContext) {
    let (github, refused) = (github(), Arc::new(AtomicBool::new(true)));
    let refuses = refused.clone();
    let exec = Exec::fake(move |command| {
        let diff = command.argv.last().is_some_and(|last| last.starts_with("repos/"));
        match diff && refuses.load(Ordering::Relaxed) {
            true => Output {
                code: Some(1),
                ..Output::default()
            },
            false => github(command),
        }
    });
    let (window, _) = open_pulls(cx, exec);
    shows(cx, window, "prs-group-Open");
    click(cx, window, "prs-group-Open");
    shows(cx, window, ROW);
    click(cx, window, ROW);
    shows(cx, window, "pull-section-Changes");
    click(cx, window, "pull-section-Changes");
    shows(cx, window, "pull-file-app/view.go");
    refused.store(false, Ordering::Relaxed);
    click(cx, window, "pull-refresh");
    until(cx, window, |window| !window.find_all("source").is_empty());
}

#[gpui_kit::test]
fn a_project_that_is_not_on_github_says_so(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), Exec::fake(github()));
    store.update(cx, |store, cx| store.show_tab(PanelTab::Prs, cx));
    until(cx, window, |window| {
        let note = window.try_find("prs-note");
        let says = note.and_then(|note| note.label().map(String::from));
        says.is_some_and(|says| says.starts_with("No repository of this project has a GitHub remote."))
    });
}

#[gpui_kit::test]
fn without_a_sign_in_it_says_what_to_run(cx: &mut TestAppContext) {
    let refused = |_: &Command| Output {
        code: Some(4),
        ..Output::default()
    };
    let (window, _) = open_pulls(cx, Exec::fake(refused));
    until(cx, window, |window| {
        let note = window.try_find("prs-note");
        note.is_some_and(|note| note.label() == Some("Run gh auth login on this machine"))
    });
}

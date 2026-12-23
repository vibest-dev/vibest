//! The PRs page, on a GitHub played from memory.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{ElementId, Entity, TestAppContext, WindowHandle};
use serde_json::Value;
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::store::Store;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, fixture, no_start, open_with, snapshot_from, until, with_screens};

const ROW: &str = "pull-https://github.com/shop/web/pull/12";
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

/// The page of a project whose repository is on GitHub.
fn open_pulls(cx: &mut TestAppContext, exec: Exec) -> (WindowHandle<Root>, Entity<Store>) {
    let state = fixture("focus").to_string().replace("\"h/", "\"github.com/h/");
    let state: Value = serde_json::from_str(&state).unwrap();
    let snapshot = snapshot_from(&state);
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

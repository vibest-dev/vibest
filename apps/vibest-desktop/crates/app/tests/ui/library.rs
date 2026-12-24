//! The Library page, on a project folder played from memory.

use gpui_kit::TestAppContext;
use gpui_kit::test::TestWindowExt;
use serde_json::{Value, json};
use vibest_api::Request;
use vibest_desktop::fake::page;
use vibest_state::file_meta::PROJECT_FILES;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, fixture, groups_of, no_start, open_on, snapshot_from, snapshot_of, until, with_screens};

fn entry(path: &str, kind: &str, size: u32, modified: u32) -> Value {
    json!({ "path": path, "type": kind, "size": size, "modifiedAt": modified })
}

#[gpui_kit::test]
fn the_library_sorts_its_files_and_opens_one(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let vibestd = with_screens(&snapshot);
    let folder = json!({
        "directory": "/home/project",
        "preferences": "/home/project/preferences.md",
        "notes": "/home/project/notes.md",
        "memory": "/home/project/memory",
        "artifacts": "/home/project/artifacts",
    });
    let files = json!([
        entry("artifacts", "directory", 0, 3000),
        entry("artifacts/first.md", "file", 10, 1000),
        entry("artifacts/second.md", "file", 20, 2000),
    ]);
    vibestd.data().answers.extend([
        ("GET /api/project/current".to_string(), folder),
        ("GET /api/fs/find".to_string(), page(&files)),
        ("GET /api/fs/read".to_string(), "# Plan\n\nWhat comes next.\n".into()),
    ]);
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    store.update(cx, |store, cx| store.show_tab(PanelTab::Library, cx));
    until(cx, window, |window| {
        window.try_find("recent-artifacts/second.md").is_some() && window.try_find("library:artifacts").is_some()
    });

    let (first, second) = ("library:artifacts/first.md", "library:artifacts/second.md");
    click(cx, window, "library:artifacts");
    until(cx, window, |window| window.try_find(second).is_some());
    for first_on_top in [true, false] {
        until(cx, window, |window| {
            (window.find(first).bounds().top() < window.find(second).bounds().top()) == first_on_top
        });
        click(cx, window, "library-modified");
    }

    click(cx, window, second);
    let path = store.read_with(cx, |store, _| {
        store.panel().visible_file().map(|file| file.path.clone())
    });
    assert_eq!(path.as_deref(), Some("/home/project/artifacts/second.md"));

    // Everything else in the folder is not asked for.
    let finds = vibestd.asked("GET /api/fs/find");
    let named = |find: &Request| {
        PROJECT_FILES
            .iter()
            .any(|name| find.path.ends_with(&format!("query={name}")))
    };
    assert!(!finds.is_empty() && finds.iter().all(named));
}

#[gpui_kit::test]
fn a_machine_whose_files_cannot_be_read_has_no_library(cx: &mut TestAppContext) {
    let mut state = fixture("machines");
    let machine = &mut state["steps"][0]["inventory"]["data"][0];
    machine["target"] = json!({ "type": "iroh" });
    machine["here"] = json!([]);
    let snapshot = snapshot_from(&state);
    let groups = groups_of(&snapshot);
    let away = groups.iter().find(|group| group.label == "tool").unwrap();
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    click(cx, window, format!("project-{}", away.key));
    store.update(cx, |store, cx| store.show_tab(PanelTab::Library, cx));
    until(cx, window, |window| {
        let message = window.try_find("library-message");
        message.is_some_and(|message| message.label() == Some("Files are read over SSH; mac-mini has none"))
    });
    assert!(vibestd.asked("GET /api/fs/find").is_empty());
}

//! A link in the text of a terminal: the file it opens, here or on another machine.

use super::*;

#[tokio::test]
async fn a_link_in_a_terminal_opens_its_file_at_the_line() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let found = json!([{ "words": ["README.md"], "in": "/work", "stdout": "2\0text\0/work/README.md" }]);
    let (mut store, woken) = store_over(&vibestd, &found).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    store.open_link(None, Some("/work".into()), vec!["README.md:3".into()], None);
    until(&woken, || {
        store.poll();
        store.panel().focused().active().file().is_some()
    })
    .await;
    let file = store.panel().focused().active().file().unwrap().clone();
    assert_eq!(file.path, "/work/README.md");
    assert!(!store.panel().focused().options.md_source);
    assert_eq!(store.take_lines(&file), Some(FileMark::Lines(3..=3)));
}

#[tokio::test]
async fn a_path_that_is_not_in_the_terminals_folder_opens_from_the_projects() {
    let project = "/home/me/.vibest/projects/prj_1";
    let picture = format!("{project}/artifacts/a.png");
    let mut state = fixture("focus");
    state["answers"]["GET /api/project/current"] = json!({
        "directory": project,
        "preferences": format!("{project}/preferences.md"),
        "notes": format!("{project}/notes.md"),
        "memory": format!("{project}/memory"),
        "artifacts": format!("{project}/artifacts"),
    });
    let vibestd = FakeVibestd::from_state_fixture(&state);
    // The first path asked for is the one in the terminal's folder, the second the one in the project's.
    let found = json!([{
        "words": ["artifacts/a.png", picture],
        "in": "/work",
        "stdout": format!("2\0binary\0{picture}")
    }]);
    let (mut store, woken) = store_over(&vibestd, &found).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let vibest_project = Some(("env".into(), "prj".into(), "cards".into()));
    let links = vec!["artifacts/a.png".into()];
    store.open_link(Some("m1".into()), Some("/work".into()), links, vibest_project);
    // A file of the project's folder opens in Library.
    until(&woken, || {
        store.poll();
        store.panel().lists.open(PanelTab::Library).is_some()
    })
    .await;
    let file = store.panel().lists.open(PanelTab::Library).unwrap().clone();
    assert_eq!((file.path.as_str(), file.on.as_deref()), (picture.as_str(), Some("m1")));
    assert_eq!(file.project.map(|found| found.directory).as_deref(), Some(project));
}

#[tokio::test]
async fn of_the_ways_a_path_reads_the_one_on_the_other_machine_opens() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    // The second path asked for is the first reading without its line.
    let found = json!([{
        "words": ["/work/docs/a.md:3", "/work/docs/a.md", "/work/do"],
        "stdout": "2\0text\0/work/docs/a.md"
    }]);
    let (mut store, woken) = store_over(&vibestd, &found).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let readings = vec!["/work/docs/a.md:3".into(), "/work/do".into()];
    store.open_link(Some("m1".into()), Some("/work".into()), readings, None);
    until(&woken, || {
        store.poll();
        store.panel().focused().active().file().is_some()
    })
    .await;
    let file = store.panel().focused().active().file().unwrap().clone();
    assert_eq!(
        (file.path.as_str(), file.on.as_deref()),
        ("/work/docs/a.md", Some("m1"))
    );
    assert_eq!(store.take_lines(&file), Some(FileMark::Lines(3..=3)));
}

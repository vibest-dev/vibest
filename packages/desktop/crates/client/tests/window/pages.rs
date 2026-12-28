//! The pages of open files: what stays when another one is opened.

use std::sync::atomic::AtomicBool;

use super::*;
use vibest_client::files_page::FilesPage;
use vibest_client::panel_pages::Frame;
use vibest_client::preview::Content;

/// What stands in a page of files, and what is around it.
#[derive(Default)]
struct Files {
    frame: String,
    sheet: Sheet,
}

/// A file, and what is known of it.
type Sheet = Option<(PanelFile, &'static str)>;

impl Frame<Sheet> for Files {
    fn file(&self) -> Option<&PanelFile> {
        self.sheet.as_ref().map(|(file, _)| file)
    }

    fn sheet(&self) -> Sheet {
        self.sheet.clone()
    }

    fn put(&mut self, sheet: Sheet) {
        self.sheet = sheet;
    }
}

fn file(path: &str) -> PanelItem {
    PanelItem::File(PanelFile {
        path: path.into(),
        ..PanelFile::default()
    })
}

fn sheet(item: &PanelItem, words: &'static str) -> Sheet {
    item.file().map(|file| (file.clone(), words))
}

fn beside(store: &mut Store, item: &PanelItem) {
    store.change_panel(|panel| {
        panel
            .layout
            .move_tab(item, FIRST, TabDrop::Edge(vibest_state::split_layout::Side::Right))
    });
}

#[tokio::test]
async fn two_open_files_keep_their_own_views_across_projects() {
    static FILES: Slot<Pages<Files, Sheet>> = Slot::new();
    let mut app = App::new(&[|builder| {
        builder.slot(&FILES);
    }]);
    app.put(&STORE, store().await);
    let projects = app[&STORE].groups();
    let (one, two) = (projects[0].key.clone(), projects[1].key.clone());
    let (a, b) = (file("/work/a.rs"), file("/work/b.rs"));
    app[&STORE].open(Page::Project(one.clone()));
    app[&STORE].open_item(a.clone(), true);
    beside(&mut app[&STORE], &a);
    app[&STORE].show_tab(PanelTab::Overview);
    app[&STORE].open_item(b.clone(), true);
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    let first = app[&FILES].id(&a).unwrap();
    let second = app[&FILES].id(&b).unwrap();
    app[&FILES][first].sheet = sheet(&a, "find type");
    app[&FILES][second].sheet = sheet(&b, "find enum");
    app[&STORE].open(Page::Project(two));
    app[&STORE].open_item(a.clone(), true);
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    assert!(app[&FILES][app[&FILES].id(&a).unwrap()].sheet.is_none());
    app[&STORE].open(Page::Project(one));
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    let shown = |item: &PanelItem| app[&FILES][app[&FILES].id(item).unwrap()].sheet.clone();
    assert_eq!(shown(&a), sheet(&a, "find type"));
    assert_eq!(shown(&b), sheet(&b, "find enum"));
}

#[tokio::test]
async fn a_file_that_comes_back_is_the_one_that_was_on_screen() {
    static FILES: Slot<Pages<Files, Sheet>> = Slot::new();
    let mut app = App::new(&[|builder| {
        builder.slot(&FILES);
    }]);
    app.put(&STORE, store().await);
    let (a, b, c) = (file("/work/a.rs"), file("/work/b.rs"), file("/work/c.rs"));
    app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
    let open = |app: &mut App, item: &PanelItem, keep| {
        app[&STORE].open_item(item.clone(), keep);
        Pages::sync(app, &FILES, PanelTab::Files);
        app[&FILES].id(item).unwrap()
    };
    let page = open(&mut app, &a, true);
    app[&FILES][page] = Files {
        frame: "tree".into(),
        sheet: sheet(&a, "find a"),
    };
    // The page goes on to another file. What stands in it stays until that one is read.
    assert!(open(&mut app, &b, true) == page);
    assert_eq!(app[&FILES][page].sheet, sheet(&a, "find a"));
    // Another one was opened before that. Nothing is known of `b`, so `c` stays when `b` is opened again.
    assert!(open(&mut app, &c, true) == page);
    app[&FILES][page].sheet = sheet(&c, "find c");
    assert!(open(&mut app, &b, true) == page);
    assert_eq!(app[&FILES][page].sheet, sheet(&c, "find c"));
    app[&FILES][page].sheet = sheet(&b, "find b");
    for (item, words) in [(&a, "find a"), (&c, "find c"), (&b, "find b")] {
        assert!(open(&mut app, item, true) == page);
        assert_eq!(app[&FILES][page].sheet, sheet(item, words));
        assert_eq!(app[&FILES][page].frame, "tree");
    }
    // In a place of its own it is there at once, and the page it leaves stays where it is.
    beside(&mut app[&STORE], &b);
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    let own = app[&FILES].id(&b).unwrap();
    assert!(own != page);
    assert_eq!(app[&FILES][own].sheet, sheet(&b, "find b"));
    // A file that was closed is not kept.
    open(&mut app, &c, true);
    open(&mut app, &a, true);
    app[&STORE].change_panel(|panel| panel.close_item(&c));
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    assert!(open(&mut app, &c, true) == page);
    assert_eq!(app[&FILES][page].sheet, sheet(&a, "find a"));
}

#[tokio::test]
async fn the_file_on_screen_stays_until_the_next_one_can_be_drawn() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let exec = Exec::played(&json!([
        { "words": ["files", "/work/a.rs"], "stdout": "a" },
        { "words": ["files", "/work/b.rs"], "stdout": "b", "afterMs": 1500 },
        { "words": ["files", "/work/c.png"], "stdout": "c" },
    ]));
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let open = |store: &mut Store, name: &str| {
        let file = PanelFile {
            on: Some("mini".into()),
            path: format!("/work/{name}"),
            ..PanelFile::default()
        };
        store.open_item(PanelItem::File(file), false);
    };
    let poll = |page: &mut FilesPage, store: &Store| page.poll(store, Some(store.panel().focused().active()));
    let is = |page: &FilesPage, name: &str, text: &str| {
        page.file().is_some_and(|file| file.path == format!("/work/{name}"))
            && matches!(page.preview().content(), Content::Text { text: shown, .. } if shown == text)
    };
    let mut page = FilesPage::default();
    open(&mut store, "a.rs");
    poll(&mut page, &store);
    assert_eq!(*page.preview().content(), Content::Message("Loading file…".into()));
    until(&woken, || {
        poll(&mut page, &store);
        is(&page, "a.rs", "a")
    })
    .await;
    open(&mut store, "b.rs");
    poll(&mut page, &store);
    assert!(is(&page, "a.rs", "a") && page.preview().is_turning() && !page.preview().is_late());
    until(&woken, || {
        poll(&mut page, &store);
        page.preview().is_late()
    })
    .await;
    assert!(is(&page, "a.rs", "a"));
    until(&woken, || {
        poll(&mut page, &store);
        is(&page, "b.rs", "b")
    })
    .await;
    open(&mut store, "c.png");
    until(&woken, || {
        poll(&mut page, &store);
        page.preview().undecoded().is_some()
    })
    .await;
    assert!(is(&page, "b.rs", "b"));
    page.decoded();
    assert_eq!(*page.preview().content(), Content::Image((*b"c").into()));
}

#[tokio::test]
async fn a_file_that_comes_back_is_read_again() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let is_changed = Arc::new(AtomicBool::new(false));
    let changed = is_changed.clone();
    let exec = Exec::fake(move |command| {
        let is = |path: &str| command.argv.iter().any(|arg| arg == path);
        let stdout = match changed.load(Ordering::Relaxed) {
            true if is("/work/a.rs") => "a2",
            _ if is("/work/a.rs") => "a",
            _ if is("/work/b.rs") => "b",
            _ => return Output::default(),
        };
        Output {
            code: Some(0),
            stdout: stdout.into(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let poll = |page: &mut FilesPage, store: &Store| page.poll(store, Some(store.panel().focused().active()));
    let is =
        |page: &FilesPage, words: &str| matches!(page.preview().content(), Content::Text { text, .. } if text == words);
    let mut page = FilesPage::default();
    store.open_item(file("/work/a.rs"), true);
    poll(&mut page, &store);
    // That a file is on its way is nothing to keep.
    assert!(page.file().is_some() && page.file_read().is_none());
    until(&woken, || {
        poll(&mut page, &store);
        is(&page, "a")
    })
    .await;
    let sheet = page.sheet();
    store.open_item(file("/work/b.rs"), true);
    until(&woken, || {
        poll(&mut page, &store);
        is(&page, "b")
    })
    .await;
    is_changed.store(true, Ordering::Relaxed);
    store.open_item(file("/work/a.rs"), true);
    page.put(sheet);
    assert!(is(&page, "a"));
    poll(&mut page, &store);
    assert!(is(&page, "a") && !page.preview().is_turning());
    until(&woken, || {
        poll(&mut page, &store);
        is(&page, "a2")
    })
    .await;
}

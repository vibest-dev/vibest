//! The pages of open files: what stays when another one is opened.

use super::*;
use vibest_client::files_page::FilesPage;
use vibest_client::panel_pages::Frame;
use vibest_client::preview::Content;

/// What stands in a page of files, and what is around it.
#[derive(Default)]
struct Sheet {
    frame: String,
    file: String,
}

impl Frame for Sheet {
    fn trade(&mut self, other: &mut Self) {
        std::mem::swap(&mut self.file, &mut other.file);
    }

    fn copy_file(&self) -> Self {
        Sheet {
            file: self.file.clone(),
            ..Sheet::default()
        }
    }
}

#[tokio::test]
async fn two_open_files_keep_their_own_views_across_projects() {
    static FILES: Slot<Pages<Sheet>> = Slot::new();
    let mut app = App::new(&[|builder| {
        builder.slot(&FILES);
    }]);
    app.put(&STORE, store().await);
    let projects = app[&STORE].groups();
    let (one, two) = (projects[0].key.clone(), projects[1].key.clone());
    let file = |path: &str| {
        PanelItem::File(PanelFile {
            path: path.into(),
            ..PanelFile::default()
        })
    };
    let (a, b) = (file("/work/a.rs"), file("/work/b.rs"));
    app[&STORE].open(Page::Project(one.clone()));
    app[&STORE].open_item(a.clone(), true);
    app[&STORE].change_panel(|panel| {
        panel
            .layout
            .move_tab(&a, FIRST, TabDrop::Edge(vibest_state::split_layout::Side::Right))
    });
    app[&STORE].show_tab(PanelTab::Overview);
    app[&STORE].open_item(b.clone(), true);
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    let first = app[&FILES].id(&a).unwrap();
    let second = app[&FILES].id(&b).unwrap();
    app[&FILES][first].file = "find type".into();
    app[&FILES][second].file = "find enum".into();
    app[&STORE].open(Page::Project(two));
    app[&STORE].open_item(a.clone(), true);
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    assert!(app[&FILES][app[&FILES].id(&a).unwrap()].file.is_empty());
    app[&STORE].open(Page::Project(one));
    Pages::sync(&mut app, &FILES, PanelTab::Files);
    assert_eq!(app[&FILES][app[&FILES].id(&a).unwrap()].file, "find type");
    assert_eq!(app[&FILES][app[&FILES].id(&b).unwrap()].file, "find enum");
}

#[tokio::test]
async fn another_file_takes_its_place_in_the_page_on_screen() {
    static FILES: Slot<Pages<Sheet>> = Slot::new();
    let mut app = App::new(&[|builder| {
        builder.slot(&FILES);
    }]);
    app.put(&STORE, store().await);
    let file = |path: &str| {
        PanelItem::File(PanelFile {
            path: path.into(),
            ..PanelFile::default()
        })
    };
    let (a, b, c) = (file("/work/a.rs"), file("/work/b.rs"), file("/work/c.rs"));
    app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
    let open = |app: &mut App, item: &PanelItem, keep| {
        app[&STORE].open_item(item.clone(), keep);
        Pages::sync(app, &FILES, PanelTab::Files);
        app[&FILES].id(item).unwrap()
    };
    let page = open(&mut app, &a, false);
    app[&FILES][page] = Sheet {
        frame: "tree".into(),
        file: "a".into(),
    };
    // The page goes on to another file. What stands in it stays until that one is read.
    assert!(open(&mut app, &b, true) == page);
    assert_eq!(app[&FILES][page].file, "a");
    app[&FILES][page].file = "b".into();
    // The file before keeps its tab, and what is known of it.
    assert!(open(&mut app, &c, false) == page);
    app[&FILES][page].file = "c".into();
    for (item, file) in [(&b, "b"), (&c, "c")] {
        assert!(open(&mut app, item, false) == page);
        assert_eq!(app[&FILES][page].file, file);
        assert_eq!(app[&FILES][page].frame, "tree");
    }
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

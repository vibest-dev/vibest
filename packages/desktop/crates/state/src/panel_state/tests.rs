use super::*;

fn file(path: &str) -> PanelItem {
    PanelItem::File(PanelFile {
        path: path.into(),
        ..PanelFile::default()
    })
}

#[test]
fn open_item_right_splits_replaces_only_own_preview_and_close_evidence_returns_to_overview() {
    let mut panel = PanelState::default();
    let doc = file("/a/prices.md");
    let pic = file("/a/after.png");
    let other_pic = file("/a/before.png");
    panel.open_item(doc.clone(), false);
    assert_eq!(panel.focused().active(), &doc);
    panel.open_item_right(pic.clone(), None);
    assert!(panel.layout.tree.is_split());
    assert_eq!(panel.layout.places[FIRST].active(), &doc);
    let right = panel.layout.place_of(&pic).unwrap().to_owned();
    assert_ne!(right, FIRST);
    assert_eq!(panel.layout.places[&right].active(), &pic);

    // Opening another right preview for the same question replaces only its earlier right preview.
    panel.open_item_right(other_pic.clone(), Some(&pic));
    assert_eq!(panel.layout.place_of(&pic), None);
    assert_eq!(panel.layout.place_of(&other_pic), Some(right.as_str()));

    panel.close_evidence(&other_pic);
    assert!(!panel.layout.tree.is_split());
    assert_eq!(panel.layout.places[FIRST].active(), &doc);

    panel.close_evidence(&doc);
    assert_eq!(panel.layout.places[FIRST].active(), &OVERVIEW);
}

#[test]
fn open_item_right_never_replaces_unrelated_panes_or_kept_tabs() {
    let mut panel = PanelState::default();
    let changes = PanelItem::Tab(PanelTab::Changes);
    panel.open_item(changes.clone(), true);
    panel.layout.move_tab(&changes, FIRST, TabDrop::Edge(Side::Down));
    let bottom = panel.layout.place_of(&changes).unwrap().to_owned();

    let kept = file("/a/kept.rs");
    panel.layout.tree.focus(FIRST);
    panel.open_item(kept.clone(), true);
    panel.layout.move_tab(&kept, FIRST, TabDrop::Edge(Side::Right));
    let kept_pane = panel.layout.place_of(&kept).unwrap().to_owned();

    panel.layout.tree.focus(FIRST);
    let pic = file("/a/after.png");
    panel.open_item_right(pic.clone(), None);

    // Both Changes (in the bottom pane) and the kept file remain untouched.
    assert_eq!(panel.layout.place_of(&changes), Some(bottom.as_str()));
    assert_eq!(panel.layout.place_of(&kept), Some(kept_pane.as_str()));
    let pic_pane = panel.layout.place_of(&pic).unwrap();
    assert_ne!(pic_pane, FIRST);
    assert_ne!(pic_pane, bottom);
    assert_ne!(pic_pane, kept_pane);
}

#[test]
fn close_evidence_on_inactive_preview_keeps_current_tab() {
    let mut panel = PanelState::default();
    let doc = file("/a/prices.md");
    panel.open_item(doc.clone(), false);
    panel.open_item(PanelItem::Tab(PanelTab::Agents), true);
    assert_eq!(panel.layout.places[FIRST].active(), &PanelItem::Tab(PanelTab::Agents));

    panel.close_evidence(&doc);
    assert_eq!(panel.layout.place_of(&doc), None);
    assert_eq!(panel.layout.places[FIRST].active(), &PanelItem::Tab(PanelTab::Agents));
}

#[test]
fn list_tab_evidence_reports_visible_and_closes_back_to_overview() {
    let mut panel = PanelState::default();
    let artifact = PanelItem::File(PanelFile {
        path: "/proj/artifacts/prices.md".into(),
        project: Some(crate::panel_tabs::FileProject {
            directory: "/proj".into(),
            label: "Shop".into(),
        }),
        ..PanelFile::default()
    });
    panel.open_item(artifact.clone(), false);
    assert!(panel.shows_item(&artifact));
    assert!(panel.is_front_item(&artifact));
    assert_eq!(panel.layout.places[FIRST].active(), &PanelItem::Tab(PanelTab::Library));

    panel.close_evidence(&artifact);
    assert!(!panel.shows_item(&artifact));
    assert_eq!(panel.lists.open(PanelTab::Library), None);
    assert_eq!(panel.layout.places[FIRST].active(), &OVERVIEW);
}

#[test]
fn is_kept_tab_distinguishes_kept_split_tabs_from_transient_previews() {
    let mut panel = PanelState::default();
    let doc = file("/a/prices.md");
    let kept = file("/a/after.svg");

    assert!(!panel.is_kept_tab(&doc));
    panel.open_item(doc.clone(), false);
    assert!(!panel.is_kept_tab(&doc));

    panel.open_item(kept.clone(), true);
    panel.layout.move_tab(&kept, FIRST, TabDrop::Edge(Side::Right));
    let kept_pane = panel.layout.place_of(&kept).unwrap().to_owned();
    assert!(panel.is_kept_tab(&kept));

    // Selecting an already-kept split tab via open_item_right focuses it without replacing other panes.
    panel.layout.tree.focus(FIRST);
    panel.open_item_right(kept.clone(), None);
    assert_eq!(panel.layout.place_of(&kept), Some(kept_pane.as_str()));
    assert_eq!(panel.layout.tree.focused(), kept_pane);
}

#[test]
fn open_item_preview_focuses_existing_kept_tab_for_list_items_without_duplicate() {
    let mut panel = PanelState::default();
    let pull = PanelItem::File(PanelFile {
        path: "https://github.com/me/shop/pull/31".into(),
        pull: Some(Box::new(crate::panel_tabs::FilePull::new(
            31,
            crate::pulls::PullState::Open,
        ))),
        ..PanelFile::default()
    });
    let doc = PanelItem::File(PanelFile {
        path: "/proj/artifacts/prices.md".into(),
        project: Some(crate::panel_tabs::FileProject {
            directory: "/proj".into(),
            label: "Shop".into(),
        }),
        ..PanelFile::default()
    });
    let issue = PanelItem::File(PanelFile {
        path: "iss_1".into(),
        issue: Some(Box::new(crate::panel_tabs::IssueRef {
            environment_id: "env".into(),
            project_id: "prj".into(),
            issue_id: "iss_1".into(),
            number: 8,
        })),
        ..PanelFile::default()
    });

    for (item, tab) in [
        (&pull, PanelTab::Prs),
        (&doc, PanelTab::Library),
        (&issue, PanelTab::Issues),
    ] {
        // User keeps the item in its own tab, then switches back to Overview.
        panel.open_item(item.clone(), true);
        assert!(panel.is_kept_tab(item));
        panel.open_item(OVERVIEW, true);
        assert!(!panel.shows_item(item));

        // Plain click (`keep = false`) focuses the kept tab and opens no duplicate inside its list tab.
        panel.open_item(item.clone(), false);
        assert_eq!(panel.lists.open(tab), None);
        assert!(panel.shows_item(item));
        assert!(panel.is_front_item(item));
        assert_eq!(panel.focused().active(), item);

        // Returning to Overview switches away without closing the kept tab.
        panel.return_to_overview(item);
        assert!(!panel.shows_item(item));
        assert!(panel.is_kept_tab(item));
        assert_eq!(panel.layout.places[FIRST].active(), &OVERVIEW);
    }
}

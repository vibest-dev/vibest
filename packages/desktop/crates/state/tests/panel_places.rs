use serde_json::json;
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::{FIRST, Moved, PanelItem, PanelState, Panels, TabDrop, project_panel};
use vibest_state::panel_tabs::{IssueRef, PanelFile, PanelTab, WorkflowRef};
use vibest_state::split_layout::Side;

const AGENTS: PanelItem = PanelItem::Tab(PanelTab::Agents);
const ATTENTION: PanelItem = PanelItem::Tab(PanelTab::Attention);
const ISSUES: PanelItem = PanelItem::Tab(PanelTab::Issues);
const OVERVIEW: PanelItem = PanelItem::Tab(PanelTab::Overview);

fn file(name: &str) -> PanelItem {
    PanelItem::File(PanelFile {
        path: name.into(),
        ..PanelFile::default()
    })
}

#[test]
fn a_saved_row_opens_as_one_place_and_a_new_repository_also_has_prs() {
    let old: PanelState = serde_json::from_value(json!({
        "open":["overview","agents"], "active":"agents", "mdSource":true, "filesTreeOpen":false
    }))
    .unwrap();
    let key = ProjectKey::repository("a");
    let panels = Panels::from([(key.clone(), old)]);
    let old = project_panel(&panels, Some(&key), true);
    assert_eq!(old.focused().active(), &AGENTS);
    assert!(old.focused().options.md_source && !old.focused().options.files_tree_open);
    assert_eq!(old.focused().tabs.len(), 2);
    assert_eq!(
        project_panel(&panels, Some(&ProjectKey::repository("b")), true)
            .focused()
            .tabs
            .len(),
        5
    );
}

#[test]
fn a_saved_panel_gets_attention_once_after_overview() {
    let saved = |panel: &PanelState| -> PanelState {
        let mut panel: PanelState = serde_json::from_value(json!(panel)).unwrap();
        panel.add_attention();
        panel
    };
    let old = json!({ "open": ["overview", "agents"], "active": "agents" });
    let mut old: PanelState = serde_json::from_value(old).unwrap();
    old.add_attention();
    assert_eq!(old.focused().tabs, [OVERVIEW, ATTENTION, AGENTS]);
    assert_eq!(old.focused().active(), &AGENTS);
    let mut kept = saved(&old);
    assert_eq!(kept, old);
    kept.close_item(&ATTENTION);
    assert_eq!(saved(&kept).focused().tabs, [OVERVIEW, AGENTS]);
}

#[test]
fn nested_places_keep_their_selection_on_a_move_zoom_and_restart() {
    let mut panel = PanelState::default();
    panel.layout.move_tab(&AGENTS, FIRST, TabDrop::Edge(Side::Right));
    panel.layout.move_tab(&ISSUES, "1", TabDrop::Edge(Side::Down));
    panel.layout.drop_on(&Moved::Place("1".into()), "2", None);
    panel.layout.drop_on(&Moved::Place("2".into()), FIRST, Some(Side::Up));
    assert_eq!(panel.focused().active(), &ISSUES);
    panel.layout.tree.toggle_zoom("1");
    assert_eq!(panel.layout.visible().collect::<Vec<_>>(), [&AGENTS]);
    let mut restored: PanelState = serde_json::from_value(json!(panel)).unwrap();
    assert_eq!(restored, panel);
    restored.layout.tree.toggle_zoom("1");
    restored.layout.move_tab(&ISSUES, "1", TabDrop::Row(0));
    assert_eq!(restored.focused().tabs, [ISSUES, AGENTS]);
    assert_eq!(restored.layout.tree.panes().len(), 2);
    restored.layout.move_tab(&OVERVIEW, "1", TabDrop::Row(0));
    restored.layout.move_tab(&ISSUES, FIRST, TabDrop::Row(0));
    assert_eq!(restored.focused().tabs, [OVERVIEW, ISSUES, ATTENTION]);
    restored.close_item(&AGENTS);
    assert!(!restored.layout.tree.is_split());
}

#[test]
fn the_page_of_an_issue_is_a_tab_that_leads_back_to_issues() {
    let issue = |number| {
        let at = IssueRef {
            environment_id: "mini".into(),
            project_id: "prj_1".into(),
            issue_id: format!("iss_{number}"),
            number,
        };
        PanelItem::File(PanelFile {
            path: at.issue_id.clone(),
            issue: Some(at.into()),
            ..PanelFile::default()
        })
    };
    let mut panel = PanelState::default();
    panel.open_item(issue(1), false);
    panel.open_item(issue(2), false);
    assert_eq!(panel.layout.place_of(&issue(1)), None);
    assert_eq!(issue(2).page(), PanelTab::Issues);
    let saved: PanelState = serde_json::from_value(json!(panel)).unwrap();
    assert_eq!(saved.focused().active(), &issue(2));
    panel.close_item(&issue(2));
    assert_eq!(panel.focused().active(), &ISSUES);
}

#[test]
fn the_page_of_a_run_stays_when_the_person_works_in_another_folder() {
    let at = WorkflowRef {
        environment_id: "mini".into(),
        run_id: "wfr_1".into(),
        creator_session_id: "ses_1".into(),
        title: "Review".into(),
    };
    let run = PanelItem::File(PanelFile {
        path: at.run_id.clone(),
        workflow: Some(at.into()),
        ..PanelFile::default()
    });
    let folders = ["/work", "/work/trees/film"];
    let mut panel = PanelState::default();
    panel.open_item(file("/work/a.md"), false);
    panel.work_in(None, Some(folders[1]), &folders);
    assert_eq!(panel.layout.place_of(&file("/work/a.md")), None);
    panel.open_item(run.clone(), false);
    panel.work_in(None, Some(folders[1]), &folders);
    assert!(panel.layout.place_of(&run).is_some());
}

#[test]
fn a_preview_follows_its_tab_and_a_kept_file_stays_beside_it() {
    let mut panel = PanelState::default();
    let files = PanelItem::Tab(PanelTab::Files);
    panel.open_item(files.clone(), true);
    panel.open_item(file("a"), false);
    panel.layout.move_tab(&file("a"), FIRST, TabDrop::Edge(Side::Right));
    panel.open_item(files.clone(), true);
    panel.open_item(file("b"), false);
    assert_eq!(panel.layout.place_of(&file("a")), None);
    assert_eq!(panel.layout.place_of(&file("b")), Some("1"));
    assert_eq!(panel.layout.places[FIRST].active(), &files);
    panel.open_item(file("b"), true);
    panel.open_item(file("c"), false);
    panel.layout.move_tab(&file("c"), "1", TabDrop::Edge(Side::Left));
    assert_eq!(panel.layout.visible().filter_map(PanelItem::file).count(), 2);
    panel.keep_only(file("b"));
    assert_eq!(panel.layout.visible().count(), 2);
    assert_eq!(panel.focused().active(), &file("b"));
}

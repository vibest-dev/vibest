use std::collections::HashMap;

use serde_json::json;
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::{FIRST, Moved, PanelItem, PanelState, Panels, TabDrop, project_panel};
use vibest_state::panel_tabs::{FileProject, FilePull, IssueRef, PanelFile, PanelTab, WorkflowRef};
use vibest_state::pulls::PullState;
use vibest_state::split_layout::Side;

const AGENTS: PanelItem = PanelItem::Tab(PanelTab::Agents);
const ATTENTION: PanelItem = PanelItem::Tab(PanelTab::Attention);
const ISSUES: PanelItem = PanelItem::Tab(PanelTab::Issues);
const LIBRARY: PanelItem = PanelItem::Tab(PanelTab::Library);
const OVERVIEW: PanelItem = PanelItem::Tab(PanelTab::Overview);
const PRS: PanelItem = PanelItem::Tab(PanelTab::Prs);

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
        4
    );
}

#[test]
fn a_saved_panel_with_an_unknown_tab_comes_back_with_overview() {
    let single: PanelState = serde_json::from_value(json!({
        "tree": { "root": { "pane": "0" }, "used": ["0"], "zoomed": false },
        "places": {
            "0": { "tabs": ["overview", "unknown", "agents"], "selected": 1, "filesTreeOpen": true, "mdSource": false }
        },
        "attentionAdded": true
    }))
    .unwrap();
    assert_eq!(single.focused().tabs, [OVERVIEW, AGENTS]);
    assert_eq!(single.focused().active(), &OVERVIEW);

    let other: PanelState = serde_json::from_value(json!({
        "tree": { "root": { "pane": "0" }, "used": ["0"], "zoomed": false },
        "places": {
            "0": { "tabs": ["overview", "unknown", "agents"], "selected": 2, "filesTreeOpen": true, "mdSource": false }
        }
    }))
    .unwrap();
    assert_eq!(other.focused().tabs, [OVERVIEW, AGENTS]);
    assert_eq!(other.focused().active(), &AGENTS);

    let split: PanelState = serde_json::from_value(json!({
        "tree": {
            "root": { "split": { "axis": "row", "parts": [
                { "share": 0.5, "node": { "pane": "0" } },
                { "share": 0.5, "node": { "pane": "1" } }
            ] } },
            "used": ["0", "1"],
            "zoomed": false
        },
        "places": {
            "0": { "tabs": ["overview", "agents"], "selected": 1, "filesTreeOpen": true, "mdSource": false },
            "1": { "tabs": ["unknown"], "selected": 0, "filesTreeOpen": true, "mdSource": false }
        }
    }))
    .unwrap();
    assert!(!split.layout.tree.is_split());
    assert_eq!(split.focused().tabs, [OVERVIEW, AGENTS]);
    assert_eq!(split.focused().active(), &OVERVIEW);

    let old: PanelState = serde_json::from_value(json!({
        "open": ["overview", "unknown", "agents"], "active": "unknown"
    }))
    .unwrap();
    assert_eq!(old.focused().tabs, [OVERVIEW, AGENTS]);
    assert_eq!(old.focused().active(), &OVERVIEW);
}

#[test]
fn a_saved_panel_with_the_attention_tab_keeps_it_and_closing_clears_open_question() {
    assert!(!PanelState::default().focused().tabs.contains(&ATTENTION));
    assert!(
        !project_panel(&Panels::new(), Some(&ProjectKey::repository("a")), true)
            .focused()
            .tabs
            .contains(&ATTENTION)
    );

    let single: PanelState = serde_json::from_value(json!({
        "tree": { "root": { "pane": "0" }, "used": ["0"], "zoomed": false },
        "places": {
            "0": { "tabs": ["overview", "attention", "agents"], "selected": 1, "filesTreeOpen": true, "mdSource": false }
        },
        "openQuestion": ["env_1", "att_1"]
    }))
    .unwrap();
    assert_eq!(single.focused().tabs, [OVERVIEW, ATTENTION, AGENTS]);
    assert_eq!(single.focused().active(), &ATTENTION);
    assert_eq!(single.open_question, Some(("env_1".into(), "att_1".into())));

    let split: PanelState = serde_json::from_value(json!({
        "tree": {
            "root": { "split": { "axis": "row", "parts": [
                { "share": 0.5, "node": { "pane": "0" } },
                { "share": 0.5, "node": { "pane": "1" } }
            ] } },
            "used": ["0", "1"],
            "zoomed": false
        },
        "places": {
            "0": { "tabs": ["overview", "agents"], "selected": 1, "filesTreeOpen": true, "mdSource": false },
            "1": { "tabs": ["attention"], "selected": 0, "filesTreeOpen": true, "mdSource": false }
        }
    }))
    .unwrap();
    assert!(split.layout.tree.is_split());
    assert_eq!(split.focused().tabs, [ATTENTION]);
    assert_eq!(split.focused().active(), &ATTENTION);

    let old: PanelState = serde_json::from_value(json!({
        "open": ["overview", "attention", "agents"], "active": "attention"
    }))
    .unwrap();
    assert_eq!(old.focused().tabs, [OVERVIEW, ATTENTION, AGENTS]);
    assert_eq!(old.focused().active(), &ATTENTION);

    let mut panel = single;
    panel.layout.move_tab(&ATTENTION, FIRST, TabDrop::Row(3));
    assert_eq!(panel.focused().tabs, [OVERVIEW, AGENTS, ATTENTION]);
    panel.close_item(&ATTENTION);
    assert_eq!(panel.layout.place_of(&ATTENTION), None);
    assert_eq!(panel.open_question, None);

    panel.open_item(ATTENTION, true);
    panel.open_question = Some(("env_1".into(), "att_2".into()));
    panel.keep_only(AGENTS);
    assert_eq!(panel.layout.place_of(&ATTENTION), None);
    assert_eq!(panel.open_question, None);
}

#[test]
fn attention_opens_beside_overview_and_keeps_a_moved_place() {
    let mut panel = PanelState::default();
    let notes = PanelItem::Tab(PanelTab::Notes);

    panel.open_item(ATTENTION, true);
    assert_eq!(panel.focused().tabs, [OVERVIEW, ATTENTION, AGENTS, ISSUES]);
    assert_eq!(panel.focused().active(), &ATTENTION);

    panel.open_item(notes.clone(), true);
    assert_eq!(
        panel.focused().tabs,
        [OVERVIEW, ATTENTION, AGENTS, ISSUES, notes.clone()]
    );
    assert_eq!(panel.focused().active(), &notes);

    panel.layout.move_tab(&ATTENTION, FIRST, TabDrop::Row(5));
    assert_eq!(
        panel.focused().tabs,
        [OVERVIEW, AGENTS, ISSUES, notes.clone(), ATTENTION]
    );
    panel.open_item(OVERVIEW, true);
    panel.open_item(ATTENTION, true);
    assert_eq!(
        panel.focused().tabs,
        [OVERVIEW, AGENTS, ISSUES, notes.clone(), ATTENTION]
    );
    assert_eq!(panel.focused().active(), &ATTENTION);

    panel.close_item(&ATTENTION);
    panel.open_item(ATTENTION, true);
    assert_eq!(panel.focused().tabs, [OVERVIEW, ATTENTION, AGENTS, ISSUES, notes]);

    panel.close_item(&ATTENTION);
    panel.layout.move_tab(&ISSUES, FIRST, TabDrop::Edge(Side::Right));
    assert_eq!(panel.layout.tree.focused(), "1");
    panel.open_item(ATTENTION, true);
    assert_eq!(panel.focused().tabs, [ATTENTION, ISSUES]);
    assert_eq!(panel.focused().active(), &ATTENTION);

    panel.open_item(OVERVIEW, true);
    panel.open_item(ATTENTION, true);
    assert_eq!(panel.layout.tree.focused(), "1");
    assert_eq!(panel.focused().tabs, [ATTENTION, ISSUES]);
}

#[test]
fn a_saved_panel_with_an_open_question_keeps_it_across_serialization() {
    let mut panel = PanelState::default();
    assert!(!json!(&panel).as_object().unwrap().contains_key("openQuestion"));
    panel.open_question = Some(("env_1".into(), "att_1".into()));
    let restored: PanelState = serde_json::from_value(json!(&panel)).unwrap();
    assert_eq!(restored.open_question, Some(("env_1".into(), "att_1".into())));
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
    assert_eq!(restored.focused().tabs, [OVERVIEW, ISSUES]);
    restored.close_item(&AGENTS);
    assert!(!restored.layout.tree.is_split());
}

fn issue_file(number: u64) -> PanelFile {
    let at = IssueRef {
        environment_id: "mini".into(),
        project_id: "prj_1".into(),
        issue_id: format!("iss_{number}"),
        number,
    };
    PanelFile {
        path: at.issue_id.clone(),
        issue: Some(at.into()),
        ..PanelFile::default()
    }
}

fn pull_file(number: u64, state: PullState) -> PanelFile {
    PanelFile {
        path: format!("https://github.com/acme/vibest/pull/{number}"),
        pull: Some(Box::new(FilePull::new(number, state))),
        ..PanelFile::default()
    }
}

fn doc_file(name: &str) -> PanelFile {
    PanelFile {
        path: format!("/home/project/artifacts/{name}"),
        project: Some(FileProject {
            directory: "/home/project".into(),
            label: "demo".into(),
        }),
        ..PanelFile::default()
    }
}

#[test]
fn issues_prs_and_library_open_inside_their_list_tab_and_go_back() {
    let mut panel = PanelState::default();
    let (i1, i2) = (issue_file(1), issue_file(2));
    let (p1, p2) = (pull_file(31, PullState::Open), pull_file(32, PullState::Draft));
    let (d1, d2) = (doc_file("first.md"), doc_file("second.md"));

    // Open and switch inside Issues without adding a new tab or touching preview.
    panel.open_item(PanelItem::File(i1.clone()), false);
    assert_eq!(panel.focused().active(), &ISSUES);
    assert_eq!(panel.lists.open(PanelTab::Issues), Some(&i1));
    assert_eq!(panel.preview, None);
    assert_eq!(panel.focused().tabs, [OVERVIEW, AGENTS, ISSUES]);

    panel.open_item(PanelItem::File(i2.clone()), false);
    assert_eq!(panel.lists.open(PanelTab::Issues), Some(&i2));
    assert_eq!(panel.focused().tabs, [OVERVIEW, AGENTS, ISSUES]);

    // Open in PRs and Library: adds the list tab if closed, switches item in place.
    panel.open_item(PanelItem::File(p1.clone()), false);
    assert_eq!(panel.focused().active(), &PRS);
    assert_eq!(panel.lists.open(PanelTab::Prs), Some(&p1));
    panel.open_item(PanelItem::File(p2.clone()), false);
    assert_eq!(panel.lists.open(PanelTab::Prs), Some(&p2));

    panel.open_item(PanelItem::File(d1.clone()), false);
    assert_eq!(panel.focused().active(), &LIBRARY);
    assert_eq!(panel.lists.open(PanelTab::Library), Some(&d1));
    panel.open_item(PanelItem::File(d2.clone()), false);
    assert_eq!(panel.lists.open(PanelTab::Library), Some(&d2));

    // Pull state updates reach both open list items and kept tabs.
    let kept_pull = PanelItem::File(p1.clone());
    panel.open_item(kept_pull.clone(), true);
    assert_eq!(panel.focused().active(), &kept_pull);
    panel.set_pull_states(&HashMap::from([
        (p1.path.clone(), PullState::Merged),
        (p2.path.clone(), PullState::Closed),
    ]));
    assert_eq!(
        panel
            .lists
            .open(PanelTab::Prs)
            .and_then(|file| file.pull.as_ref())
            .map(|pull| pull.state),
        Some(PullState::Closed)
    );
    assert_eq!(
        panel
            .focused()
            .active()
            .file()
            .and_then(|file| file.pull.as_ref())
            .map(|pull| pull.state),
        Some(PullState::Merged)
    );

    // Clicking an inactive list tab keeps its open item; clicking it again goes back to the list.
    panel.click_tab(&ISSUES, true);
    assert_eq!(panel.focused().active(), &ISSUES);
    assert_eq!(panel.lists.open(PanelTab::Issues), Some(&i2));
    // While full-screen chat hides the panel (`visible = false`), clicking the active tab shows it without going back.
    panel.click_tab(&ISSUES, false);
    assert_eq!(panel.lists.open(PanelTab::Issues), Some(&i2));
    panel.click_tab(&ISSUES, true);
    assert_eq!(panel.lists.open(PanelTab::Issues), None);

    // Explicit back and list visibility toggle per page.
    panel.lists.back(PanelTab::Prs);
    assert_eq!(panel.lists.open(PanelTab::Prs), None);
    assert!(panel.lists.list_shown(PanelTab::Library));
    panel.lists.toggle_list(PanelTab::Library);
    assert!(!panel.lists.list_shown(PanelTab::Library));

    // Round-trip keeps open list items, hidden list flags, and kept double-clicked tabs.
    let saved: PanelState = serde_json::from_value(json!(panel)).unwrap();
    assert_eq!(saved, panel);
    assert_eq!(saved.lists.open(PanelTab::Library), Some(&d2));
    assert!(!saved.lists.list_shown(PanelTab::Library));
    assert!(saved.layout.place_of(&kept_pull).is_some());

    // Closing a list tab clears its open item.
    panel.close_item(&LIBRARY);
    assert_eq!(panel.lists.open(PanelTab::Library), None);

    // Keeping the currently open list item moves it into its own tab and returns the list tab to its list.
    panel.open_item(PanelItem::File(i1.clone()), false);
    assert_eq!(panel.lists.open(PanelTab::Issues), Some(&i1));
    panel.open_item(PanelItem::File(i1.clone()), true);
    assert_eq!(panel.focused().active(), &PanelItem::File(i1));
    assert_eq!(panel.lists.open(PanelTab::Issues), None);
}

#[test]
fn stored_preview_tabs_of_issues_prs_and_library_restore_inside_their_list_pages() {
    let issue = issue_file(4);
    let pull = pull_file(25, PullState::Open);
    let doc = doc_file("notes.md");

    // Old single-row layout with preview issue and Issues tab already open.
    let single: PanelState = serde_json::from_value(json!({
        "open": ["overview", "agents", "issues"],
        "files": [issue],
        "preview": issue,
        "active": issue
    }))
    .unwrap();
    assert_eq!(single.preview, None);
    assert_eq!(single.focused().tabs, [OVERVIEW, AGENTS, ISSUES]);
    assert_eq!(single.focused().active(), &ISSUES);
    assert_eq!(single.lists.open(PanelTab::Issues), Some(&issue));

    // Old single-row layout with preview PR when PRs tab was closed.
    let closed_list: PanelState = serde_json::from_value(json!({
        "open": ["overview", "agents"],
        "files": [pull],
        "preview": pull,
        "active": pull
    }))
    .unwrap();
    assert_eq!(closed_list.preview, None);
    assert_eq!(closed_list.focused().tabs, [OVERVIEW, AGENTS, PRS]);
    assert_eq!(closed_list.focused().active(), &PRS);
    assert_eq!(closed_list.lists.open(PanelTab::Prs), Some(&pull));

    // Split layout where preview doc was alone in pane 1 while Library was in pane 0 (pane 1 focused).
    let split: PanelState = serde_json::from_value(json!({
        "tree": {
            "root": { "split": { "axis": "row", "parts": [
                { "share": 0.5, "node": { "pane": "0" } },
                { "share": 0.5, "node": { "pane": "1" } }
            ] } },
            "used": ["0", "1"],
            "zoomed": false
        },
        "places": {
            "0": { "tabs": ["overview", "library"], "selected": 0, "filesTreeOpen": true, "mdSource": false },
            "1": { "tabs": [doc], "selected": 0, "filesTreeOpen": true, "mdSource": false }
        },
        "preview": doc
    }))
    .unwrap();
    assert!(!split.layout.tree.is_split());
    assert_eq!(split.preview, None);
    assert_eq!(split.focused().tabs, [OVERVIEW, LIBRARY]);
    assert_eq!(split.focused().active(), &LIBRARY);
    assert_eq!(split.lists.open(PanelTab::Library), Some(&doc));

    // Split layout where pane 0 (Overview) has focus and preview doc lives unfocused in pane 1:
    // Overview must keep focus and stay selected while the preview moves into Library.
    let unfocused: PanelState = serde_json::from_value(json!({
        "tree": {
            "root": { "split": { "axis": "row", "parts": [
                { "share": 0.5, "node": { "pane": "0" } },
                { "share": 0.5, "node": { "pane": "1" } }
            ] } },
            "used": ["1", "0"],
            "zoomed": false
        },
        "places": {
            "0": { "tabs": ["overview", "library"], "selected": 0, "filesTreeOpen": true, "mdSource": false },
            "1": { "tabs": [doc], "selected": 0, "filesTreeOpen": true, "mdSource": false }
        },
        "preview": doc
    }))
    .unwrap();
    assert!(!unfocused.layout.tree.is_split());
    assert_eq!(unfocused.preview, None);
    assert_eq!(unfocused.focused().tabs, [OVERVIEW, LIBRARY]);
    assert_eq!(unfocused.focused().active(), &OVERVIEW);
    assert_eq!(unfocused.lists.open(PanelTab::Library), Some(&doc));

    // Split layout where pane 0 (Overview) has focus and pane 1 has [Agents, preview doc] with doc selected:
    // pane 0 keeps Overview focused and pane 1 falls back to Agents.
    let unfocused_with_sibling: PanelState = serde_json::from_value(json!({
        "tree": {
            "root": { "split": { "axis": "row", "parts": [
                { "share": 0.5, "node": { "pane": "0" } },
                { "share": 0.5, "node": { "pane": "1" } }
            ] } },
            "used": ["1", "0"],
            "zoomed": false
        },
        "places": {
            "0": { "tabs": ["overview", "library"], "selected": 0, "filesTreeOpen": true, "mdSource": false },
            "1": { "tabs": ["agents", doc], "selected": 1, "filesTreeOpen": true, "mdSource": false }
        },
        "preview": doc
    }))
    .unwrap();
    assert!(unfocused_with_sibling.layout.tree.is_split());
    assert_eq!(unfocused_with_sibling.layout.tree.focused(), "0");
    assert_eq!(unfocused_with_sibling.focused().active(), &OVERVIEW);
    assert_eq!(unfocused_with_sibling.layout.places["1"].active(), &AGENTS);
    assert_eq!(unfocused_with_sibling.lists.open(PanelTab::Library), Some(&doc));

    // Kept (non-preview) tabs of an issue/PR/doc still survive restart so double-clicked tabs stay.
    let kept: PanelState = serde_json::from_value(json!({
        "open": ["overview", "issues"],
        "files": [issue],
        "preview": null,
        "active": issue
    }))
    .unwrap();
    assert_eq!(kept.focused().active(), &PanelItem::File(issue));
    assert_eq!(kept.lists.open(PanelTab::Issues), None);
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

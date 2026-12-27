//! Sidebar order and what the desktop keeps between starts.

use super::*;
use vibest_state::identity::{Field, RowId};

#[tokio::test]
async fn row_commands_follow_the_sidebar_order_across_panels() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_over(&vibestd, &json!([])).await;
    let project = &ProjectKey::repository("h/cards");
    store.open(Page::Project(project.clone()));
    until(&woken, || {
        store.poll();
        store.group_rows(project).len() == 3
    })
    .await;
    let order = |store: &Store| {
        store
            .group_rows(project)
            .into_iter()
            .map(|tab| tab.key())
            .collect::<Vec<_>>()
    };
    let [a, b, c]: [RowId; 3] = order(&store).try_into().unwrap();
    store.select_tab(project, &a);
    let right = store.group_rows(project)[2].clone();
    store.drop_terminal(
        project,
        &vibest_state::places::Moved::Tab(right),
        FIRST,
        Some(vibest_state::split_layout::Side::Right),
    );
    store.place_group_row(project, &b, &a, false);
    store.step_group_row(1);
    assert_eq!(store.shown_key().as_ref(), Some(&b));
    store.step_group_row(-1);
    assert_eq!(store.shown_key().as_ref(), Some(&c));
    store.move_group_row(-1);
    assert_eq!(order(&store), [b, c, a]);
    assert_eq!(store.focused_row(project), "1");
}

#[tokio::test]
async fn a_project_that_got_a_remote_keeps_its_page_and_its_tabs() {
    let mut before = store().await;
    before.open(Page::Project(ProjectKey::repository("h/cards")));
    before.show_tab(PanelTab::Issues);
    before.move_group_row(1);
    let saved = json!(before.saved()).to_string();
    let folder = ProjectKey::Folder {
        environment_id: "00000000-0000-4000-8000-000000000001".into(),
        directory: "/work/cards".into(),
    };
    let earlier = saved.replace(
        &json!(ProjectKey::repository("h/cards")).to_string(),
        &json!(folder).to_string(),
    );
    assert_ne!(earlier, saved);
    let mut after = store().await;
    after.restore(serde_json::from_str(&earlier).unwrap());
    assert_eq!(after.saved(), before.saved());
}

#[tokio::test]
async fn a_page_without_a_project_leads_back_to_the_one_before() {
    let mut store = store().await;
    let last = Page::Project(store.groups().last().unwrap().key.clone());
    store.open(last.clone());
    assert!(!store.leave_page());
    store.open(Page::Settings);
    store.open(Page::Attention);
    assert!(store.leave_page());
    assert_eq!(store.page(), &last);
}

#[tokio::test]
async fn a_state_file_of_the_present_client_is_read_and_written_as_it_is() {
    let mut store = store().await;
    let first = store.groups()[0].key.clone();
    let file = json!({
        "page": { "project": first },
        "arrangements": store.saved()["arrangements"],
        "tabs": store.saved()["tabs"],
        "terminalNumbers": store.saved()["terminalNumbers"],
        "chats": store.saved()["chats"],
        "start": store.saved()["start"],
        "panels": store.saved()["panels"],
        "panelMode": "hidden",
        "mainShare": 0.5,
        "sidebar": { "open": false, "width": 300.0, "projects": store.saved()["sidebar"]["projects"] },
        "projectColors": [],
        "agentFolds": [{ "row": RowId::session("machine", "a"), "folded": true }],
        "of a later version": [1],
    });
    store.restore(file.as_object().unwrap().clone());
    assert_eq!(store.page(), &Page::Project(first));
    assert!(!store.sidebar_open());
    assert_eq!(Value::Object(store.saved()), file);
}

#[tokio::test]
async fn the_panel_starts_as_wide_as_the_conversation_and_stays_where_it_was_dragged() {
    let mut store = store().await;
    assert_eq!(store.main_share().0, 0.5);
    let mut restored = |share: f32| {
        let saved = json!({ "mainShare": share });
        store.restore(saved.as_object().unwrap().clone());
        store.main_share().0
    };
    assert_eq!(restored(0.6), 0.6);
    // Nobody dragged it in a version that began with another width.
    assert_eq!(restored(1. / 2.4), 0.5);
}

#[tokio::test]
async fn the_old_layout_goes_but_not_the_words_or_the_project_panel() {
    let mut window = store().await;
    let project = ProjectKey::repository("h/cards");
    let row = window.group_of(&project).unwrap().tops[0].key();
    let old = json!({
        "sidebarOpen": false, "sidebarWidth": 400, "openProjectGroups": ["h/cards"],
        "projectOrder": ["h/cards"], "groupOrder-h/cards": [row.to_string()],
        "agentFolds": {"a":true}, "tabs": {"byProject":{}}, "splits":{"h/cards": {}},
        "projectColors": {"h/cards":"#ffcc00"},
        "unsent": { (row.to_string()): "Ready?", "start:h/cards": "Check the bill" },
        "untouched": {"name":"a"}
    });
    window.restore(old.as_object().unwrap().clone());
    assert!(window.sidebar_open());
    assert_eq!(window.sidebar_width(), vibest_client::store::SIDEBAR_WIDTH);
    assert_eq!(
        window.project_color(window.group_of(&project).unwrap()),
        Some("#ffcc00")
    );
    let saved = window.saved();
    assert_eq!(saved["untouched"], old["untouched"]);
    assert!(saved.keys().all(|key| !matches!(
        key.as_str(),
        "agentFolds"
            | "groupOrder-h/cards"
            | "projectOrder"
            | "openProjectGroups"
            | "sidebarOpen"
            | "sidebarWidth"
            | "splits"
    )));
    let drafts: Vec<_> = window
        .take_returned()
        .into_iter()
        .map(|(field, letter)| (field, letter.text))
        .collect();
    assert_eq!(
        drafts,
        [
            (Field::Start { project }, "Check the bill".into()),
            (Field::Message { row }, "Ready?".into())
        ]
    );
}

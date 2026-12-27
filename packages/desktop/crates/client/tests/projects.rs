//! Projects beside each other, over a vibestd played from memory.

#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test ends where something is not as it should be"
)]

mod playing;

use std::sync::Arc;
use vibest_state::identity::ProjectKey;

use serde_json::json;
use tokio::sync::Notify;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Page, Store};
use vibest_state::model::Session;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::Side;
use vibest_state::splits::Item;

use playing::{store_running, until};

fn vibestd() -> FakeVibestd {
    let focus = include_str!("../../../../state/fixtures/focus.json");
    FakeVibestd::from_state_fixture(&serde_json::from_str(focus).unwrap())
}

async fn store(vibestd: &FakeVibestd) -> (Store, Arc<Notify>) {
    store_running(vibestd, Exec::played(&json!([]))).await
}

#[tokio::test]
async fn projects_beside_each_other_have_one_in_use_and_come_back_as_they_were() {
    let mut store = store(&vibestd()).await.0;
    let shown = |store: &Store| {
        let projects = store.shown_layout().unwrap();
        let places = projects
            .shown()
            .into_iter()
            .map(|(row, _)| store.displayed(row).unwrap().0.clone());
        (places.collect::<Vec<_>>(), store.group().unwrap().key.clone())
    };
    let of = |projects: &[&str], used: &str| {
        (
            projects.iter().map(|id| ProjectKey::repository(id)).collect::<Vec<_>>(),
            ProjectKey::repository(used),
        )
    };
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    assert_eq!(store.main_share(), (0.5, 0.));
    store.put_project(
        &ProjectKey::repository("h/focus"),
        &store.focused_row().unwrap().clone(),
        Some(Side::Right),
    );
    store.put_project(
        &ProjectKey::repository("h/idle"),
        &store.focused_row().unwrap().clone(),
        Some(Side::Down),
    );
    let all = ["h/cards", "h/focus", "h/idle"];
    assert_eq!(shown(&store), of(&all, "h/idle"));
    // The panel follows the one in use, and its edge belongs to all of them.
    store.focus_row(&store.tab_in(&ProjectKey::repository("h/cards")).unwrap().key());
    assert_eq!(shown(&store), of(&all, "h/cards"));
    assert_eq!(
        store.project().unwrap().member.project.id(),
        "prj_00000000000bFixtureFixture"
    );
    assert_eq!(store.main_share(), (0.5, 812.));
    store.set_main_share(0.7);
    store.open(Page::Project(ProjectKey::repository("h/quiet")));
    assert_eq!(shown(&store), of(&["h/quiet"], "h/quiet"));
    assert_eq!(store.main_share(), (0.5, 0.));
    let mut after = self::store(&vibestd()).await.0;
    after.restore(store.saved());
    after.open(Page::Project(ProjectKey::repository("h/focus")));
    assert_eq!(shown(&after), of(&all, "h/focus"));
    assert_eq!(after.main_share(), (0.7, 0.));
    after.detach(&after.focused_row().unwrap().clone());
    assert_eq!(shown(&after), of(&["h/cards", "h/idle"], "h/cards"));
}

#[tokio::test]
async fn a_pair_stands_at_its_anchor_once_and_a_mixed_pair_leaves_no_empty_heading() {
    let mut store = store(&vibestd()).await.0;
    let cards = ProjectKey::repository("h/cards");
    let idle = ProjectKey::repository("h/idle");
    let section = |store: &Store, project: &ProjectKey| {
        store
            .sidebar_rows()
            .into_iter()
            .find(|s| &s.project == project)
            .unwrap()
    };
    let home = section(&store, &cards);
    let [a, b, c]: [Item; 3] = home.local.clone().try_into().unwrap();
    let left = store.item_rows(&a)[0].clone();
    let last = store.item_rows(&c)[0].clone();
    store.put(b.clone(), &left, Some(Side::Left));
    let local = store.item_of(&left);
    assert_eq!(section(&store, &cards).local, [local.clone(), c.clone()]);
    store.focus_row(&left);
    store.set_expanded(&cards, false);
    assert_eq!(section(&store, &cards).local[0], local);
    let single = section(&store, &idle);
    assert!(single.single);
    store.put(single.local[0].clone(), &last, Some(Side::Down));
    let mixed = store.item_of(&last);
    assert_eq!(section(&store, &cards).mixed, [mixed.clone()]);
    assert_eq!(section(&store, &cards).local, [local.clone()]);
    assert!(!section(&store, &idle).visible);
    let projects: Vec<_> = store
        .item_projects(&mixed)
        .into_iter()
        .map(|group| &group.key)
        .collect();
    assert_eq!(projects, [&cards, &idle]);
    store.show_item(local.clone());
    assert_eq!(store.focused_row(), Some(&left));
    store.step_group_row(1);
    assert_eq!(store.focused_row(), Some(&last));
    store.separate(store.item_split(&mixed).unwrap().id);
    assert_eq!(section(&store, &idle), single);
    store.separate(store.item_split(&local).unwrap().id);
    assert_eq!(section(&store, &cards), home);
}

#[tokio::test]
async fn leaving_attention_returns_to_the_survivor_even_after_put_away() {
    let mut store = store(&vibestd()).await.0;
    let cards = ProjectKey::repository("h/cards");
    let focus = ProjectKey::repository("h/focus");
    store.open(Page::Project(cards.clone()));
    let kept = store.focused_row().unwrap().clone();
    store.put_project(&focus, &kept, Some(Side::Right));
    let other = store.focused_row().unwrap().clone();
    store.open(Page::Attention);
    store.put_away(&focus, &other);
    assert_eq!(store.page(), &Page::Attention);
    assert!(store.leave_page());
    assert_eq!(store.shown_key(), Some(kept.clone()));
    assert!(store.active_split().is_none());
    store.open(Page::Attention);
    store.put_away(&cards, &kept);
    assert!(store.leave_page());
    assert_eq!(store.group().unwrap().key, cards);
    assert_ne!(store.shown_key().unwrap(), kept);
}

#[tokio::test]
async fn putting_away_a_starter_also_leaves_the_helper_it_was_showing() {
    let mut store = store(&vibestd()).await.0;
    let cards = ProjectKey::repository("h/cards");
    store.open_session("00000000-0000-4000-8000-000000000001", "ses_000000000017FixtureFixture");
    let starter = store.focused_row().unwrap().clone();
    let helper = store.shown_key().unwrap();
    assert_ne!(helper, starter);
    store.put_away(&cards, &starter);
    let next = store.shown_key().unwrap();
    assert_ne!(next, starter);
    assert_ne!(next, helper);
    assert!(store.group_rows(&cards).iter().any(|row| row.row == next));
}

#[tokio::test]
async fn putting_away_the_last_session_and_restoring_it_reveals_the_conversation() {
    let mut data: serde_json::Value =
        serde_json::from_str(include_str!("../../../../state/fixtures/focus.json")).unwrap();
    let session = data["steps"][2]["lists"]["sessions"]
        .as_array_mut()
        .unwrap()
        .last_mut()
        .unwrap();
    session["state"] = json!("stopped");
    session["terminal"] = serde_json::Value::Null;
    let idle = ProjectKey::repository("h/idle");
    let service = FakeVibestd::from_state_fixture(&data);
    let (mut store, woken) = store(&service).await;
    until(&woken, || {
        store.poll();
        !store.tabs(&idle).is_empty()
    })
    .await;
    store.open(Page::Project(idle.clone()));
    let row = store.focused_row().unwrap().clone();
    store.put_away(&idle, &row);
    assert!(store.start().is_some());
    store.select_tab(&idle, &row);
    assert_eq!(store.shown_key(), Some(row.clone()));
    assert!(store.is_chat(&row));
}

#[tokio::test]
async fn automatic_placement_needs_two_hundred_points_but_an_explicit_edge_accepts_a_hundred() {
    let mut store = store(&vibestd()).await.0;
    let project = ProjectKey::repository("h/cards");
    store.open(Page::Project(project.clone()));
    store.set_panel_mode(vibest_client::store::PanelMode::Hidden);
    let rows = store.group_rows(&project);
    let (a, b, c) = (rows[0].key(), rows[1].key(), rows[2].key());
    let incoming = Item::Row(b.clone());
    let window = |width: f32| (width * 2. + 4. + 256. + 12., 800.);
    assert!(store.offers_side(&incoming, &a, Side::Right, window(200.)));
    assert!(!store.offers_side(&incoming, &a, Side::Right, window(199.)));
    assert!(store.offers_side(&incoming, &a, Side::Down, window(199.)));
    assert!(store.fits(&incoming, &a, Some(Side::Right), window(199.), 100.));
    store.put(Item::Row(c), &b, Some(Side::Right));
    let pair = store.item_of(&b);
    assert!(store.fits(&pair, &a, Some(Side::Right), window(204.), 100.));
    assert!(!store.fits(&pair, &a, Some(Side::Right), window(203.), 100.));
    assert!(!store.fits(&pair, &a, Some(Side::Down), (1200., 170.), 100.));
}

#[tokio::test]
async fn two_pairs_from_the_same_projects_and_a_standalone_session_recall_independently() {
    let mut before = store(&vibestd()).await.0;
    let (cards, focus) = (ProjectKey::repository("h/cards"), ProjectKey::repository("h/focus"));
    let rows = |key| {
        before
            .group_rows(key)
            .into_iter()
            .map(TabEntry::key)
            .collect::<Vec<_>>()
    };
    let (a, b) = (rows(&cards), rows(&focus));
    before.put(Item::Row(b[0].clone()), &a[0], Some(Side::Right));
    before.set_main_share(0.65);
    before.arrange_panes(|tree| tree.toggle_zoom(&a[0]));
    let first = before.item_of(&a[0]);
    before.put(Item::Row(a[1].clone()), &b[1], Some(Side::Down));
    let second = before.item_of(&b[1]);
    assert_ne!(first, second);
    before.select_tab(&cards, &a[2]);
    assert_eq!(before.shown_terminals(), [a[2].clone()]);
    let mut after = store(&vibestd()).await.0;
    after.restore(before.saved());
    assert_eq!(after.shown_terminals(), [a[2].clone()]);
    after.show_item(first);
    assert_eq!(after.shown_terminals(), [a[0].clone()]);
    assert_eq!(after.main_share(), (0.65, 0.));
    after.focus_row(&b[0]);
    assert_eq!(after.group().unwrap().key, focus);
    assert_eq!(after.shown_terminals(), [b[0].clone()]);
    after.arrange_panes(|tree| tree.toggle_zoom(&b[0]));
    assert_eq!(after.shown_terminals(), [a[0].clone(), b[0].clone()]);
    after.show_item(second);
    assert_eq!(after.group().unwrap().key, cards);
    assert_eq!(after.shown_terminals(), [b[1].clone(), a[1].clone()]);
    let id = after.active_split().unwrap().id;
    after.separate(id);
    assert_eq!(after.shown_terminals(), [a[1].clone()]);
    assert_eq!(after.item_of(&b[1]), Item::Row(b[1].clone()));
    assert_eq!(after.item_of(&a[0]), after.item_of(&b[0]));
}

#[tokio::test]
async fn launching_from_another_project_does_not_replace_a_pane_or_take_the_keyboard() {
    let vibestd = vibestd();
    let (mut store, woken) = store(&vibestd).await;
    store.open(Page::Project(ProjectKey::repository("h/focus")));
    store.put_project(
        &ProjectKey::repository("h/cards"),
        &store.focused_row().unwrap().clone(),
        Some(Side::Left),
    );
    let original = store.active_split().unwrap().clone();
    store.open_start(&ProjectKey::repository("h/cards"), None);
    let on = store.start().unwrap().environment_id.clone();
    // The new session is one that is listed already.
    let started = store.group().unwrap().tops[1].id().to_string();
    let launched = json!({
        "sessionId": started,
        "projectId": "prj_00000000000bFixtureFixture",
        "runtime": "hc",
        "terminal": { "address": "t99" },
        "location": "t99",
        "attach": null,
    });
    vibestd
        .data()
        .answers
        .insert("POST /api/session/launch".into(), launched);
    store.launch_from_menu(
        &ProjectKey::repository("h/cards"),
        &on,
        "pi",
        None,
        "Couldn't start Pi".into(),
    );
    store.focus_row(&store.tab_in(&ProjectKey::repository("h/focus")).unwrap().key());
    assert_eq!(store.starting_in(&ProjectKey::repository("h/cards")), Some("pi"));
    until(&woken, || {
        store.poll();
        store.start_in(&ProjectKey::repository("h/cards")).is_none()
    })
    .await;
    assert_eq!(store.group().unwrap().key, ProjectKey::repository("h/focus"));
    assert_eq!(store.active_split().unwrap().layout.panes(), original.layout.panes());
    assert_eq!(store.active_split().unwrap().anchor, original.anchor);
    let launched = store.tab_in(&ProjectKey::repository("h/cards")).unwrap().key();
    assert_eq!(launched.session_ids().unwrap().1, started);
    assert!(store.split_of(&launched).is_none());
    // Opened by its tab, a project shows that and not its start page.
    store.open_start(&ProjectKey::repository("h/focus"), None);
    store.focus_row(original.layout.focused());
    assert!(store.start_in(&ProjectKey::repository("h/focus")).is_some());
    store.open(Page::Project(ProjectKey::repository("h/focus")));
    assert!(store.start().is_none());
}

#[tokio::test]
async fn a_new_session_opens_alone_and_the_previous_pair_stays_together() {
    let cards = &ProjectKey::repository("h/cards");
    let vibestd = vibestd();
    let (mut store, woken) = store(&vibestd).await;
    store.open(Page::Project(cards.clone()));
    let key = Session::key;
    let group = store.group().unwrap();
    let (first, second) = (key(&group.tops[0]), key(&group.tops[1]));
    let (on, started) = (
        group.tops[1].environment_id().to_string(),
        group.tops[1].id().to_string(),
    );
    let beside = group.tops[2].key();
    // A task starts from the first pane of an existing pair.
    store.select_tab(cards, &first);
    let left = first.clone();
    store.put(Item::Row(beside.clone()), &left, Some(Side::Right));
    let right = beside.clone();
    store.select_tab(cards, &first);
    assert_eq!(store.focused_row(), Some(&left));
    assert_eq!(store.shown_terminals(), [first, beside.clone()]);

    store.open_start(cards, None);
    assert!(store.start().is_some());
    assert_eq!(store.shown_terminals(), std::slice::from_ref(&beside));
    store.focus_terminal(&beside);
    assert!(store.start().is_none());
    assert_eq!(store.tab().map(TabEntry::key), Some(beside.clone()));
    assert!(store.start_at(cards, Some(&left)).is_some());
    assert!(store.start_at(cards, Some(&right)).is_none());
    assert_eq!(store.shown_terminals(), std::slice::from_ref(&beside));
    // A trip to a standalone row leaves the start page in the remembered split.
    store.select_tab(cards, &second);
    assert!(store.start_at(cards, Some(&left)).is_some());
    store.select_tab(cards, &beside);

    store.arrange_panes(|panels| panels.focus(&left));
    assert!(store.start().is_some());
    let launched = json!({
        "sessionId": started,
        "projectId": "prj_00000000000bFixtureFixture",
        "runtime": "hc",
        "terminal": { "address": "t99" },
        "location": "t99",
        "attach": null,
    });
    vibestd
        .data()
        .answers
        .insert("POST /api/session/launch".into(), launched);
    store.launch_from_menu(cards, &on, "pi", None, "Couldn't start Pi".into());
    let pair = store.active_split().unwrap().clone();
    until(&woken, || {
        store.poll();
        store.start_at(cards, Some(&left)).is_none()
    })
    .await;
    assert_eq!(store.focused_row(), Some(&second));
    assert_eq!(store.shown_terminals(), [second]);
    store.select_tab(cards, &left);
    assert_eq!(store.active_split(), Some(&pair));
    assert_eq!(store.shown_terminals(), [left, beside]);
}

#[tokio::test]
async fn a_start_page_moves_with_its_panel_and_outlasts_the_one_beside_it() {
    let cards = &ProjectKey::repository("h/cards");
    let mut store = store(&vibestd()).await.0;
    store.open(Page::Project(cards.clone()));
    let page = store.focused_row().unwrap().clone();
    let shown = store.tab().unwrap().key();
    let other = store.all_tabs(cards).find(|tab| tab.key() != shown).unwrap().clone();
    store.put(Item::Row(other.key()), &page, Some(Side::Right));
    let beside = store.focused_row().unwrap().clone();
    store.arrange_panes(|panels| panels.focus(&page));
    store.open_start(cards, None);

    store.put(Item::Row(page.clone()), &beside, Some(Side::Right));
    assert!(store.start_at(cards, Some(&page)).is_some());
    store.detach(&beside);
    assert!(store.start_at(cards, Some(&page)).is_some());
    assert_eq!(store.focused_row(), Some(&page));
}

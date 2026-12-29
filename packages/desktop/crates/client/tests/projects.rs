//! Projects beside each other, over a vibestd played from memory.

#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test ends where something is not as it should be"
)]

mod playing;

use std::sync::Arc;
use vibest_state::identity::{ProjectKey, RowId};

use serde_json::json;
use tokio::sync::Notify;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Snapshot;
use vibest_client::store::sidebar::{Row, Section, project_key};
use vibest_client::store::{Page, Store};
use vibest_state::model::{AgentStatus, Session};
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

fn put_project(store: &mut Store, project: &ProjectKey, target: &RowId, side: Option<Side>) {
    if let Some(row) = store.free_row(project) {
        store.put(Item::Row(row), target, side);
    }
}

fn receiving(service: &FakeVibestd, first: Snapshot) -> (Store, tokio::sync::watch::Sender<Arc<Snapshot>>) {
    let (tx, rx) = tokio::sync::watch::channel(Arc::new(first));
    let (work, _) = playing::work();
    let store = Store::new(
        rx,
        service.client(),
        Cores::new(|_| None),
        Exec::played(&json!([])),
        work,
    );
    (store, tx)
}

#[tokio::test]
async fn a_remote_starter_arriving_after_its_helper_does_not_take_the_helper_out_of_a_split() {
    let service = vibestd();
    let initial = store(&service).await.0;
    let mut both = initial.snapshot().as_ref().clone();
    let remote = "00000000-0000-4000-8000-000000000002";
    let cards = ProjectKey::repository("h/cards");
    let mut project = initial.group_of(&cards).unwrap().members[0].project.clone();
    project.environment_id = remote.into();
    both.state.projects.push(project);
    let parent = both
        .state
        .sessions
        .iter_mut()
        .find(|s| s.session.title == "Helper B")
        .unwrap();
    parent.session.environment_id = serde_json::from_value(json!(remote)).unwrap();
    let parent_id = parent.id().to_owned();
    let helper = both
        .state
        .sessions
        .iter_mut()
        .find(|s| s.session.title == "Reviewer")
        .unwrap();
    helper.parent = None;
    helper.session.parent_session_id = None;
    helper.session.remote_parent =
        serde_json::from_value(json!({"environmentId":remote, "sessionId":parent_id})).unwrap();
    let row = helper.key();
    let (mut before, _) = receiving(&service, both.clone());
    before.open_session(remote, &parent_id);
    before.keep_beside(&row, Side::Right);
    before.arrange_panes(|layout| layout.place_divider(&[], 0, 480., 800.));
    let pair = before.active_split().unwrap().clone();
    let mut local = both.clone();
    local.state.sessions.retain(|s| s.environment_id() != remote);
    let (mut after, tx) = receiving(&service, local);
    after.restore(before.saved());
    assert!(after.group_rows(&cards).iter().any(|entry| entry.row == row));
    tx.send(Arc::new(both)).unwrap();
    after.poll();
    assert_eq!(after.active_split(), Some(&pair));
    assert_eq!(after.focused_row(), Some(&row));
    assert!(!after.group_rows(&cards).iter().any(|entry| entry.row == row));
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
    let target = store.focused_row().unwrap().clone();
    put_project(
        &mut store,
        &ProjectKey::repository("h/focus"),
        &target,
        Some(Side::Right),
    );
    let target = store.focused_row().unwrap().clone();
    put_project(&mut store, &ProjectKey::repository("h/idle"), &target, Some(Side::Down));
    let all = ["h/cards", "h/focus", "h/idle"];
    assert_eq!(shown(&store), of(&all, "h/idle"));
    // The panel follows the one in use, and its edge belongs to all of them.
    let left = store.active_split().unwrap().layout.panes()[0].0.clone();
    store.focus_row(&left);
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
            .projects
            .into_iter()
            .find(|s| &s.project == project)
            .unwrap()
    };
    let items = |section: &Section| section.local.iter().map(|row| row.item().clone()).collect::<Vec<_>>();
    let home = section(&store, &cards);
    let [a, b, c]: [Item; 3] = items(&home).try_into().unwrap();
    let left = store.item_rows(&a)[0].clone();
    let last = store.item_rows(&c)[0].clone();
    store.put(b.clone(), &left, Some(Side::Left));
    let local = store.item_of(&left);
    assert_eq!(items(&section(&store, &cards)), [local.clone(), c.clone()]);
    store.focus_row(&left);
    store.set_expanded(&cards, false);
    assert_eq!(items(&section(&store, &cards))[0], local);
    let single = section(&store, &idle);
    assert!(matches!(single.local.as_slice(), [Row::Project(..)]));
    store.put(items(&single).remove(0), &last, Some(Side::Down));
    let mixed = store.item_of(&last);
    assert_eq!(section(&store, &cards).mixed, [Row::Mixed(mixed.clone())]);
    assert_eq!(items(&section(&store, &cards)), std::slice::from_ref(&local));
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
async fn a_list_is_folded_by_hand_and_a_second_row_stands_beside_the_first() {
    let service = vibestd();
    let mut before = store(&service).await.0;
    assert!(before.groups().iter().all(|group| before.expanded(&group.key)));
    let cards = ProjectKey::repository("h/cards");
    let rows: Vec<RowId> = before.group_rows(&cards).into_iter().map(TabEntry::key).collect();
    let [_, b, c]: [RowId; 3] = rows.try_into().unwrap();
    before.set_expanded(&cards, false);
    before.put_away(&cards, &c);
    before.select_tab(&cards, &c);
    let (mut after, _) = receiving(&service, before.snapshot().as_ref().clone());
    after.restore(before.saved());
    assert!(!after.expanded(&cards));
    after.put_away(&cards, &c);
    after.put_away(&cards, &b);
    after.select_tab(&cards, &b);
    assert!(after.expanded(&cards));
}

#[tokio::test]
async fn a_helper_at_the_front_keeps_the_remaining_pair_in_the_sidebar_after_restart() {
    let service = vibestd();
    let mut before = store(&service).await.0;
    let cards = ProjectKey::repository("h/cards");
    let [a, b, c]: [RowId; 3] = before
        .group_rows(&cards)
        .into_iter()
        .map(TabEntry::key)
        .collect::<Vec<_>>()
        .try_into()
        .unwrap();
    let helper = RowId::session(b.environment_id(), "ses_000000000017FixtureFixture");
    before.focus_row(&a);
    before.keep_beside(&helper, Side::Right);
    before.put(Item::Row(b.clone()), &helper, Some(Side::Right));
    before.detach(&a);
    let pair = before.item_of(&helper);
    assert_eq!(before.item_split(&pair).unwrap().anchor, helper);
    before.focus_row(&c);
    let (mut after, _) = receiving(&service, before.snapshot().as_ref().clone());
    after.restore(before.saved());
    let rows = after.sidebar_rows();
    let rows: Vec<_> = rows.all().map(Row::item).collect();
    assert_eq!(rows.iter().filter(|item| **item == &pair).count(), 1);
    assert!(!rows.contains(&&Item::Row(b.clone())));
    after.pin_item(&pair, true);
    assert_eq!(after.sidebar_rows().pinned, [Row::Item(pair.clone())]);
    after.show_item(pair.clone());
    assert_eq!(after.focused_row(), Some(&b));
    after.step_group_row(-1);
    assert_eq!(after.focused_row(), Some(&helper));
    assert_eq!(after.sidebar_item(), Some(pair));
}

#[tokio::test]
async fn a_helper_that_waits_calls_from_its_own_pane_or_else_from_the_row_of_its_starter() {
    let service = vibestd();
    let mut waits = store(&service).await.0.snapshot().as_ref().clone();
    for session in &mut waits.state.sessions {
        session.session.needs = None;
        session.status = match session.session.title.as_str() {
            "Reviewer" => AgentStatus::Blocked,
            _ => AgentStatus::Idle,
        };
    }
    let sessions = &waits.state.sessions;
    let helper = sessions.iter().find(|s| s.session.title == "Reviewer").unwrap();
    let starter = Item::Row(waits.state.root_of(helper).unwrap().key());
    let helper = Item::Row(helper.key());
    let (mut store, _) = receiving(&service, waits);
    let (Item::Row(starter_row), Item::Row(helper_row)) = (&starter, &helper) else {
        unreachable!()
    };
    store.focus_row(starter_row);
    assert_eq!(store.item_status(&starter), AgentStatus::Blocked);
    store.keep_beside(helper_row, Side::Right);
    assert_eq!(store.item_status(&starter), AgentStatus::Idle);
    assert_eq!(store.item_status(&helper), AgentStatus::Blocked);
    assert_eq!(store.item_status(&store.item_of(starter_row)), AgentStatus::Blocked);
}

#[tokio::test]
async fn archiving_from_attention_keeps_the_other_projects_then_falls_back_to_home() {
    let mut store = store(&vibestd()).await.0;
    let cards = ProjectKey::repository("h/cards");
    let focus = ProjectKey::repository("h/focus");
    let idle = ProjectKey::repository("h/idle");
    store.open(Page::Project(cards));
    let left = store.focused_row().unwrap().clone();
    put_project(&mut store, &focus, &left, Some(Side::Right));
    let kept = store.focused_row().unwrap().clone();
    put_project(&mut store, &idle, &kept, Some(Side::Down));
    store.open(Page::Attention);
    store.project_archived(&idle);
    assert!(store.leave_page());
    assert_eq!(store.shown_terminals(), [left, kept.clone()]);
    store.separate(store.active_split().unwrap().id);
    store.focus_row(&kept);
    store.open(Page::Attention);
    store.project_archived(&focus);
    assert!(store.leave_page());
    assert_eq!(store.page(), &Page::Home);
}

#[tokio::test]
async fn leaving_attention_returns_to_the_survivor_even_after_put_away() {
    let mut store = store(&vibestd()).await.0;
    let cards = ProjectKey::repository("h/cards");
    let focus = ProjectKey::repository("h/focus");
    store.open(Page::Project(cards.clone()));
    let kept = store.focused_row().unwrap().clone();
    put_project(&mut store, &focus, &kept, Some(Side::Right));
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
    for row in store
        .group_rows(&cards)
        .into_iter()
        .map(TabEntry::key)
        .collect::<Vec<_>>()
    {
        store.put_away(&cards, &row);
    }
    assert!(store.start().is_some());
    store.close_start();
    assert!(store.start().is_none(), "a helper has no row to return to");
}

#[tokio::test]
async fn putting_away_the_last_session_and_restoring_it_reveals_the_conversation() {
    let mut data: serde_json::Value =
        serde_json::from_str(include_str!("../../../../state/fixtures/focus.json")).unwrap();
    let idle = ProjectKey::repository("h/idle");
    let service = FakeVibestd::from_state_fixture(&data);
    let (mut before, _) = store(&service).await;
    let mut early = before.snapshot().as_ref().clone();
    let sessions = &before.group_of(&idle).unwrap().sessions;
    early.state.sessions.retain(|session| !sessions.contains(session));
    let (mut writing, explicit) = receiving(&service, early.clone());
    writing.open_start(&idle, None);
    explicit.send(before.snapshot().clone()).unwrap();
    writing.poll();
    assert!(writing.start().is_some());
    let (mut waiting, tx) = receiving(&service, early);
    waiting.open(Page::Project(idle.clone()));
    assert!(waiting.start().is_some());
    tx.send(before.snapshot().clone()).unwrap();
    waiting.poll();
    before.open(Page::Project(idle.clone()));
    let row = before.focused_row().unwrap().clone();
    assert_eq!(waiting.shown_key().as_ref(), Some(&row));

    let sessions = data["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    let session = sessions.last_mut().unwrap();
    session["state"] = json!("stopped");
    session["terminal"] = serde_json::Value::Null;
    let service = FakeVibestd::from_state_fixture(&data);
    let (mut store, woken) = store(&service).await;
    store.restore(before.saved());
    until(&woken, || {
        store.poll();
        !store.group_of(&idle).unwrap().earlier.is_empty()
    })
    .await;
    store.open(Page::Project(idle.clone()));
    assert_eq!(store.shown_key().as_ref(), Some(&row));
    assert!(store.is_chat(&row));
    store.put_away(&idle, &row);
    assert!(store.start().is_some());
    store.select_tab(&idle, &row);
    assert_eq!(store.shown_key(), Some(row.clone()));
    assert!(store.is_chat(&row));
}

#[tokio::test]
async fn dragging_the_current_project_uses_a_free_row_and_a_move_previews_the_whole_new_area() {
    let mut store = store(&vibestd()).await.0;
    let project = ProjectKey::repository("h/cards");
    store.set_panel_mode(vibest_client::store::PanelMode::Hidden);
    let rows = store.group_rows(&project);
    let (a, b, c) = (rows[0].key(), rows[1].key(), rows[2].key());
    store.select_tab(&project, &a);
    store.place_group_row(&project, &c, &b, false);
    assert_eq!(store.free_row(&project), Some(c));
    store.select_tab(&project, &b);
    store.select_tab(&project, &a);
    assert_eq!(store.free_row(&project), Some(b.clone()));
    put_project(&mut store, &project, &a, Some(Side::Right));
    assert_eq!(
        store
            .landing(&Item::Row(a), &b, Some(Side::Up), (1280., 800.), 100.)
            .map(|(_, area)| area),
        Some([268., 6., 1006., 391.])
    );
}

#[tokio::test]
async fn automatic_placement_needs_two_hundred_points_but_an_explicit_edge_accepts_a_hundred() {
    let mut store = store(&vibestd()).await.0;
    let project = ProjectKey::repository("h/cards");
    store.open(Page::Project(project.clone()));
    store.set_panel_mode(vibest_client::store::PanelMode::Hidden);
    let rows = store.group_rows(&project);
    let (a, b, c) = (rows[0].key(), rows[1].key(), rows[2].key());
    store.select_tab(&project, &a);
    let incoming = Item::Row(b.clone());
    let window = |width: f32| (width * 2. + 6. + 256. + 18., 800.);
    assert!(store.offers_side(&incoming, &a, Side::Right, window(200.)));
    assert!(!store.offers_side(&incoming, &a, Side::Right, window(199.)));
    assert!(store.offers_side(&incoming, &a, Side::Down, window(199.)));
    assert!(!store.offers_side(&Item::Row(a.clone()), &a, Side::Right, window(200.)));
    assert!(!store.offers_side(&Item::Row(a.clone()), &a, Side::Down, window(200.)));
    assert!(
        store
            .landing(&incoming, &a, Some(Side::Right), window(199.), 100.)
            .is_some()
    );
    let helper = RowId::session(a.environment_id(), "ses_000000000017FixtureFixture");
    assert!(!store.can_keep(&helper, Side::Right, window(199.)));
    assert!(store.can_keep(&helper, Side::Down, window(199.)));
    assert!(!store.can_split(Side::Right, (404., 800.)));
    assert!(store.can_split(Side::Down, (404., 800.)));
    store.open_start(&project, None);
    assert!(!store.can_split(Side::Down, (404., 800.)));
    assert!(!store.can_keep(&helper, Side::Down, window(199.)));
    store.close_start();
    store.put(Item::Row(c), &b, Some(Side::Right));
    let pair = store.item_of(&b);
    assert!(
        store
            .landing(&pair, &a, Some(Side::Right), window(206.), 100.)
            .is_some()
    );
    assert!(
        store
            .landing(&pair, &a, Some(Side::Right), window(205.), 100.)
            .is_none()
    );
    assert!(
        store
            .landing(&pair, &a, Some(Side::Down), (1200., 170.), 100.)
            .is_none()
    );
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
    let target = store.focused_row().unwrap().clone();
    put_project(
        &mut store,
        &ProjectKey::repository("h/cards"),
        &target,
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
    store.focus_row(&original.anchor);
    assert_eq!(store.starting_in(&ProjectKey::repository("h/cards")), Some("pi"));
    until(&woken, || {
        store.poll();
        store.start_in(&ProjectKey::repository("h/cards")).is_none()
    })
    .await;
    assert_eq!(store.group().unwrap().key, ProjectKey::repository("h/focus"));
    assert_eq!(store.active_split().unwrap().layout.panes(), original.layout.panes());
    assert_eq!(store.active_split().unwrap().anchor, original.anchor);
    let launched = RowId::session(&on, &started);
    assert!(store.has_place(&launched));
    assert_eq!(store.focused_row(), Some(&original.anchor));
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

#[tokio::test]
async fn a_project_whose_only_entry_is_a_joined_row_is_one_row_until_separated_or_detached() {
    let mut store = store(&vibestd()).await.0;
    let cards = ProjectKey::repository("h/cards");
    let quiet = ProjectKey::repository("h/quiet");
    let idle = ProjectKey::repository("h/idle");
    let section = |store: &Store, project: &ProjectKey| {
        store
            .sidebar_rows()
            .projects
            .into_iter()
            .find(|section| &section.project == project)
            .unwrap()
    };
    let [first, second]: [RowId; 2] = store
        .group_rows(&quiet)
        .into_iter()
        .map(TabEntry::key)
        .collect::<Vec<_>>()
        .try_into()
        .unwrap();
    assert_eq!(store.sole_item(&quiet), None);
    store.set_expanded(&quiet, false);
    store.put(Item::Row(second.clone()), &first, Some(Side::Right));
    let pair = store.item_of(&first);
    assert_eq!(store.sole_item(&quiet), Some(pair.clone()));
    assert_eq!(
        section(&store, &quiet).local,
        [Row::Project(quiet.clone(), pair.clone())]
    );
    assert!(section(&store, &quiet).visible);
    assert_eq!(store.sidebar_line(&pair), Some(project_key(&quiet)));
    assert_eq!(
        store.sidebar_line(&Item::Row(second.clone())),
        Some(project_key(&quiet))
    );
    assert_eq!(store.item_status(&pair), AgentStatus::Working);
    assert!(store.expanded(&quiet));

    store.open(Page::Project(idle));
    store.show_item(pair.clone());
    assert_eq!(store.focused_row(), Some(&second));
    assert_eq!(store.shown_terminals(), [first.clone(), second.clone()]);
    assert_eq!(store.sidebar_item(), Some(pair.clone()));

    store.separate(store.item_split(&pair).unwrap().id);
    assert_eq!(store.sole_item(&quiet), None);
    assert_eq!(
        section(&store, &quiet).local,
        [Row::Item(Item::Row(first)), Row::Item(Item::Row(second))]
    );
    assert!(store.expanded(&quiet));

    let [a, b, c]: [RowId; 3] = store
        .group_rows(&cards)
        .into_iter()
        .map(TabEntry::key)
        .collect::<Vec<_>>()
        .try_into()
        .unwrap();
    store.put(Item::Row(b.clone()), &a, Some(Side::Right));
    store.put(Item::Row(c.clone()), &b, Some(Side::Down));
    let trio = store.item_of(&a);
    assert_eq!(
        section(&store, &cards).local,
        [Row::Project(cards.clone(), trio.clone())]
    );
    store.detach(&c);
    assert_eq!(
        section(&store, &cards).local,
        [Row::Item(trio), Row::Item(Item::Row(c))]
    );
}

#[tokio::test]
async fn renaming_title_names_session_or_terminal() {
    let service = vibestd();
    service.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let (work, woken) = playing::work();
    let (live, snapshots) =
        vibest_client::live::Live::new(service.client(), std::time::Duration::from_secs(3600), Arc::default());
    let news = live.news();
    tokio::spawn(live.run());
    let cores = Cores::new(|_| None).played(json!({
        "terminal.run": {
            "result": {
                "address": "t99",
                "state": "live",
                "created_ms": 99,
                "cwd": "/work/cards",
                "title": "shell",
                "pid": 100,
                "labels": {
                    "vibest.runtime": "hc",
                    "vibest.project": "prj_00000000000bFixtureFixture"
                }
            }
        }
    }));
    let mut store = Store::new(snapshots, service.client(), cores, Exec::played(&json!([])), work);
    store.follow_news(news);
    let cards = ProjectKey::repository("h/cards");
    let mut session = None;
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        session = store
            .all_tabs(&cards)
            .find(|tab| tab.row.address().is_none())
            .map(TabEntry::key);
        session.is_some()
    })
    .await;
    let session = session.unwrap();
    assert_eq!(store.renaming_tab(&cards, &session).unwrap().title, "Rename session");
    let on = store.start_place(&cards, None).unwrap().environment_id;
    store.new_terminal(&cards, Some(&on), None);
    let terminal = RowId::terminal(&on, "t99");
    until(&woken, || {
        store.poll();
        store.all_tabs(&cards).any(|tab| tab.row == terminal)
    })
    .await;
    assert_eq!(store.renaming_tab(&cards, &terminal).unwrap().title, "Rename terminal");
}

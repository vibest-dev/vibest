#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test ends where something is not as it should be"
)]

mod playing;

use serde_json::{Value, json};
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::sidebar::{Row, Section, item_key, project_key};
use vibest_client::store::{Page, Store};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::split_layout::Side;
use vibest_state::splits::Item;

use playing::store_running;

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../../../state/fixtures/focus.json")).unwrap()
}

async fn store(fixture: &Value) -> Store {
    let vibestd = FakeVibestd::from_state_fixture(fixture);
    store_running(&vibestd, Exec::played(&json!([]))).await.0
}

fn section(store: &Store, project: &ProjectKey) -> Section {
    let sections = store.sidebar_rows().projects;
    sections
        .into_iter()
        .find(|section| &section.project == project)
        .unwrap()
}

fn rows(store: &Store, project: &ProjectKey) -> Vec<Item> {
    items(&section(store, project).local)
}

fn items(rows: &[Row]) -> Vec<Item> {
    rows.iter().map(|row| row.item().clone()).collect()
}

fn pinned(store: &Store) -> Vec<Item> {
    items(&store.sidebar_rows().pinned)
}

fn row(item: &Item) -> &RowId {
    let Item::Row(row) = item else {
        panic!("a joined row has no session of its own")
    };
    row
}

#[tokio::test]
async fn a_pin_goes_last_comes_first_for_the_keyboard_and_leads_back_to_its_place() {
    let mut store = store(&fixture()).await;
    let cards = ProjectKey::repository("h/cards");
    let home = section(&store, &cards);
    let [a, b, c]: [Item; 3] = items(&home.local).try_into().unwrap();
    store.pin_item(&c, true);
    store.pin_item(&a, true);
    assert_eq!(pinned(&store), [c.clone(), a.clone()]);
    assert_eq!(rows(&store, &cards), std::slice::from_ref(&b));
    store.place_pin(&a, &c, false);
    assert_eq!(pinned(&store), [a.clone(), c.clone()]);
    assert_eq!(store.saved()["sidebar"]["pinned"], json!([row(&a), row(&c)]));
    store.show_item(a.clone());
    for next in [&c, &b, &a] {
        store.step_group_row(1);
        assert_eq!(store.sidebar_item().as_ref(), Some(next));
    }
    store.move_group_row(1);
    assert_eq!(pinned(&store), [c.clone(), a.clone()]);
    store.pin_item(&a, false);
    store.pin_item(&c, false);
    assert!(pinned(&store).is_empty());
    assert_eq!(section(&store, &cards), home);
}

#[tokio::test]
async fn rows_change_places_around_a_pinned_one_which_comes_back_between_them() {
    let cards = ProjectKey::repository("h/cards");
    for by_keyboard in [false, true] {
        let mut store = store(&fixture()).await;
        let [a, b, c]: [Item; 3] = rows(&store, &cards).try_into().unwrap();
        store.pin_item(&b, true);
        if by_keyboard {
            store.show_item(c.clone());
            store.move_group_row(-1);
        } else {
            store.place_group_row(&cards, row(&c), row(&a), false);
        }
        assert_eq!(rows(&store, &cards), [c.clone(), a.clone()]);
        store.pin_item(&b, false);
        assert_eq!(rows(&store, &cards), [c, b, a]);
    }
}

#[tokio::test]
async fn a_row_moved_past_a_joined_one_leaves_its_members_where_they_were() {
    let cards = ProjectKey::repository("h/cards");
    for by_keyboard in [false, true] {
        let mut store = store(&fixture()).await;
        let [a, b, c]: [Item; 3] = rows(&store, &cards).try_into().unwrap();
        store.put(b.clone(), row(&a), Some(Side::Right));
        let pair = store.item_of(row(&a));
        if by_keyboard {
            store.show_item(c.clone());
            store.move_group_row(-1);
        } else {
            store.place_group_row(&cards, row(&c), row(&a), false);
        }
        assert_eq!(rows(&store, &cards), [c.clone(), pair.clone()]);
        store.separate(store.item_split(&pair).unwrap().id);
        assert_eq!(rows(&store, &cards), [c, b, a]);
    }
}

#[tokio::test]
async fn an_item_is_found_at_its_own_line_or_at_the_project_that_hides_it() {
    let mut store = store(&fixture()).await;
    let cards = ProjectKey::repository("h/cards");
    let idle = ProjectKey::repository("h/idle");
    let [a, b, c]: [Item; 3] = rows(&store, &cards).try_into().unwrap();
    let alone = rows(&store, &idle).remove(0);
    store.show_item(a.clone());
    store.set_expanded(&cards, false);
    store.pin_item(&b, true);
    assert_eq!(store.sidebar_line(&a), Some(item_key(&a)));
    assert_eq!(store.sidebar_line(&b), Some(item_key(&b)));
    store.pin_item(&b, false);
    assert_eq!(store.sidebar_line(&b), Some(project_key(&cards)));
    assert_eq!(store.sidebar_item(), Some(a));
    assert!(!store.expanded(&cards));
    store.set_expanded(&cards, true);
    assert_eq!(store.sidebar_line(&b), Some(item_key(&b)));
    assert_eq!(store.sidebar_line(&alone), Some(project_key(&idle)));
    store.put(alone.clone(), row(&c), Some(Side::Right));
    let mixed = item_key(&store.item_of(row(&c)));
    store.show_item(b);
    store.set_expanded(&cards, false);
    assert_eq!(store.sidebar_line(&c), Some(mixed.clone()));
    assert_eq!(store.sidebar_line(&alone), Some(mixed));
}

#[tokio::test]
async fn a_joined_row_is_pinned_by_its_anchor_and_each_row_returns_to_its_own_pin() {
    let mut store = store(&fixture()).await;
    let cards = ProjectKey::repository("h/cards");
    let idle = ProjectKey::repository("h/idle");
    let [a, b, c]: [Item; 3] = rows(&store, &cards).try_into().unwrap();
    store.pin_item(&b, true);
    store.put(b.clone(), row(&a), Some(Side::Right));
    let pair = store.item_of(row(&a));
    assert!(pinned(&store).is_empty());
    assert_eq!(rows(&store, &cards), [pair.clone(), c.clone()]);
    store.pin_item(&pair, true);
    assert_eq!(pinned(&store), std::slice::from_ref(&pair));
    assert_eq!(rows(&store, &cards), std::slice::from_ref(&c));
    store.separate(store.item_split(&pair).unwrap().id);
    assert_eq!(pinned(&store), [b.clone(), a.clone()]);

    let other = rows(&store, &idle).remove(0);
    store.pin_item(&c, true);
    store.put(other.clone(), row(&c), Some(Side::Right));
    let mixed = store.item_of(row(&c));
    assert_eq!(pinned(&store).last(), Some(&mixed));
    assert!(section(&store, &cards).mixed.is_empty());
    assert!(!section(&store, &idle).visible);
    store.show_item(mixed.clone());
    store.move_group_row(-1);
    assert_eq!(pinned(&store), [b.clone(), mixed.clone(), a.clone()]);
    store.move_group_row(1);
    assert_eq!(pinned(&store), [b, a, mixed.clone()]);
    store.separate(store.item_split(&mixed).unwrap().id);
    assert_eq!(pinned(&store).last(), Some(&c));
    assert!(section(&store, &idle).visible);
}

#[tokio::test]
async fn a_project_of_one_agent_moves_up_whole_and_one_of_several_keeps_its_line() {
    let mut store = store(&fixture()).await;
    let cards = ProjectKey::repository("h/cards");
    let idle = ProjectKey::repository("h/idle");
    let alone = rows(&store, &idle).remove(0);
    store.pin_item(&alone, true);
    assert!(!section(&store, &idle).visible);
    for item in rows(&store, &cards) {
        store.pin_item(&item, true);
    }
    let line = section(&store, &cards);
    assert!(line.visible && line.local.is_empty());
    assert_eq!(pinned(&store).len(), 4);
    store.pin_item(&alone, false);
    assert!(section(&store, &idle).visible);
}

#[tokio::test]
async fn a_pin_stays_among_a_hundred_projects_and_after_its_agent_stopped_until_the_person_takes_it_away() {
    let mut data = fixture();
    let lists = &mut data["steps"][2]["lists"];
    let (project, session) = (lists["projects"][0].clone(), lists["sessions"][0].clone());
    let ids = 1..=100;
    let projects = ids.clone().map(|n| {
        let mut project = project.clone();
        project["projectId"] = json!(format!("prj_{n:012x}FixtureFixture"));
        project["directory"] = json!(format!("/work/p{n}"));
        project["repositories"] = json!([{ "path": format!("/work/p{n}"), "identity": format!("h/p{n}") }]);
        project
    });
    lists["projects"] = projects.collect();
    let sessions = ids.flat_map(|n| [(n, n), (n, n + 100)]).map(|(project, n)| {
        let mut session = session.clone();
        session["sessionId"] = json!(format!("ses_{n:012x}FixtureFixture"));
        session["projectId"] = json!(format!("prj_{project:012x}FixtureFixture"));
        session["parentSessionId"] = Value::Null;
        session["terminal"]["target"]["address"] = json!(format!("t{n}"));
        session
    });
    lists["sessions"] = sessions.collect();
    let mut before = store(&data).await;
    let first = ProjectKey::repository("h/p1");
    let [a, b]: [Item; 2] = rows(&before, &first).try_into().unwrap();
    before.pin_item(&b, true);
    before.pin_item(&a, true);
    for n in 1..=100 {
        before.open(Page::Project(ProjectKey::repository(&format!("h/p{n}"))));
    }
    assert_eq!(pinned(&before), [b.clone(), a.clone()]);

    let sessions = data["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    let stopped = sessions
        .iter_mut()
        .find(|session| session["sessionId"] == row(&b).session_ids().unwrap().1)
        .unwrap();
    stopped["state"] = json!("stopped");
    stopped["terminal"] = Value::Null;
    let mut after = store(&data).await;
    after.restore(before.saved());
    assert_eq!(pinned(&after), [b.clone(), a.clone()]);
    after.put_away(&first, row(&b));
    assert_eq!(pinned(&after), std::slice::from_ref(&a));
    after.select_tab(&first, row(&b));
    assert_eq!(pinned(&after), std::slice::from_ref(&a));
    after.project_archived(&first);
    assert!(pinned(&after).is_empty());
    assert_eq!(after.saved()["sidebar"]["pinned"], json!([]));
}

#[tokio::test]
async fn a_project_of_one_joined_row_pins_whole_and_returns_as_a_group_when_separated() {
    let mut store = store(&fixture()).await;
    let quiet = ProjectKey::repository("h/quiet");
    let [a, b]: [Item; 2] = rows(&store, &quiet).try_into().unwrap();
    store.put(b.clone(), row(&a), Some(Side::Right));
    let pair = store.item_of(row(&a));
    store.pin_item(&pair, true);
    assert_eq!(store.sidebar_rows().pinned, [Row::Project(quiet.clone(), pair.clone())]);
    assert!(!section(&store, &quiet).visible);
    assert_eq!(store.sidebar_line(&pair), Some(project_key(&quiet)));
    store.pin_item(&pair, false);
    assert!(pinned(&store).is_empty());
    assert_eq!(
        section(&store, &quiet).local,
        [Row::Project(quiet.clone(), pair.clone())]
    );
    store.pin_item(&pair, true);
    store.separate(store.item_split(&pair).unwrap().id);
    assert_eq!(store.sidebar_rows().pinned, [Row::Item(a)]);
    assert!(section(&store, &quiet).visible);
    assert_eq!(section(&store, &quiet).local, [Row::Item(b)]);
}

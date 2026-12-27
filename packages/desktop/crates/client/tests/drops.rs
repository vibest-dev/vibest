//! Where something that is dragged goes, over a vibestd played from memory.

#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test ends where something is not as it should be"
)]

mod playing;

use serde_json::json;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::drops::{Landing, Spot};
use vibest_client::store::{PanelMode, Store};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::Side;
use vibest_state::splits::Item;
use vibest_ui::split::Moved;

const WINDOW: (f32, f32) = (1200., 760.);
const MIDDLE: (f32, f32) = (18., 18.);
const TOP: (f32, f32) = (8., 28.);
const BOTTOM: (f32, f32) = (28., 8.);

async fn store() -> Store {
    let focus = include_str!("../../../../state/fixtures/focus.json");
    let vibestd = FakeVibestd::from_state_fixture(&serde_json::from_str(focus).unwrap());
    let (mut store, _) = playing::store_running(&vibestd, Exec::played(&json!([]))).await;
    store.set_panel_mode(PanelMode::Hidden);
    store
}

fn project(name: &str) -> ProjectKey {
    ProjectKey::repository(name)
}

fn rows(store: &Store, name: &str) -> Vec<RowId> {
    let rows = store.group_rows(&project(name));
    rows.into_iter().map(TabEntry::key).collect()
}

fn item(row: &RowId) -> Item {
    Item::Row(row.clone())
}

fn line<'a>(project: &'a ProjectKey, item: Option<&'a Item>, ends: (f32, f32)) -> Spot<'a> {
    Spot::Line {
        project,
        item,
        ends,
        below: ends.1 < ends.0,
    }
}

fn pane(row: &RowId, at: (f32, f32)) -> Spot<'_> {
    Spot::Pane {
        row: Some(row),
        at,
        size: (900., 600.),
    }
}

fn side(landing: &Landing) -> Option<Side> {
    match landing {
        Landing::Pane { side, .. } => *side,
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn a_row_changes_the_order_at_the_edges_of_another_and_joins_it_in_the_middle() {
    let mut store = store().await;
    let cards = project("h/cards");
    let [a, b, c]: [RowId; 3] = rows(&store, "h/cards").try_into().unwrap();
    store.select_tab(&cards, &a);
    let (first, moved) = (item(&a), Moved::Item(item(&c)));
    let above = store.landing_of(&moved, &line(&cards, Some(&first), TOP), WINDOW);
    let place = |after| Landing::Row {
        project: cards.clone(),
        row: c.clone(),
        beside: a.clone(),
        after,
    };
    assert_eq!(above, place(false));
    let below = store.landing_of(&moved, &line(&cards, Some(&first), BOTTOM), WINDOW);
    assert_eq!(below, place(true));
    let own = store.landing_of(&Moved::Item(first.clone()), &line(&cards, Some(&first), TOP), WINDOW);
    assert_eq!(own, Landing::Stay);
    store.land(above);
    assert_eq!(rows(&store, "h/cards"), [c.clone(), a.clone(), b.clone()]);
    let joined = store.landing_of(&moved, &line(&cards, Some(&first), MIDDLE), WINDOW);
    assert_eq!(side(&joined), Some(Side::Right));
    store.land(joined);
    let pair = store.item_of(&a);
    assert_eq!(store.item_rows(&pair), [&a, &c]);
    let last = item(&b);
    let moved = store.landing_of(&Moved::Item(pair), &line(&cards, Some(&last), BOTTOM), WINDOW);
    store.land(moved);
    assert_eq!(rows(&store, "h/cards"), [c, b, a]);
}

#[tokio::test]
async fn a_joined_row_opens_below_when_a_pane_to_the_right_would_be_narrower_than_200_points() {
    let mut store = store().await;
    let cards = project("h/cards");
    let [a, b, _]: [RowId; 3] = rows(&store, "h/cards").try_into().unwrap();
    store.select_tab(&cards, &a);
    let (onto, moved) = (item(&a), Moved::Item(item(&b)));
    let window = |width: f32| (width * 2. + 4. + 256. + 12., 760.);
    let lands = |width| store.landing_of(&moved, &line(&cards, Some(&onto), MIDDLE), window(width));
    assert_eq!(side(&lands(200.)), Some(Side::Right));
    assert_eq!(side(&lands(199.)), Some(Side::Down));
}

#[tokio::test]
async fn a_project_with_one_session_is_that_session_and_moves_among_the_projects() {
    let mut store = store().await;
    let (cards, quiet, idle) = (project("h/cards"), project("h/quiet"), project("h/idle"));
    let only = item(&rows(&store, "h/idle")[0]);
    let quiet_rows = rows(&store, "h/quiet");
    let onto = item(&quiet_rows[0]);
    let moved = Moved::Item(only.clone());
    let between = store.landing_of(&moved, &line(&quiet, Some(&onto), TOP), WINDOW);
    assert_eq!(
        between,
        Landing::Project {
            project: idle.clone(),
            beside: quiet.clone(),
            after: false,
        }
    );
    let header = store.landing_of(&moved, &line(&cards, None, MIDDLE), WINDOW);
    assert!(matches!(header, Landing::Project { .. }));
    let several = store.landing_of(&Moved::Project(cards), &line(&idle, Some(&only), MIDDLE), WINDOW);
    assert!(matches!(several, Landing::Project { .. }));
    let stranger = Moved::Item(onto.clone());
    let joined = store.landing_of(&stranger, &line(&idle, Some(&only), TOP), WINDOW);
    assert_eq!(side(&joined), Some(Side::Right));
    store.land(joined);
    let pair = store.item_of(&quiet_rows[0]);
    assert_eq!(store.item_projects(&pair).len(), 2);
    let sections = store.sidebar_rows();
    let home = sections.iter().find(|section| section.project == idle).unwrap();
    assert_eq!((home.mixed.as_slice(), home.visible), ([pair].as_slice(), false));
}

#[tokio::test]
async fn the_middle_takes_a_side_or_the_place_of_a_pane_and_refuses_what_it_shows() {
    let mut store = store().await;
    let cards = project("h/cards");
    let [a, b, c]: [RowId; 3] = rows(&store, "h/cards").try_into().unwrap();
    store.select_tab(&cards, &a);
    let moved = Moved::Item(item(&b));
    let shown = Moved::Item(item(&a));
    assert_eq!(
        store.landing_of(&shown, &pane(&a, (450., 300.)), WINDOW),
        Landing::Refused
    );
    let below = store.landing_of(&moved, &pane(&a, (450., 400.)), WINDOW);
    assert_eq!(side(&below), Some(Side::Down));
    let right = store.landing_of(&moved, &pane(&a, (800., 300.)), WINDOW);
    let Landing::Pane { area, .. } = &right else {
        panic!("{right:?}")
    };
    assert_eq!(*area, [732., 4., 464., 752.]);
    store.land(right);
    let own = store.landing_of(&Moved::Pane(b.clone()), &pane(&b, (450., 300.)), WINDOW);
    assert_eq!(own, Landing::Stay);
    let pair = Moved::Item(store.item_of(&a));
    assert_eq!(
        store.landing_of(&pair, &pane(&a, (450., 300.)), WINDOW),
        Landing::Refused
    );
    let centre = store.landing_of(&Moved::Item(item(&c)), &pane(&b, (450., 300.)), WINDOW);
    assert_eq!(side(&centre), None);
    store.land(centre);
    assert_eq!(store.item_rows(&store.item_of(&a)), [&a, &c]);
    assert_eq!(store.item_of(&b), item(&b));
}

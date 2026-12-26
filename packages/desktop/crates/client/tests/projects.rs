//! Projects beside each other, over a vibestd played from memory.

#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test ends where something is not as it should be"
)]

mod playing;

use std::sync::Arc;

use serde_json::json;
use tokio::sync::Notify;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Page, Store};
use vibest_state::model::Session;
use vibest_state::places::Moved;
use vibest_state::project_tabs::{TabEntry, session_tab_key};
use vibest_state::split_layout::Side;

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
        let projects = store.shown_projects().unwrap();
        let places = projects.shown().into_iter().map(|(project, _)| project.to_string());
        (places.collect::<Vec<_>>(), store.group().unwrap().key.clone())
    };
    let of = |projects: &[&str], used: &str| {
        (
            projects.iter().map(ToString::to_string).collect::<Vec<_>>(),
            used.to_string(),
        )
    };
    store.open(Page::Project("h/cards".into()));
    assert_eq!(store.main_share(), (0.5, 0.));
    store.put_project("h/focus", "h/cards", Some(Side::Right));
    store.put_project("h/idle", "h/focus", Some(Side::Down));
    let all = ["h/cards", "h/focus", "h/idle"];
    assert_eq!(shown(&store), of(&all, "h/idle"));
    // The panel follows the one in use, and its edge belongs to all of them.
    store.use_project("h/cards");
    assert_eq!(shown(&store), of(&all, "h/cards"));
    assert_eq!(
        store.project().unwrap().member.project.id(),
        "prj_00000000000bFixtureFixture"
    );
    assert_eq!(store.main_share(), (0.5, 812.));
    store.set_main_share(0.7);
    store.open(Page::Project("h/quiet".into()));
    assert_eq!(shown(&store), of(&["h/quiet"], "h/quiet"));
    assert_eq!(store.main_share(), (0.5, 0.));
    let mut after = self::store(&vibestd()).await.0;
    after.restore(store.saved());
    after.open(Page::Project("h/focus".into()));
    assert_eq!(shown(&after), of(&all, "h/focus"));
    assert_eq!(after.main_share(), (0.7, 0.));
    after.take_out_project("h/focus");
    assert_eq!(shown(&after), of(&["h/cards", "h/idle"], "h/cards"));
}

#[tokio::test]
async fn a_start_page_stays_beside_the_project_in_use_and_gives_way_to_its_session() {
    let vibestd = vibestd();
    let (mut store, woken) = store(&vibestd).await;
    store.open(Page::Project("h/focus".into()));
    store.put_project("h/cards", "h/focus", Some(Side::Left));
    store.open_start("h/cards", None);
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
    store.launch_from_menu("h/cards", &on, "pi", None, "Couldn't start Pi".into());
    store.use_project("h/focus");
    assert_eq!(store.starting_in("h/cards"), Some("pi"));
    until(&woken, || {
        store.poll();
        store.start_in("h/cards").is_none()
    })
    .await;
    assert_eq!(store.group().unwrap().key, "h/focus");
    let tab = store.tab_in("h/cards").map(TabEntry::key).unwrap();
    assert!(tab.ends_with(&started), "{tab}");
    // Opened by its tab, a project shows that and not its start page.
    store.open_start("h/focus", None);
    store.use_project("h/cards");
    assert!(store.start_in("h/focus").is_some());
    store.open(Page::Project("h/focus".into()));
    assert!(store.start().is_none());
}

#[tokio::test]
async fn a_start_page_and_its_session_stay_in_the_panel_where_it_was_opened() {
    const CARDS: &str = "h/cards";
    let vibestd = vibestd();
    let (mut store, woken) = store(&vibestd).await;
    store.open(Page::Project(CARDS.into()));
    let key = |session: &Session| session_tab_key(session.environment_id(), session.id());
    let group = store.group().unwrap();
    let (first, second) = (key(&group.tops[0]), key(&group.tops[1]));
    let (on, started) = (
        group.tops[1].environment_id().to_string(),
        group.tops[1].id().to_string(),
    );
    let more = group
        .listed()
        .filter(|session| ![&first, &second].contains(&&key(session)));
    let more: Vec<_> = more.map(|session| session.id().to_string()).collect();
    // The first conversation on the left. On the right another one, over the one that the start page gives way to.
    store.select_tab(CARDS, &first);
    let left = store.focused_row(CARDS).to_string();
    let tab = store.all_tabs(CARDS).find(|tab| tab.key() == second).unwrap().clone();
    store.drop_terminal(CARDS, &Moved::Tab(tab), &left, Some(Side::Right));
    store.open_session(&on, &more[0]);
    let right = store.focused_row(CARDS).to_string();
    let beside = store.tab().unwrap().key();
    store.select_tab(CARDS, &first);
    assert_eq!(store.focused_row(CARDS), left);
    assert_eq!(store.shown_terminals(), [first, beside.clone()]);

    store.open_start(CARDS, None);
    assert!(store.start().is_some());
    assert_eq!(store.shown_terminals(), std::slice::from_ref(&beside));
    store.focus_terminal(&beside);
    assert!(store.start().is_none());
    assert_eq!(store.tab().map(TabEntry::key), Some(beside.clone()));
    assert!(store.start_at(CARDS, &left).is_some());
    assert!(store.start_at(CARDS, &right).is_none());
    assert_eq!(store.shown_terminals(), std::slice::from_ref(&beside));
    // Another conversation in the panel in use leaves the page where it is.
    store.open_session(&on, &more[1]);
    assert!(store.start_at(CARDS, &left).is_some());
    store.select_tab(CARDS, &beside);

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
    store.launch_from_menu(CARDS, &on, "pi", None, "Couldn't start Pi".into());
    store.focus_terminal(&beside);
    until(&woken, || {
        store.poll();
        store.start_at(CARDS, &left).is_none()
    })
    .await;
    assert_eq!(store.focused_row(CARDS), right);
    assert_eq!(store.shown_terminals(), [second, beside]);
}

#[tokio::test]
async fn a_start_page_moves_with_its_panel_and_outlasts_the_one_beside_it() {
    const CARDS: &str = "h/cards";
    let mut store = store(&vibestd()).await.0;
    store.open(Page::Project(CARDS.into()));
    let page = store.focused_row(CARDS).to_string();
    let shown = store.tab().unwrap().key();
    let other = store.all_tabs(CARDS).find(|tab| tab.key() != shown).unwrap().clone();
    store.drop_terminal(CARDS, &Moved::Tab(other), &page, Some(Side::Right));
    let beside = store.focused_row(CARDS).to_string();
    store.arrange_panes(|panels| panels.focus(&page));
    store.open_start(CARDS, None);

    store.drop_terminal(CARDS, &Moved::Place(page.clone()), &beside, Some(Side::Right));
    assert!(store.start_at(CARDS, &page).is_some());
    store.close_terminal_panel(CARDS, &beside);
    assert!(store.start_at(CARDS, &page).is_some());
    assert_eq!(store.focused_row(CARDS), page);
}

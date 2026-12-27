//! A session's home survives navigation, stopping and restarting the desktop.

use std::collections::HashSet;

use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::project_tabs::{Inventory, LiveSession, LiveSessions, LiveTerminal, TabEntry};
use vibest_state::split_layout::Side;
use vibest_state::splits::{Item, Splits};

fn stall(n: usize) -> LiveSession {
    LiveSession {
        environment_id: "here".into(),
        session_id: format!("s{n}"),
        project_key: ProjectKey::repository("market"),
        title: format!("Stall {n:03}"),
        is_top: true,
        running: n <= 10,
        has_agents: false,
        parent_id: None,
        parent_environment_id: None,
    }
}

#[test]
fn the_hundredth_session_is_still_there_after_switching_starting_and_reopening() {
    let market = ProjectKey::repository("market");
    let live = LiveSessions {
        sessions: (1..=100).map(stall).collect(),
        ..Default::default()
    };
    let mut inventory = Inventory::default();
    let rows = |store: &Inventory| {
        store.by_project[&market]
            .entries()
            .map(TabEntry::key)
            .collect::<Vec<_>>()
    };
    let mut expected = live.sessions.iter().map(LiveSession::key).collect::<Vec<_>>();
    // 90 of them end after they got a row.
    let mut before = live.clone();
    before.sessions.iter_mut().for_each(|session| session.running = true);
    inventory.prune(&before);
    inventory.prune(&live);
    assert_eq!(rows(&inventory), expected);
    for n in [1, 50, 100, 1] {
        inventory.activate(&market, stall(n).entry());
        assert_eq!(inventory.last_active(&market).unwrap().row, expected[n - 1]);
        assert_eq!(rows(&inventory), expected);
    }
    let mut inventory = reopened(&inventory);
    inventory.prune(&live);
    assert_eq!(rows(&inventory), expected);
    assert_eq!(
        inventory.by_project[&market]
            .entries()
            .filter(|row| row.running)
            .count(),
        10
    );
    let mut next = stall(101);
    next.running = true;
    inventory.activate(&market, next.entry());
    expected.push(next.key());
    assert_eq!(rows(&inventory), expected);
    let hidden = RowId::session("here", "s100");
    let archived = RowId::session("here", "s50");
    inventory.put_away(&market, &hidden);
    inventory.prune(&live);
    inventory.remove(&market, &archived);
    assert_eq!(rows(&inventory).len(), 99);
    assert!(inventory.find(&archived).is_none());
    inventory.bring_back(&market, &hidden);
    assert_eq!(rows(&inventory).len(), 100);
    assert!(rows(&inventory).contains(&hidden));
}

fn reopened(inventory: &Inventory) -> Inventory {
    serde_json::from_slice(&serde_json::to_vec(inventory).unwrap()).unwrap()
}

fn shop() -> ProjectKey {
    ProjectKey::repository("shop")
}

/// What is there now, on machines that were all read.
fn live(sessions: Vec<LiveSession>, terminals: Option<Vec<LiveTerminal>>) -> LiveSessions {
    LiveSessions {
        sessions,
        terminals,
        pending_environments: Some(HashSet::new()),
        ..Default::default()
    }
}

/// Main sessions a and b and the helper h of the project "shop".
fn sessions() -> Vec<LiveSession> {
    let session = |(id, is_top): (&str, bool)| LiveSession {
        environment_id: "mac".into(),
        session_id: id.into(),
        project_key: shop(),
        title: id.into(),
        is_top,
        running: true,
        has_agents: false,
        parent_id: None,
        parent_environment_id: None,
    };
    [("a", true), ("h", false), ("b", true)].map(session).into()
}

fn three_sessions() -> Inventory {
    let mut tabs = Inventory::default();
    for session in sessions() {
        tabs.activate(&shop(), session.entry());
    }
    tabs
}

fn follow(tabs: &mut Inventory) {
    tabs.prune(&live(sessions(), None));
}

fn row(tabs: &Inventory) -> Vec<&str> {
    tabs.by_project[&shop()].entries().map(TabEntry::label).collect()
}

#[test]
fn a_terminal_keeps_its_tab_and_its_name_until_it_is_gone() {
    let listed = |title: &str| {
        let terminal = LiveTerminal {
            environment_id: "mac".into(),
            project_key: shop(),
            terminal_id: "t1".into(),
            title: title.into(),
            session_id: None,
        };
        live(vec![], Some(vec![terminal]))
    };
    let mut tabs = Inventory::default();
    tabs.prune(&listed("zsh"));
    assert_eq!(row(&tabs), ["zsh"]);
    let key = tabs.by_project[&shop()].rows[0].key();
    tabs.rename(&shop(), &key, Some("server".into()));
    tabs.prune(&listed("node"));
    tabs = reopened(&tabs);
    tabs.prune(&live(vec![], None));
    assert_eq!(row(&tabs), ["server"]);
    tabs.rename(&shop(), &key, None);
    assert_eq!(row(&tabs), ["node"]);
    tabs.prune(&live(vec![], Some(vec![])));
    assert!(tabs.by_project.is_empty());
}

#[test]
fn a_tab_stays_where_the_person_moved_it() {
    let mut tabs = three_sessions();
    assert_eq!(row(&tabs), ["a", "b", "h"]);
    let list = tabs.by_project.get_mut(&shop()).unwrap();
    list.rows.rotate_right(1);
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["h", "a", "b"]);
    tabs = reopened(&tabs);
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["h", "a", "b"]);
}

#[test]
fn the_tab_of_a_session_that_ended_stays_until_it_is_closed() {
    let mut tabs = three_sessions();
    tabs.prune(&live(vec![], None));
    tabs = reopened(&tabs);
    assert_eq!(row(&tabs), ["a", "b", "h"]);
    tabs.close(&shop(), &RowId::session("mac", "a"));
    assert_eq!(row(&tabs), ["b", "h"]);
}

#[test]
fn closing_takes_a_tab_that_was_put_away_too() {
    let (mut tabs, helper) = (three_sessions(), RowId::session("mac", "h"));
    tabs.put_away(&shop(), &helper);
    tabs.close(&shop(), &helper);
    assert!(tabs.by_project[&shop()].entry(&helper).is_none());
}

#[test]
fn removing_takes_a_running_main_tab_and_one_that_was_put_away() {
    let mut tabs = three_sessions();
    let [a, b] = ["a", "b"].map(|id| RowId::session("mac", id));
    assert!(tabs.close(&shop(), &b).is_none());
    assert_eq!(
        tabs.remove(&shop(), &b).map(|next| next.key()),
        Some(RowId::session("mac", "h"))
    );
    assert_eq!(row(&tabs), ["a", "h"]);
    tabs.put_away(&shop(), &a);
    assert!(tabs.by_project[&shop()].entry(&a).is_some());
    tabs.remove(&shop(), &a);
    assert!(tabs.by_project[&shop()].entry(&a).is_none());
}

#[test]
fn archiving_the_only_tab_of_a_panel_returns_focus_to_the_surviving_row() {
    let mut tabs = three_sessions();
    let mut splits = Splits::default();
    let b = RowId::session("mac", "b");
    let h = RowId::session("mac", "h");
    let source = Item::Row(b.clone());
    let next = splits.propose(&source, &h, Some(Side::Down), 0.5).unwrap();
    splits.put(source, next);
    assert_eq!(tabs.remove(&shop(), &b).unwrap().label(), "h");
    assert_eq!(splits.detach(&b), Some(h));
    assert_eq!(splits.iter().count(), 0);
    assert_eq!(row(&tabs), ["a", "h"]);
}

#[test]
fn a_session_keeps_the_name_of_its_tab() {
    let mut tabs = three_sessions();
    let key = RowId::session("mac", "a");
    tabs.rename(&shop(), &key, Some("review".into()));
    follow(&mut tabs);
    tabs = reopened(&tabs);
    assert_eq!(row(&tabs), ["review", "b", "h"]);
    tabs.rename(&shop(), &key, None);
    assert_eq!(row(&tabs), ["a", "b", "h"]);
}

#[test]
fn a_tab_that_was_put_away_runs_on_and_comes_back() {
    let mut tabs = three_sessions();
    let [a, b, h] = ["a", "b", "h"].map(|id| RowId::session("mac", id));
    tabs.put_away(&shop(), &b);
    assert_eq!(tabs.last_active(&shop()).map(TabEntry::key), Some(h));
    follow(&mut tabs);
    tabs = reopened(&tabs);
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["a", "h"]);
    assert!(tabs.by_project[&shop()].entry(&b).unwrap().away);
    tabs.bring_back(&shop(), &b);
    assert_eq!(row(&tabs), ["a", "b", "h"]);

    tabs.put_away(&shop(), &a);
    let entry = tabs.by_project[&shop()].entry(&a).unwrap().clone();
    tabs.activate(&shop(), entry);
    assert_eq!(tabs.last_active(&shop()).map(TabEntry::key), Some(a));
    assert!(tabs.by_project[&shop()].rows.iter().all(|entry| !entry.away));
}

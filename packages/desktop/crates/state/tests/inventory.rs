//! A session's home survives navigation, stopping and restarting the desktop.

use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::project_tabs::{Inventory, LiveSession, LiveSessions, TabEntry};

fn stall(n: usize) -> LiveSession {
    LiveSession {
        environment_id: "here".into(),
        session_id: format!("s{n}"),
        project_key: ProjectKey::repository("market"),
        title: format!("Stall {n:03}"),
        is_top: true,
        running: n <= 10,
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
    inventory.prune(&live);
    assert_eq!(rows(&inventory), expected);
    for n in [1, 50, 100, 1] {
        inventory.activate(&market, stall(n).entry());
        assert_eq!(inventory.last_active(&market).unwrap().row, expected[n - 1]);
        assert_eq!(rows(&inventory), expected);
    }
    let saved = serde_json::to_vec(&inventory).unwrap();
    let mut inventory: Inventory = serde_json::from_slice(&saved).unwrap();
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

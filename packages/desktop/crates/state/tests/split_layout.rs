use std::collections::HashSet;
use vibest_state::identity::{ProjectKey, RowId};

use vibest_state::project_tabs::{Inventory, LiveSession, LiveSessions, LiveTerminal, TabEntry};
use vibest_state::split_layout::{Area, Axis, Node, Side, SplitLayout};
use vibest_state::splits::{Item, Splits};

/// Each pane with its place in hundredths of the tab: x, y, width, height.
fn places(layout: &SplitLayout) -> Vec<(&str, [i32; 4])> {
    let hundredths = |share: f32| (share * 100.).round() as i32;
    layout
        .panes()
        .into_iter()
        .map(|(pane, area)| (pane, [area.x, area.y, area.width, area.height].map(hundredths)))
        .collect()
}

/// a | b over c
fn three() -> SplitLayout {
    let mut layout = SplitLayout::new("a");
    layout.split("a", Side::Right, "b");
    layout.split("b", Side::Down, "c");
    layout
}

#[test]
fn a_split_halves_the_pane_and_gives_the_new_one_the_keyboard() {
    let mut layout = three();
    assert_eq!(
        places(&layout),
        [("a", [0, 0, 50, 100]), ("b", [50, 0, 50, 50]), ("c", [50, 50, 50, 50])]
    );
    assert_eq!(layout.focused(), "c");
    layout.split("a", Side::Right, "d");
    assert_eq!(places(&layout)[..2], [("a", [0, 0, 25, 100]), ("d", [25, 0, 25, 100])]);
    assert!(matches!(layout.root(), Node::Split { axis: Axis::Row, parts } if parts.len() == 3));
}

#[test]
fn closing_a_pane_gives_its_room_to_the_one_beside_it_and_the_keyboard_to_the_one_before() {
    let mut layout = three();
    layout.focus("a");
    layout.focus("b");
    assert!(layout.close("b"));
    assert_eq!(places(&layout), [("a", [0, 0, 50, 100]), ("c", [50, 0, 50, 100])]);
    assert_eq!(layout.focused(), "a");
    assert!(layout.close("a"));
    assert_eq!(places(&layout), [("c", [0, 0, 100, 100])]);
    assert_eq!(layout.focused(), "c");
    assert!(!layout.close("c"));
}

#[test]
fn a_zoomed_tab_shows_the_pane_with_the_keyboard() {
    let mut layout = three();
    layout.toggle_zoom("a");
    assert_eq!((layout.zoomed(), layout.focused()), (Some("a"), "a"));
    layout.focus("b");
    assert_eq!(layout.zoomed(), Some("b"));
    layout.close("c");
    assert_eq!(layout.zoomed(), Some("b"));
    layout.toggle_zoom("b");
    assert_eq!(layout.zoomed(), None);
    layout.toggle_zoom("b");
    layout.split("b", Side::Right, "d");
    assert_eq!(layout.zoomed(), None);
    layout.toggle_zoom("d");
    layout.close("d");
    assert_eq!(layout.zoomed(), None);
    layout.close("b");
    layout.toggle_zoom("a");
    assert_eq!(layout.zoomed(), None);
}

#[test]
fn an_arrow_goes_to_the_nearest_pane_and_back_to_the_one_used_last() {
    let mut layout = three();
    assert_eq!(layout.neighbour("c", Side::Left), Some("a"));
    assert_eq!(layout.neighbour("c", Side::Up), Some("b"));
    assert_eq!(layout.neighbour("a", Side::Left), None);
    assert_eq!(layout.neighbour("a", Side::Right), Some("c"));
    layout.focus("b");
    layout.focus("a");
    assert_eq!(layout.neighbour("a", Side::Right), Some("b"));
}

#[test]
fn panes_change_places_and_move_beside_each_other() {
    let mut layout = three();
    layout.swap("a", "c");
    assert_eq!(
        places(&layout),
        [("c", [0, 0, 50, 100]), ("b", [50, 0, 50, 50]), ("a", [50, 50, 50, 50])]
    );
    assert_eq!(layout.focused(), "a");
    layout.move_beside("c", "a", Side::Left);
    assert_eq!(
        places(&layout),
        [("b", [0, 0, 100, 50]), ("c", [0, 50, 50, 50]), ("a", [50, 50, 50, 50])]
    );
    assert_eq!(layout.focused(), "c");
}

#[test]
fn one_pane_splits_anywhere_and_several_have_a_middle_for_replacement() {
    let room = (900., 300.);
    assert_eq!(Side::middle((450., 150.), room, false), Some(Side::Left));
    assert_eq!(Side::middle((450., 150.), room, true), None);
    assert_eq!(Side::middle((270., 150.), room, true), Some(Side::Left));
    assert_eq!(Side::middle((630., 150.), room, true), Some(Side::Right));
    assert_eq!(Side::middle((270., 60.), room, true), Some(Side::Up));
    assert_eq!(Side::middle((630., 240.), room, true), Some(Side::Down));
    assert_eq!(Side::at((270., 150.), room), None);
}

#[test]
fn what_is_dropped_on_the_outer_quarter_goes_to_the_nearest_side() {
    let wide = |x, y| Side::at((x, y), (800., 200.));
    assert_eq!(wide(199., 100.), Some(Side::Left));
    assert_eq!(wide(601., 100.), Some(Side::Right));
    assert_eq!(wide(400., 49.), Some(Side::Up));
    assert_eq!(wide(400., 151.), Some(Side::Down));
    assert_eq!(
        wide(100., 10.),
        Some(Side::Up),
        "an eighth of the width is further away than a twentieth of the height"
    );
    assert_eq!(wide(200., 50.), None);
    assert_eq!(wide(400., 100.), None);
    let half = Area {
        x: 0.5,
        width: 0.5,
        ..Area::TAB
    };
    assert_eq!(Area::TAB.half(Side::Right), half);
}

#[test]
fn a_divider_goes_where_it_is_dragged_and_leaves_both_panes_some_room() {
    let mut layout = three();
    let dividers = layout.dividers();
    let paths: Vec<_> = dividers.iter().map(|d| (d.path.clone(), d.after, d.axis)).collect();
    assert_eq!(paths, [(vec![], 0, Axis::Row), (vec![1], 0, Axis::Column)]);
    assert_eq!((dividers[1].split.x, dividers[1].at), (0.5, 0.5));
    layout.place_divider(&[], 0, 0.7, 800.);
    layout.place_divider(&[1], 0, 0.2, 600.);
    assert_eq!(
        places(&layout),
        [("a", [0, 0, 70, 100]), ("b", [70, 0, 30, 20]), ("c", [70, 20, 30, 80])]
    );
    layout.place_divider(&[1], 0, 0., 600.);
    assert_eq!(places(&layout)[1], ("b", [70, 0, 30, 4]), "24 points of 600");
    layout.split("b", Side::Right, "d");
    layout.place_divider(&[1, 0], 0, 0.9999, 800.);
    let d = layout.panes()[2].1.width * 800.;
    assert!(
        (d - 24.).abs() < 0.01,
        "24 points in a part of the tab too, and not {d}"
    );
    layout.place_divider(&[1], 0, 1., 40.);
    assert_eq!(
        places(&layout)[3],
        ("c", [70, 50, 30, 50]),
        "half when there is no room for both"
    );
}

#[test]
fn the_keyboard_moves_the_divider_nearest_the_pane() {
    let mut layout = three();
    layout.resize("c", Side::Left, 100., 1000.);
    layout.resize("a", Side::Left, 100., 1000.);
    layout.resize("c", Side::Up, 200., 1000.);
    let wide = [("a", [0, 0, 30, 100]), ("b", [30, 0, 70, 30]), ("c", [30, 30, 70, 70])];
    assert_eq!(places(&layout), wide);
    layout.resize("a", Side::Down, 100., 1000.);
    assert_eq!(places(&layout), wide, "nothing is above or below it");
    layout.toggle_zoom("b");
    layout.resize("b", Side::Down, 100., 1000.);
    layout.toggle_zoom("b");
    assert_eq!(places(&layout), wide, "one pane fills the tab");
}

/// What runs in the project "shop": its main session s1 and these terminals.
fn live(terminals: &[&str]) -> LiveSessions {
    LiveSessions {
        sessions: vec![LiveSession {
            environment_id: "e1".into(),
            session_id: "s1".into(),
            project_key: ProjectKey::repository("shop"),
            title: "main".into(),
            is_top: true,
            running: true,
            has_agents: false,
            parent_id: None,
            parent_environment_id: None,
        }],
        terminals: Some(
            terminals
                .iter()
                .map(|id| LiveTerminal {
                    environment_id: "e1".into(),
                    project_key: ProjectKey::repository("shop"),
                    terminal_id: id.to_string(),
                    title: "zsh".into(),
                    session_id: None,
                })
                .collect(),
        ),
        pending_environments: Some(HashSet::new()),
        down_environments: HashSet::new(),
    }
}

fn follow(tabs: &mut Inventory, live: LiveSessions) -> Vec<RowId> {
    tabs.prune(&live);
    tabs.by_project
        .get(&ProjectKey::repository("shop"))
        .into_iter()
        .flat_map(|list| list.entries())
        .map(TabEntry::key)
        .collect()
}

fn session() -> RowId {
    RowId::session("e1", "s1")
}

#[test]
fn only_a_running_main_session_keeps_its_own_pane() {
    let tab = |top_level, running| TabEntry {
        away: false,
        row: session(),
        title: String::new(),
        name: None,
        top_level,
        running,
    };
    assert!(!tab(true, true).closable());
    assert!(tab(false, true).closable());
    assert!(tab(true, false).closable());
}

#[test]
fn showing_another_row_does_not_take_its_place_from_a_joined_pair() {
    let mut tabs = Inventory::default();
    let project = ProjectKey::repository("shop");
    let mut splits = Splits::default();
    let [main, left, right]: [RowId; 3] = follow(&mut tabs, live(&["t1", "t2"])).try_into().unwrap();
    let source = Item::Row(right.clone());
    let next = splits.propose(&source, &main, Some(Side::Right), 0.5).unwrap();
    let item = splits.put(source, next);
    tabs.rename(&project, &left, Some("server".into()));
    let hidden = tabs.find(&left).unwrap().1.clone();
    tabs.activate(&project, hidden);
    let tabs: Inventory = serde_json::from_value(serde_json::json!(tabs)).unwrap();
    assert_eq!(tabs.last_active(&project).unwrap().label(), "server");
    assert_eq!(splits.focused(&item), Some(&right));
    assert_eq!(splits.item(&main), item);
    // Dropping it in place of the left one preserves the right one; nothing closes.
    let source = Item::Row(left.clone());
    let next = splits.propose(&source, &main, None, 0.5).unwrap();
    splits.put(source, next);
    assert!(splits.containing(&main).is_none());
    assert_eq!(splits.focused(&item), Some(&left));
    assert_eq!(splits.item(&right), item);
    assert_eq!(tabs.by_project[&project].entries().count(), 3);
    splits.at(&left).unwrap().layout.toggle_zoom(&left);
    assert_eq!(splits.detach(&left), Some(right.clone()));
    assert!(splits.containing(&right).is_none());
    assert!(tabs.find(&left).is_some());
}

#[test]
fn a_session_takes_the_place_of_the_terminal_it_was_started_in() {
    let [t1, t2, t3] = ["t1", "t2", "t3"].map(|id| RowId::terminal("e1", id));
    let s2 = RowId::session("e1", "s2");
    let listed = |terminals: &[&str]| {
        let mut live = live(terminals);
        let mut session = live.sessions[0].clone();
        session.session_id = "s2".into();
        live.sessions.push(session);
        live
    };
    // herdr-core says that the session was started in t2.
    let named = |mut live: LiveSessions| {
        let mut terminals = live.terminals.iter_mut().flatten();
        terminals
            .find(|terminal| terminal.terminal_id == "t2")
            .unwrap()
            .session_id = Some("s2".into());
        live
    };
    let all = ["t1", "t2", "t3"];

    let mut tabs = Inventory::default();
    follow(&mut tabs, live(&all));
    let chosen = tabs.by_project[&ProjectKey::repository("shop")]
        .entry(&t2)
        .unwrap()
        .clone();
    tabs.activate(&ProjectKey::repository("shop"), chosen);
    let row = follow(&mut tabs, named(live(&all)));
    assert_eq!(
        row,
        [session(), t1.clone(), t2.clone(), t3.clone()],
        "vibestd does not list it yet"
    );
    let row = follow(&mut tabs, named(listed(&all)));
    assert_eq!(row, [session(), t1, s2.clone(), t3]);
    assert_eq!(tabs.last_active(&ProjectKey::repository("shop")).unwrap().key(), s2);

    let mut tabs = Inventory::default();
    follow(&mut tabs, live(&all));
    tabs.rename(&ProjectKey::repository("shop"), &t2, Some("review".into()));
    let mut splits = Splits::default();
    let source = Item::Row(t2.clone());
    let next = splits.propose(&source, &session(), Some(Side::Right), 0.5).unwrap();
    let item = splits.put(source, next);
    follow(&mut tabs, listed(&all));
    for _ in 0..2 {
        for change in tabs.prune(&named(listed(&all))) {
            if let vibest_state::project_tabs::Change::HandOver(from, to) = change {
                splits.hand_over(&from, &to);
            }
        }
    }
    assert_eq!(splits.focused(&item), Some(&s2));
    assert_eq!(tabs.find(&s2).unwrap().1.label(), "review");
    assert_eq!(tabs.by_project[&ProjectKey::repository("shop")].entries().count(), 4);
}

#[test]
fn a_session_that_ended_keeps_its_panel_until_closed() {
    let mut tabs = Inventory::default();
    follow(&mut tabs, live(&["t1"]));
    let mut splits = Splits::default();
    let shell = RowId::terminal("e1", "t1");
    let source = Item::Row(session());
    let next = splits.propose(&source, &shell, Some(Side::Up), 0.5).unwrap();
    splits.put(source, next);
    let mut ended = live(&["t1"]);
    ended.sessions.clear();
    assert!(tabs.prune(&ended).is_empty());
    assert!(!tabs.find(&session()).unwrap().1.running);
    assert!(splits.containing(&session()).is_some());
    assert_eq!(splits.detach(&session()), Some(shell));
    assert!(tabs.find(&session()).is_some());
}

#[test]
fn a_pane_names_its_machine_and_its_terminal() {
    let terminal = RowId::terminal("e1", "mini/t1");
    assert_eq!(terminal.environment_id(), "e1");
    assert_eq!(terminal.address(), Some("mini/t1"));
    assert_eq!(session().session_ids(), Some(("e1", "s1")));
    assert_eq!(session().address(), None);
}

#[test]
fn a_layout_comes_back_from_its_text() {
    let mut layout = three();
    layout.toggle_zoom("b");
    let text = serde_json::to_string(&layout).unwrap();
    assert_eq!(serde_json::from_str::<SplitLayout>(&text).unwrap(), layout);
}

use std::collections::HashSet;

use vibest_state::project_tabs::{
    LiveSession, LiveSessions, LiveTerminal, ProjectTabs, TabEntry, session_tab_key, terminal_tab_key,
};
use vibest_state::split_layout::{Area, Axis, Node, Side, SplitLayout, Splits, environment_of, terminal_of};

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
            project_key: "shop".into(),
            title: "main".into(),
            is_top: true,
            running: true,
            parent_id: None,
        }],
        terminals: Some(
            terminals
                .iter()
                .map(|id| LiveTerminal {
                    environment_id: "e1".into(),
                    project_key: "shop".into(),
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

fn follow(splits: &mut Splits, tabs: &mut ProjectTabs, mut live: LiveSessions) -> Vec<String> {
    splits.settle(tabs, &mut live);
    tabs.prune(&live);
    let entries = tabs.by_project.get("shop").map(|list| &list.entries);
    entries.into_iter().flatten().map(TabEntry::key).collect()
}

const SESSION: &str = "session:e1:s1";

#[test]
fn only_a_running_main_session_keeps_its_own_pane() {
    let tab = |top_level, running| TabEntry::Session {
        environment_id: "e1".into(),
        session_id: "s1".into(),
        title: String::new(),
        name: None,
        top_level,
        running,
    };
    assert!(!tab(true, true).closes(SESSION));
    assert!(tab(true, true).closes(&terminal_tab_key("e1", "t1")));
    assert!(tab(false, true).closes(SESSION));
    assert!(tab(true, false).closes(SESSION));
}

#[test]
fn the_terminals_of_a_split_tab_have_no_tab_of_their_own_and_go_with_what_runs_in_them() {
    let [t1, t2, t3] = ["t1", "t2", "t3"].map(|id| terminal_tab_key("e1", id));
    let (mut splits, mut tabs) = (Splits::default(), ProjectTabs::default());
    assert_eq!(follow(&mut splits, &mut tabs, live(&["t1", "t2"])), [SESSION, &t1, &t2]);
    splits.change(SESSION, |layout| layout.split(SESSION, Side::Right, &t2));
    assert_eq!(follow(&mut splits, &mut tabs, live(&["t1", "t2"])), [SESSION, &t1]);
    assert_eq!(splits.of(SESSION).recent().collect::<Vec<_>>(), [t2.as_str(), SESSION]);

    let unread = LiveSessions::default();
    assert_eq!(follow(&mut splits, &mut tabs, unread), [SESSION, &t1]);
    assert!(splits.of(SESSION).is_split());

    assert_eq!(follow(&mut splits, &mut tabs, live(&["t1"])), [SESSION, &t1]);
    assert!(!splits.of(SESSION).is_split());

    splits.change(&t1, |layout| layout.split(&t1, Side::Down, &t3));
    tabs.rename("shop", &t1, Some("server".into()));
    assert_eq!(follow(&mut splits, &mut tabs, live(&["t1", "t3"])), [SESSION, &t1]);
    assert_eq!(follow(&mut splits, &mut tabs, live(&["t3"])), [SESSION, &t3]);
    assert_eq!(tabs.by_project["shop"].entries[1].label(), "server");
    assert_eq!(splits, Splits::default());
}

#[test]
fn a_session_takes_the_place_of_the_terminal_it_was_started_in() {
    let [t1, t2, t3] = ["t1", "t2", "t3"].map(|id| terminal_tab_key("e1", id));
    let s2 = session_tab_key("e1", "s2");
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

    let (mut splits, mut tabs) = (Splits::default(), ProjectTabs::default());
    follow(&mut splits, &mut tabs, live(&all));
    let chosen = tabs.by_project["shop"].entry(&t2).unwrap().clone();
    tabs.activate("shop", chosen, 12);
    let row = follow(&mut splits, &mut tabs, named(live(&all)));
    assert_eq!(row, [SESSION, &t1, &t2, &t3], "vibestd does not list it yet");
    let row = follow(&mut splits, &mut tabs, named(listed(&all)));
    assert_eq!(row, [SESSION, &t1, &s2, &t3]);
    assert_eq!(tabs.by_project["shop"].active_key.as_ref(), Some(&s2));

    let (mut splits, mut tabs) = (Splits::default(), ProjectTabs::default());
    follow(&mut splits, &mut tabs, live(&all));
    splits.change(&t1, |layout| {
        layout.split(&t1, Side::Right, &t2);
        layout.give_name(&t2, Some("review".into()));
    });
    let row = follow(&mut splits, &mut tabs, listed(&all));
    assert_eq!(row, [SESSION, &t1, &t3, &s2], "herdr-core did not name it yet");
    for _ in 0..2 {
        let row = follow(&mut splits, &mut tabs, named(listed(&all)));
        assert_eq!(row, [SESSION, &t1, &t3]);
    }
    let layout = splits.of(&t1);
    assert_eq!(
        places(&layout),
        [(t1.as_str(), [0, 0, 50, 100]), (s2.as_str(), [50, 0, 50, 100])]
    );
    assert_eq!(layout.name(&s2), Some("review"));
    for (zoomed, chosen) in [(&t1, &s2), (&s2, &t1)] {
        splits.change(&t1, |layout| layout.toggle_zoom(zoomed));
        assert_eq!(splits.reveal(chosen), Some(t1.as_str()));
        let layout = splits.of(&t1);
        assert_eq!((layout.focused(), layout.zoomed()), (chosen.as_str(), None));
    }
    assert_eq!(splits.reveal(&t3), None, "it has its tab for itself");

    let row = follow(&mut splits, &mut tabs, named(listed(&["t2", "t3"])));
    assert_eq!(row, [SESSION, &s2, &t3], "the tab goes on as the session");
}

#[test]
fn a_tab_joins_another_one_with_all_its_panes_and_its_name() {
    let [t1, t2, t3] = ["t1", "t2", "t3"].map(|id| terminal_tab_key("e1", id));
    let (mut splits, mut tabs) = (Splits::default(), ProjectTabs::default());
    let all = || live(&["t1", "t2", "t3"]);
    follow(&mut splits, &mut tabs, all());
    splits.change(&t1, |layout| layout.split(&t1, Side::Down, &t2));
    follow(&mut splits, &mut tabs, all());
    tabs.rename("shop", &t1, Some("server".into()));
    let server = tabs.by_project["shop"].entry(&t1).unwrap().clone();

    splits.join(&server, &t1, &t2, Side::Left);
    splits.join(&server, SESSION, &t3, Side::Left);
    assert_eq!(
        follow(&mut splits, &mut tabs, all()),
        [SESSION, &t1, &t3],
        "not beside itself, nor beside nothing"
    );

    splits.join(&server, SESSION, SESSION, Side::Left);
    assert_eq!(follow(&mut splits, &mut tabs, all()), [SESSION, &t3]);
    let layout = splits.of(SESSION);
    let there = [
        (t1.as_str(), [0, 0, 50, 50]),
        (t2.as_str(), [0, 50, 50, 50]),
        (SESSION, [50, 0, 50, 100]),
    ];
    assert_eq!(places(&layout), there);
    assert_eq!((layout.focused(), layout.name(&t1)), (t2.as_str(), Some("server")));
}

#[test]
fn a_session_that_ended_keeps_its_pane_until_it_is_closed() {
    let t1 = terminal_tab_key("e1", "t1");
    let (mut splits, mut tabs) = (Splits::default(), ProjectTabs::default());
    follow(&mut splits, &mut tabs, live(&["t1"]));
    splits.change(SESSION, |layout| layout.split(SESSION, Side::Right, &t1));
    let ended = || LiveSessions {
        sessions: vec![],
        ..live(&["t1"])
    };
    assert_eq!(follow(&mut splits, &mut tabs, ended()), [SESSION]);
    assert!(splits.of(SESSION).is_split());
    splits.change(SESSION, |layout| {
        layout.close(SESSION);
    });
    assert_eq!(
        follow(&mut splits, &mut tabs, ended()),
        [t1.as_str()],
        "the tab goes on as the terminal"
    );
}

#[test]
fn a_pane_names_its_machine_and_its_terminal() {
    let terminal = terminal_tab_key("e1", "mini/t1");
    assert_eq!(
        (environment_of(&terminal), terminal_of(&terminal)),
        (Some("e1"), Some("mini/t1"))
    );
    assert_eq!(session_tab_key("e1", "s1"), SESSION);
    assert_eq!((environment_of(SESSION), terminal_of(SESSION)), (Some("e1"), None));
}

#[test]
fn a_layout_comes_back_from_its_text() {
    let mut layout = three();
    layout.toggle_zoom("b");
    layout.give_name("c", Some("server".into()));
    let text = serde_json::to_string(&layout).unwrap();
    assert_eq!(serde_json::from_str::<SplitLayout>(&text).unwrap(), layout);
}

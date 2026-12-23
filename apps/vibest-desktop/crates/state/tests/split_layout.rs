use vibest_state::split_layout::{Axis, Node, Side, SplitLayout};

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
fn a_border_moves_the_way_of_the_arrow() {
    let mut layout = three();
    layout.resize("a", Side::Right, 0.1);
    assert_eq!(places(&layout)[0], ("a", [0, 0, 60, 100]));
    layout.resize("c", Side::Right, 0.1);
    assert_eq!(places(&layout)[0], ("a", [0, 0, 70, 100]));
    layout.resize("c", Side::Down, 0.2);
    assert_eq!(places(&layout)[2], ("c", [70, 70, 30, 30]));
    layout.resize("a", Side::Down, 0.2);
    assert_eq!(places(&layout)[0], ("a", [0, 0, 70, 100]));
    layout.move_divider(&[1], 0, -1.);
    assert_eq!(places(&layout)[1], ("b", [70, 0, 30, 10]));
}

#[test]
fn a_layout_comes_back_from_its_text() {
    let mut layout = three();
    layout.toggle_zoom("b");
    let text = serde_json::to_string(&layout).unwrap();
    assert_eq!(serde_json::from_str::<SplitLayout>(&text).unwrap(), layout);
}

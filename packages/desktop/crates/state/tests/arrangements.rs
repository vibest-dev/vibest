use vibest_state::arrangements::Arrangements;
use vibest_state::identity::ProjectKey;
use vibest_state::split_layout::Side;

/// The projects on screen beside this one, each with its place in hundredths of the room, and the one in use.
fn shown(arranged: &Arrangements, project: &str) -> String {
    let layout = arranged.layout(&ProjectKey::repository(project), |_| true);
    let places = layout.shown().into_iter().map(|(project, area)| {
        let [x, y, w, h] = [area.x, area.y, area.width, area.height].map(|share| (share * 100.).round());
        format!("{project} {x},{y} {w}x{h}")
    });
    let places: Vec<String> = places.collect();
    format!("{} | in use: {}", places.join(" | "), layout.focused())
}

/// app | web over docs
fn three() -> Arrangements {
    let mut arranged = Arrangements::default();
    arranged.put(
        &ProjectKey::repository("web"),
        &ProjectKey::repository("app"),
        Some(Side::Right),
        0.5,
    );
    arranged.put(
        &ProjectKey::repository("docs"),
        &ProjectKey::repository("web"),
        Some(Side::Down),
        0.5,
    );
    arranged
}

#[test]
fn a_project_is_put_on_a_side_of_another_and_all_of_them_come_back() {
    let arranged = three();
    let all = "app 0,0 50x100 | web 50,0 50x50 | docs 50,50 50x50 | in use:";
    assert_eq!(shown(&arranged, "docs"), format!("{all} docs"));
    // One that is not among them shows alone, and a click on any of them brings them back as they were.
    assert_eq!(shown(&arranged, "shop"), "shop 0,0 100x100 | in use: shop");
    assert_eq!(shown(&arranged, "app"), format!("{all} app"));
}

#[test]
fn a_project_moves_changes_places_or_takes_a_place() {
    let mut arranged = three();
    arranged.put(
        &ProjectKey::repository("app"),
        &ProjectKey::repository("docs"),
        Some(Side::Down),
        0.5,
    );
    let column = "web 0,0 100x50 | docs 0,50 100x25 | app 0,75 100x25 | in use: app";
    assert_eq!(shown(&arranged, "app"), column);
    arranged.put(
        &ProjectKey::repository("app"),
        &ProjectKey::repository("web"),
        None,
        0.5,
    );
    let swapped = "app 0,0 100x50 | docs 0,50 100x25 | web 0,75 100x25 | in use: app";
    assert_eq!(shown(&arranged, "app"), swapped);
    arranged.put(
        &ProjectKey::repository("shop"),
        &ProjectKey::repository("docs"),
        None,
        0.5,
    );
    let replaced = "app 0,0 100x50 | shop 0,50 100x25 | web 0,75 100x25 | in use: shop";
    assert_eq!(shown(&arranged, "shop"), replaced);
    assert_eq!(shown(&arranged, "docs"), "docs 0,0 100x100 | in use: docs");
    // In the place of one that shows alone it shows alone too, and has left the others.
    arranged.put(
        &ProjectKey::repository("web"),
        &ProjectKey::repository("docs"),
        None,
        0.5,
    );
    assert_eq!(shown(&arranged, "web"), "web 0,0 100x100 | in use: web");
    assert_eq!(
        shown(&arranged, "app"),
        "app 0,0 100x50 | shop 0,50 100x50 | in use: app"
    );
}

#[test]
fn a_project_is_in_one_arrangement() {
    let mut arranged = three();
    arranged.put(
        &ProjectKey::repository("web"),
        &ProjectKey::repository("shop"),
        Some(Side::Left),
        0.5,
    );
    assert_eq!(
        shown(&arranged, "web"),
        "web 0,0 50x100 | shop 50,0 50x100 | in use: web"
    );
    assert_eq!(
        shown(&arranged, "app"),
        "app 0,0 50x100 | docs 50,0 50x100 | in use: app"
    );
    arranged.take_out(&ProjectKey::repository("docs"));
    assert_eq!(shown(&arranged, "app"), "app 0,0 100x100 | in use: app");
    assert_eq!(arranged.edge(&ProjectKey::repository("app")), None);
}

#[test]
fn one_that_fills_the_room_gives_way_to_another_that_is_opened() {
    let mut arranged = three();
    arranged.change(
        &ProjectKey::repository("app"),
        |_| true,
        |layout| layout.toggle_zoom(&ProjectKey::repository("app")),
    );
    assert_eq!(shown(&arranged, "app"), "app 0,0 100x100 | in use: app");
    arranged.reveal(&ProjectKey::repository("web"));
    let all = "app 0,0 50x100 | web 50,0 50x50 | docs 50,50 50x50 | in use: web";
    assert_eq!(shown(&arranged, "web"), all);
}

#[test]
fn a_project_that_is_not_listed_is_left_out_until_it_is_back_or_the_others_are_rearranged() {
    let mut arranged = three();
    let is_listed = |project: &ProjectKey| project != &ProjectKey::repository("web");
    let without = |arranged: &Arrangements| {
        let layout = arranged.layout(&ProjectKey::repository("app"), is_listed);
        layout.recent().map(ToString::to_string).collect::<Vec<_>>()
    };
    assert_eq!(without(&arranged), ["app", "docs"]);
    assert_eq!(
        arranged.layout(&ProjectKey::repository("app"), |_| true).panes().len(),
        3
    );
    arranged.change(&ProjectKey::repository("app"), is_listed, |layout| {
        layout.focus(&ProjectKey::repository("app"))
    });
    assert_eq!(
        arranged.layout(&ProjectKey::repository("app"), |_| true).panes().len(),
        2
    );
}

#[test]
fn the_edge_of_the_panel_belongs_to_the_arrangement() {
    let mut arranged = three();
    // Two stand beside each other there, and the third under one of them needs no room.
    assert_eq!(arranged.edge(&ProjectKey::repository("docs")), Some((0.5, 812.)));
    assert_eq!(arranged.edge(&ProjectKey::repository("shop")), None);
    assert!(!arranged.set_share(&ProjectKey::repository("shop"), 0.7));
    assert!(arranged.set_share(&ProjectKey::repository("docs"), 0.7));
    assert_eq!(arranged.edge(&ProjectKey::repository("app")), Some((0.7, 0.)));
    // One more above another leaves the edge where the person put it, one more beside them makes room.
    arranged.put(
        &ProjectKey::repository("shop"),
        &ProjectKey::repository("app"),
        Some(Side::Up),
        0.5,
    );
    assert_eq!(arranged.edge(&ProjectKey::repository("app")), Some((0.7, 0.)));
    arranged.put(
        &ProjectKey::repository("shop"),
        &ProjectKey::repository("app"),
        Some(Side::Left),
        0.5,
    );
    assert_eq!(arranged.edge(&ProjectKey::repository("app")), Some((0.7, 1218.)));
}

#[test]
fn a_project_goes_on_under_another_key() {
    let mut arranged = three();
    arranged.rename(
        &ProjectKey::repository("web"),
        &ProjectKey::repository("github.com/me/web"),
    );
    let renamed = "app 0,0 50x100 | github.com/me/web 50,0 50x50 | docs 50,50 50x50 | in use: app";
    assert_eq!(shown(&arranged, "app"), renamed);
    arranged.rename(&ProjectKey::repository("docs"), &ProjectKey::repository("app"));
    assert_eq!(
        shown(&arranged, "app"),
        "app 0,0 50x100 | github.com/me/web 50,0 50x100 | in use: app"
    );
}

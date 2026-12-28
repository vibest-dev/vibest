use serde_json::json;
use vibest_state::identity::RowId;
use vibest_state::pins::Pins;

fn pinned(rows: &[&RowId]) -> Pins {
    let mut pins = Pins::default();
    rows.iter().for_each(|row| pins.add(row));
    pins
}

#[test]
fn a_new_pin_goes_last_and_only_a_drag_changes_the_order() {
    let [a, b, c] = ["a", "b", "c"].map(|id| RowId::session("here", id));
    let mut pins = pinned(&[&a, &b, &c, &a]);
    assert_eq!(json!(pins), json!([a, b, c]));
    pins.place(&a, &c, true);
    assert_eq!(pins, pinned(&[&b, &c, &a]));
    pins.place(&a, &c, false);
    assert_eq!(pins, pinned(&[&b, &a, &c]));
    pins.place(&c, &b, false);
    assert_eq!(pins, pinned(&[&c, &b, &a]));
    pins.remove(&b);
    assert_eq!(pins, pinned(&[&c, &a]));
}

#[test]
fn a_shell_handed_to_an_agent_keeps_its_pin() {
    let [agent, other] = ["agent", "other"].map(|id| RowId::session("here", id));
    let shell = RowId::terminal("here", "mini/t3");
    let mut pins = pinned(&[&shell, &other]);
    pins.hand_over(&shell, &agent);
    assert_eq!(pins, pinned(&[&agent, &other]));
}

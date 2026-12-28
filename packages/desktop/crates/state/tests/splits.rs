//! One remembered tree per item, even when the same projects stand together more than once.

use serde_json::json;
use vibest_state::identity::RowId;
use vibest_state::split_layout::Side;
use vibest_state::splits::{Item, Splits};

fn row(id: &str) -> RowId {
    RowId::session("here", id)
}

fn join(splits: &mut Splits, new: &RowId, target: &RowId, side: Side) -> Item {
    let source = Item::Row(new.clone());
    let next = splits.propose(&source, target, Some(side), 0.55).unwrap();
    splits.put(source, next)
}

fn leaves(splits: &Splits, at: &RowId) -> Vec<RowId> {
    splits
        .containing(at)
        .unwrap()
        .layout
        .panes()
        .into_iter()
        .map(|(row, _)| row.clone())
        .collect()
}

#[test]
fn each_item_keeps_its_anchor_dividers_and_focus_while_another_is_used() {
    let [a, b, c, d, e] = ["Notebook", "Desktop", "Review", "Notes", "Tests"].map(row);
    let mut splits = Splits::default();
    let first = join(&mut splits, &b, &a, Side::Right);
    join(&mut splits, &c, &b, Side::Down);
    let layout = &mut splits.at(&c).unwrap().layout;
    layout.place_divider(&[], 0, 0.42, 1000.);
    layout.toggle_zoom(&c);
    let second = join(&mut splits, &e, &d, Side::Down);
    assert_ne!(first, second);
    assert_eq!(json!(first), json!({"type":"split","splitId":1}));
    assert_eq!(json!(Item::Row(b.clone())), json!(b));
    let saved = json!(splits);
    let root = &saved[0]["root"];
    assert_eq!(root["type"], "row");
    assert_eq!(root["children"][0]["content"], json!(a));
    let column = &root["children"][1];
    assert_eq!(column["type"], "column");
    assert_eq!(
        column["children"][1],
        json!({"type":"block","size":{"weight":0.5},"content":c})
    );
    assert_eq!(saved[1]["root"]["children"][0]["type"], "column");
    let mut restored: Splits = serde_json::from_value(saved).unwrap();
    assert_eq!(restored, splits);
    assert_eq!(restored.focused(&first), Some(&c));
    assert_eq!(restored.containing(&c).unwrap().anchor, a);
    assert_eq!(restored.detach(&b), Some(c.clone()));
    assert_eq!(leaves(&restored, &a), [a, c.clone()]);
    assert_eq!(restored.separate(1), Some(c));
    assert!(restored.get(1).is_none());
    assert_eq!(restored.focused(&second), Some(&e));
}

#[test]
fn a_whole_split_fits_beside_or_in_place_of_one_leaf() {
    let [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(row);
    let mut splits = Splits::default();
    let first = join(&mut splits, &b, &a, Side::Right);
    join(&mut splits, &c, &b, Side::Down);
    let second = join(&mut splits, &e, &d, Side::Down);
    let incoming = &mut splits.at(&e).unwrap().layout;
    incoming.place_divider(&[], 0, 0.3, 1000.);
    incoming.focus(&d);
    let mut beside = splits.clone();
    let next = beside.propose(&second, &c, Some(Side::Left), 0.5).unwrap();
    assert_eq!(beside.put(second.clone(), next), first);
    assert_eq!(
        leaves(&beside, &a),
        [a.clone(), b.clone(), d.clone(), e.clone(), c.clone()]
    );
    assert_eq!(beside.focused(&first), Some(&d));
    assert_eq!(beside.iter().count(), 1);
    let tree = &beside.containing(&d).unwrap().layout;
    assert_eq!(tree.panes()[2].1.height, 0.15);
    assert_eq!(tree.panes()[4].1.width, 0.25);
    let next = splits.propose(&second, &b, None, 0.5).unwrap();
    assert_eq!(splits.put(second, next), first);
    assert!(splits.containing(&b).is_none());
    assert_eq!(leaves(&splits, &a), [a.clone(), d.clone(), e.clone(), c]);
    assert_eq!(splits.focused(&first), Some(&d));
    assert_eq!(splits.containing(&d).unwrap().anchor, a);
    assert_eq!(splits.iter().count(), 1);
}

#[test]
fn moving_a_pane_then_removing_the_anchor_promotes_the_first_survivor() {
    let [a, b, c] = ["a", "b", "c"].map(row);
    let shell = RowId::terminal("here", "mini/t3");
    let mut splits = Splits::default();
    let item = join(&mut splits, &b, &a, Side::Right);
    join(&mut splits, &shell, &b, Side::Right);
    splits.hand_over(&shell, &c);
    assert_eq!(splits.focused(&item), Some(&c));
    assert!(splits.propose(&item, &b, None, 0.5).is_none());
    let source = Item::Row(c.clone());
    let next = splits.propose(&source, &a, None, 0.5).unwrap();
    splits.put(source, next);
    assert_eq!(leaves(&splits, &b), [c.clone(), b.clone(), a.clone()]);
    join(&mut splits, &b, &c, Side::Up);
    splits.detach(&a);
    assert_eq!(splits.containing(&c).unwrap().anchor, b);
    assert_eq!(splits.detach(&b), Some(c.clone()));
    assert_eq!(splits.item(&c), Item::Row(c));
    assert_eq!(splits.iter().count(), 0);
}

//! What moves in the window.

use std::sync::Arc;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Entity, Pixels, TestAppContext, WindowHandle, px};
use vibest_desktop::live::Snapshot;
use vibest_desktop::model::ask_sections;
use vibest_desktop::store::{PanelMode, Store, ask_key, open_asks};
use vibest_desktop::style::{EDGE, GAP};
use vibest_state::groups::ProjectGroup;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, fixture, frame, groups_of, open_window, snapshot_from, snapshot_of, tab, until};

fn drawn(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &str) -> bool {
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.try_find(id.to_string()).is_some()
    })
    .unwrap()
}

fn show(cx: &mut TestAppContext, store: &Entity<Store>, snapshot: &Snapshot) {
    let snapshot = Arc::new(snapshot.clone());
    store.update(cx, |store, cx| store.set(snapshot, cx));
}

fn open(cx: &mut TestAppContext) -> (WindowHandle<Root>, Entity<Store>) {
    let shown = open_window(cx, snapshot_of("machines"));
    cx.update(|cx| cx.set_reduce_motion(false));
    frame(cx, shown.0);
    shown
}

fn left(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &'static str) -> Pixels {
    cx.update_window(window.into(), |_, window, _| window.find(id).bounds().left())
        .unwrap()
}

fn top(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &'static str) -> Pixels {
    cx.update_window(window.into(), |_, window, _| window.find(id).bounds().top())
        .unwrap()
}

fn frames(cx: &mut TestAppContext, window: WindowHandle<Root>, count: usize) {
    for _ in 0..count {
        frame(cx, window);
    }
}

#[gpui_kit::test]
fn the_card_of_the_panels_tabs_slides_to_the_one_chosen(cx: &mut TestAppContext) {
    let (window, store) = open(cx);
    let show = |cx: &mut TestAppContext, tab| store.update(cx, |store, cx| store.show_tab(tab, cx));
    show(cx, PanelTab::Agents);
    frames(cx, window, 8);
    let (agents, issues) = (left(cx, window, "tab-agents"), left(cx, window, "tab-issues"));
    assert_eq!(left(cx, window, "panel-tab-mark"), agents);

    show(cx, PanelTab::Issues);
    frames(cx, window, 2);
    let between = left(cx, window, "panel-tab-mark");
    assert!(agents < between && between < issues, "{between:?}");
    frames(cx, window, 8);
    assert_eq!(left(cx, window, "panel-tab-mark"), issues);
}

#[gpui_kit::test]
fn the_sidebar_and_the_panel_slide_and_turn_round_on_their_way(cx: &mut TestAppContext) {
    let (window, store) = open(cx);
    let toggle = |cx: &mut TestAppContext| store.update(cx, Store::toggle_sidebar);
    let beside = left(cx, window, "page");

    toggle(cx);
    frames(cx, window, 2);
    let hiding = left(cx, window, "page");
    assert!(px(EDGE) < hiding && hiding < beside, "{hiding:?}");
    toggle(cx);
    frame(cx, window);
    assert!(left(cx, window, "page") > px(EDGE));
    frames(cx, window, 30);
    assert_eq!(left(cx, window, "page"), beside);

    toggle(cx);
    frames(cx, window, 30);
    assert_eq!(left(cx, window, "page"), px(EDGE));

    let edge = left(cx, window, "panel-edge");
    store.update(cx, |store, cx| store.set_panel_mode(PanelMode::Hidden, cx));
    frames(cx, window, 2);
    assert!(left(cx, window, "panel-edge") > edge + px(GAP));
    frames(cx, window, 30);
    cx.update_window(window.into(), |_, window, _| {
        assert!(window.try_find("panel-edge").is_none())
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_panes_beside_one_that_moves_go_with_it_and_leave_no_hole(cx: &mut TestAppContext) {
    let there = snapshot_of("focus");
    let groups = groups_of(&there);
    let (key, top) = groups
        .iter()
        .find_map(|group| Some((&group.key, group.tops.first()?)))
        .unwrap();
    let (window, store) = open_window(cx, there.clone());
    click(cx, window, format!("project-{key}"));
    click(cx, window, tab(top));
    until(cx, window, |window| window.try_find("terminal").is_some());
    cx.update(|cx| cx.set_reduce_motion(false));
    frame(cx, window);
    let screen = |cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, _| window.find("terminal").bounds())
            .unwrap()
    };
    let inset = |cx: &mut TestAppContext| screen(cx).left() - left(cx, window, "page");

    let (beside, from) = (inset(cx), left(cx, window, "panel-edge"));
    let row = left(cx, window, "attention");
    store.update(cx, Store::toggle_sidebar);
    frames(cx, window, 2);
    let between = left(cx, window, "panel-edge");
    assert!((inset(cx) - beside).abs() < px(1.));
    assert_eq!(left(cx, window, "attention"), row, "the page goes over the sidebar");
    frames(cx, window, 30);
    let to = left(cx, window, "panel-edge");
    assert!(to < between && between < from, "{to:?} {between:?} {from:?}");

    store.update(cx, |store, cx| store.set_panel_mode(PanelMode::Hidden, cx));
    frames(cx, window, 30);
    let whole = screen(cx).size.width;
    store.update(cx, |store, cx| store.set_panel_mode(PanelMode::Split, cx));
    frames(cx, window, 2);
    assert_eq!(screen(cx).size.width, whole, "the panel slides over it");
    frames(cx, window, 30);
    assert!(screen(cx).size.width < whole);
}

#[gpui_kit::test]
fn an_agent_comes_and_goes_in_its_place_and_is_there_at_once_after_a_reconnect(cx: &mut TestAppContext) {
    let there = snapshot_of("focus");
    let groups = groups_of(&there);
    let (group, agent, top) = groups
        .iter()
        .find_map(|group| {
            let agent = group.sessions.iter().find(|each| each.session.title == "Reviewer")?;
            let top = group
                .tops
                .iter()
                .find(|top| Some(top.id()) == agent.parent.as_deref())?;
            Some((group, agent, top))
        })
        .unwrap();
    let mut without = Snapshot::clone(&there);
    without.state.sessions.retain(|session| session.id() != agent.id());
    let mut lost = without.clone();
    lost.state.note = "Reconnecting…".into();

    let (window, store) = open_window(cx, there.clone());
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, tab(top));
    click(cx, window, "tab-agents");
    click(cx, window, "agents-finished");
    cx.update(|cx| cx.set_reduce_motion(false));
    frame(cx, window);
    let card = format!("agent-{}", agent.key());
    let drawn = |cx: &mut TestAppContext| drawn(cx, window, &card);
    let show = |cx: &mut TestAppContext, snapshot: &Snapshot| show(cx, &store, snapshot);
    let width = |cx: &mut TestAppContext| {
        cx.update_window(window.into(), |_, window, _| {
            window.find(card.clone()).bounds().size.width
        })
        .unwrap()
    };
    assert!(drawn(cx));
    let stands = width(cx);

    show(cx, &without);
    frames(cx, window, 2);
    assert!(drawn(cx), "it is on its way out");
    frames(cx, window, 5);
    assert!(!drawn(cx));

    show(cx, &there);
    assert!(!drawn(cx), "it has not begun to come in");
    frames(cx, window, 2);
    assert_eq!(width(cx), stands, "it comes in at its full width");
    frames(cx, window, 4);
    assert!(drawn(cx));

    show(cx, &lost);
    assert!(!drawn(cx));
    show(cx, &there);
    assert!(drawn(cx));
}

#[gpui_kit::test]
fn an_answered_request_closes_in_its_place(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("attention");
    let groups = groups_of(&snapshot);
    let asks = open_asks(&snapshot, &groups);
    let first = ask_sections(&asks)[0].asks[0].ask;
    let (row, key) = (
        format!("ask-{}", first.info.attention_id.as_str()),
        ask_key(first.environment_id, first.info),
    );
    let (window, store) = open_window(cx, snapshot.clone());
    click(cx, window, "attention");
    cx.update(|cx| cx.set_reduce_motion(false));
    frame(cx, window);

    store.update(cx, |store, cx| store.answered(key, cx));
    frames(cx, window, 2);
    assert!(drawn(cx, window, &row), "it is on its way out");
    frames(cx, window, 5);
    assert!(!drawn(cx, window, &row));
}

#[gpui_kit::test]
fn a_project_that_is_archived_closes_in_its_place(cx: &mut TestAppContext) {
    let there = snapshot_of("focus");
    let gone = groups_of(&there).pop().unwrap();
    let mut without = Snapshot::clone(&there);
    let of_it = |id: &str| gone.members.iter().any(|member| member.project.id() == id);
    without.state.projects.retain(|project| !of_it(project.id()));
    let (window, store) = open_window(cx, there.clone());
    cx.update(|cx| cx.set_reduce_motion(false));
    let row = format!("project-{}", gone.key);
    assert!(drawn(cx, window, &row));

    show(cx, &store, &without);
    frames(cx, window, 2);
    assert!(drawn(cx, window, &row), "it is on its way out");
    frames(cx, window, 5);
    assert!(!drawn(cx, window, &row));
}

#[gpui_kit::test]
fn a_group_of_issues_folds_and_opens_in_its_place(cx: &mut TestAppContext) {
    let mut focus = fixture("focus");
    let issues = focus["issues"].as_object_mut().unwrap().values_mut().next().unwrap();
    issues[2]["status"] = "backlog".into();
    let project_id = issues[0]["projectId"].as_str().unwrap().to_string();
    let snapshot = snapshot_from(&focus);
    let groups = groups_of(&snapshot);
    let of_it = |group: &&ProjectGroup| group.members[0].project.id() == project_id;
    let group = groups.iter().find(of_it).unwrap();
    let (window, _) = open_window(cx, snapshot);
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, "tab-issues");
    click(cx, window, "issues-view");
    cx.update(|cx| cx.set_reduce_motion(false));
    frame(cx, window);
    let below = |cx: &mut TestAppContext| top(cx, window, "issues-backlog");
    let open = below(cx);

    click(cx, window, "issues-in_progress");
    frames(cx, window, 2);
    let folding = below(cx);
    frames(cx, window, 5);
    let folded = below(cx);
    assert!(folded < folding && folding < open, "{folded:?} {folding:?} {open:?}");

    click(cx, window, "issues-in_progress");
    frames(cx, window, 2);
    let opening = below(cx);
    frames(cx, window, 5);
    assert!(folded < opening && opening < open, "{folded:?} {opening:?} {open:?}");
    assert_eq!(below(cx), open);
}

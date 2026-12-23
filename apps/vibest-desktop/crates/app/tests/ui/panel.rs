//! The panel and its pages.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{App, AppContext as _, Entity, TestAppContext, WindowHandle};
use serde_json::json;
use vibest_desktop::store::Store;
use vibest_state::groups::group_agents;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, frame, groups_of, no_start, open_on, open_window, press, snapshot_of, tab, until, with_screens};

const DEFAULT: [PanelTab; 3] = [PanelTab::Overview, PanelTab::Agents, PanelTab::Issues];

fn open_tabs(store: &Entity<Store>, cx: &App) -> Vec<PanelTab> {
    store.read(cx).panel().open.clone()
}

/// Opens Notes, the first tab the menu offers, from the keyboard.
fn add_notes(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    click(cx, window, "panel-add");
    frame(cx, window);
    press(cx, window, "down");
    press(cx, window, "enter");
    frame(cx, window);
}

#[gpui_kit::test]
fn a_tab_opens_from_the_menu_and_closes_and_each_project_keeps_its_own(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let [first, second] = [0, 1].map(|at| groups_of(&snapshot)[at].key.clone());
    let vibestd = with_screens(&snapshot);
    vibestd.data().answers.insert(NOTES.into(), json!("# Plan"));
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    add_notes(cx, window);
    let with_notes = [&DEFAULT[..], &[PanelTab::Notes]].concat();
    cx.read(|cx| assert_eq!(open_tabs(&store, cx), with_notes));
    click(cx, window, format!("project-{second}"));
    cx.read(|cx| assert_eq!(open_tabs(&store, cx), DEFAULT));
    click(cx, window, format!("project-{first}"));
    cx.read(|cx| assert!(store.read(cx).shows(PanelTab::Notes)));
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.hover("tab-notes", cx);
        window.render_frame(cx);
        window.click("tab-notes-close", cx);
        window.render_frame(cx);
        assert!(window.try_find("tab-notes").is_none());
        assert_eq!(open_tabs(&store, cx), DEFAULT);
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_dragged_tab_takes_the_place_of_the_one_under_the_pointer(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        let [agents, issues] = ["tab-agents", "tab-issues"].map(|tab| window.find(tab).bounds().center());
        window.drag(issues, agents, cx);
        window.render_frame(cx);
        assert_eq!(
            open_tabs(&store, cx),
            [PanelTab::Overview, PanelTab::Issues, PanelTab::Agents]
        );
        assert!(window.find("tab-issues").bounds().left() < window.find("tab-agents").bounds().left());
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_keyboard_chooses_a_tab_and_closes_the_one_shown(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    click(cx, window, "tab-agents");
    frame(cx, window);
    press(cx, window, "right");
    press(cx, window, "enter");
    frame(cx, window);
    cx.read(|cx| assert!(store.read(cx).shows(PanelTab::Issues)));
    press(cx, window, "cmd-w");
    frame(cx, window);
    cx.read(|cx| assert_eq!(open_tabs(&store, cx), DEFAULT[..2]));
}

const NOTES: &str = "GET /api/fs/read";

#[gpui_kit::test]
fn notes_shows_the_projects_notes_or_that_there_are_none(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    vibestd.data().answers.insert(NOTES.into(), json!("# Plan"));
    let (window, _) = open_on(cx, &vibestd, snapshot, no_start());
    add_notes(cx, window);
    until(cx, window, |window| window.try_find("notes").is_some());
    let none = json!({ "_tag": "FileNotFound", "message": "no such file" });
    vibestd.data().answers.insert(NOTES.into(), none);
    click(cx, window, "tab-agents");
    click(cx, window, "tab-notes");
    until(cx, window, |window| window.try_find("notes").is_none());
}

#[gpui_kit::test]
fn the_issues_tab_shows_the_board_and_switches_to_the_list(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let key = groups_of(&snapshot)[0].key.clone();
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{key}"), cx);
        window.click("tab-issues", cx);
        window.render_frame(cx);
        assert!(window.try_find("issues-view").is_some());
        window.click("issues-view", cx);
        window.render_frame(cx);
        assert!(window.try_find("issues-view").is_some());
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_overview_leads_to_agents_and_issues(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        for (jump, to) in [
            ("overview-agents", PanelTab::Agents),
            ("overview-issues", PanelTab::Issues),
        ] {
            window.render_frame(cx);
            window.click("tab-overview", cx);
            window.render_frame(cx);
            window.click(jump, cx);
            assert!(store.read(cx).shows(to));
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn agents_lists_those_under_the_open_conversation(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("tab-agents", cx);
        for top in &group.tops {
            window.render_frame(cx);
            window.click(tab(top), cx);
            window.render_frame(cx);
            let under = group_agents(&group, top);
            assert!(!under.is_empty());
            for session in &group.sessions {
                let shown = window.try_find(format!("agent-{}", session.key())).is_some();
                assert_eq!(shown, under.contains(session), "{}", session.key());
            }
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_panel_in_full_screen_leads_back_to_the_conversation(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let session = tab(&groups_of(&snapshot)[0].tops[0]);
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        let mut after = |id: &'static str| {
            window.render_frame(cx);
            window.click(id, cx);
            window.render_frame(cx);
            let shown = |id: &str| window.try_find(id.to_string()).is_some();
            (shown(&session), shown("tab-chat"), shown("tab-agents"))
        };
        assert_eq!(after("panel-full"), (false, true, true));
        assert_eq!(after("tab-chat"), (true, true, true));
        assert_eq!(after("tab-agents"), (false, true, true));
        assert_eq!(after("panel-restore"), (true, false, true));
        assert_eq!(after("hide-panel"), (true, false, false));
        assert_eq!(after("show-panel"), (true, false, true));
        assert!(store.read(cx).shows(PanelTab::Agents));
    })
    .unwrap();
}

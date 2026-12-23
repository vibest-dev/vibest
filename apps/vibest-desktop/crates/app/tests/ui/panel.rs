//! The panel and its pages.

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use vibest_state::groups::group_agents;
use vibest_state::panel_tabs::PanelTab;

use crate::{groups_of, open_window, snapshot_of, tab};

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
        assert_eq!(after("panel-full"), (true, false, true));
        assert_eq!(after("hide-panel"), (true, false, false));
        assert_eq!(after("show-panel"), (true, false, true));
        assert!(store.read(cx).shows(PanelTab::Agents));
    })
    .unwrap();
}

//! The sidebar.

use std::sync::Arc;

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use vibest_api::types::EnvironmentInfoStatus;
use vibest_desktop::live::Snapshot;
use vibest_desktop::store::Page;
use vibest_state::panel_tabs::PanelTab;

use crate::{groups_of, open_window, snapshot_of};

#[gpui_kit::test]
fn the_sidebar_opens_a_project_merged_across_machines_and_its_tabs(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let merged = groups
        .iter()
        .find(|g| g.members.len() > 1)
        .expect("a project on two machines");
    let key = merged.key.clone();
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{key}"), cx);
        assert_eq!(store.read(cx).page(), &Page::Project(key));
        assert!(store.read(cx).shows(PanelTab::Overview));
        for (tab, page) in [("tab-agents", PanelTab::Agents), ("tab-issues", PanelTab::Issues)] {
            window.click(tab, cx);
            assert!(store.read(cx).shows(page));
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_machine_that_needs_a_login_offers_the_command(cx: &mut TestAppContext) {
    let mut snapshot = Snapshot::clone(&snapshot_of("machines"));
    let machine = &mut snapshot.state.environments[0];
    machine.status = EnvironmentInfoStatus::NeedsLogin;
    let copy = format!("machine-login-copy-{}", machine.environment_id.as_str());
    let login = format!("vibest environment login {}", machine.name.as_str());
    let (window, _) = open_window(cx, Arc::new(snapshot));
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(copy, cx);
        assert_eq!(cx.read_from_clipboard().and_then(|item| item.text()), Some(login));
    })
    .unwrap();
}

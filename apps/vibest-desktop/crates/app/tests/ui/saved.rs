//! What the window shows again after a restart.

use std::time::Duration;

use gpui_kit::{AppContext, TestAppContext};
use vibest_desktop::exec::{Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::saved;
use vibest_desktop::store::{Page, Store};
use vibest_desktop::ui::live_terminal::Cores;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, groups_of, open_window, press, snapshot_of, tab};

#[gpui_kit::test]
fn the_window_comes_back_as_it_was(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let folder = std::env::temp_dir().join(format!("vibest-saved-{}", std::process::id()));
    let file = folder.join("state.json");
    let (window, store) = open_window(cx, snapshot.clone());
    cx.update_window(window.into(), |_, window, cx| {
        saved::keep(&store, file.clone(), window, cx)
    })
    .unwrap();
    click(cx, window, tab(&group.tops[1]));
    click(cx, window, "tab-issues");
    press(cx, window, "cmd-b");
    store.update(cx, |store, cx| store.keep("folds", ["a"], cx));
    cx.executor().advance_clock(Duration::from_secs(1));
    cx.run_until_parked();

    let again = cx.new(|_| {
        let (cores, exec) = (Cores::new(|_| None), Exec::fake(|_| Output::default()));
        let mut store = Store::new(snapshot, FakeVibestd::default().client(), cores, exec);
        store.restore(saved::read(&file));
        store
    });
    again.read_with(cx, |store, _| {
        assert_eq!(store.page(), &Page::Project(group.key.clone()));
        let shown = store.tab().map(|shown| format!("tab-{}", shown.key()));
        assert_eq!(shown, Some(tab(&group.tops[1])));
        assert!(store.shows(PanelTab::Issues));
        assert!(!store.sidebar_open());
        assert_eq!(store.kept::<Vec<String>>("folds"), Some(vec!["a".into()]));
    });
    std::fs::remove_dir_all(folder).unwrap();
}

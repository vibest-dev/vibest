//! A window nobody sees: the pages of the panel read nothing until it is shown again.

use std::sync::atomic::Ordering;
use std::time::Duration;

use gpui_kit::TestAppContext;
use vibest_desktop::exec::Output;
use vibest_state::panel_tabs::PanelTab;

use crate::{counted, fixture, frame, no_start, open_with, snapshot_from, until, with_screens};

#[gpui_kit::test]
fn a_hidden_window_reads_nothing(cx: &mut TestAppContext) {
    // A project on GitHub, for the pull requests.
    let state = fixture("focus").to_string().replace("\"h/", "\"github.com/h/");
    let snapshot = snapshot_from(&serde_json::from_str(&state).unwrap());
    let vibestd = with_screens(&snapshot);
    let (exec, ran) = counted(|_| Output::default(), |_| true);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), exec);
    let commands = || ran.load(Ordering::Relaxed);
    for tab in [PanelTab::Files, PanelTab::Changes, PanelTab::Prs] {
        frame(cx, window);
        let before = commands();
        store.update(cx, |store, cx| store.show_tab(tab, cx));
        until(cx, window, |_| commands() > before);

        store.update(cx, |store, cx| store.set_visible(false, cx));
        frame(cx, window);
        let before = commands();
        for _ in 0..3 {
            cx.executor().advance_clock(Duration::from_secs(61));
            frame(cx, window);
        }
        assert_eq!(commands(), before, "{tab:?}");

        store.update(cx, |store, cx| store.set_visible(true, cx));
        frame(cx, window);
        cx.executor().advance_clock(Duration::from_secs(61));
        until(cx, window, |_| commands() > before);
    }
}

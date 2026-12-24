//! A look at a session without leaving the page.

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use vibest_desktop::ui::overlay::peek;
use vibest_state::project_tabs::session_tab_key;

use crate::{click, groups_of, no_start, open_on, read_of, snapshot_of, tab, until, with_screens};

#[gpui_kit::test]
fn a_session_shows_over_the_page_and_opens_as_a_tab(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let agent = group.sessions.iter().find(|s| s.parent.is_some()).unwrap();
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    let shown = |cx: &TestAppContext| store.read_with(cx, |store, _| format!("tab-{}", store.tab().unwrap().key()));
    let before = shown(cx);
    let buttons = [
        ("peek-close", before.clone()),
        ("peek-keep-right", before),
        ("peek-open", tab(agent)),
    ];
    for (button, after) in buttons {
        cx.update_window(window.into(), |_, window, cx| {
            let open = peek::OPEN.unwrap();
            open(store.clone(), agent.environment_id(), agent.id(), window, cx);
        })
        .unwrap();
        until(cx, window, |window| window.try_find(button).is_some());
        assert!(
            !vibestd.asked(&read_of(agent)).is_empty(),
            "it reads the session's screen"
        );
        click(cx, window, button);
        until(cx, window, |window| window.try_find(button).is_none());
        assert_eq!(shown(cx), after);
        let key = session_tab_key(agent.environment_id(), agent.id());
        store.update(cx, |store, cx| {
            let kept = store.shown_layout().is_some_and(|layout| layout.focused() == key);
            assert_eq!(kept, button != "peek-close");
            if kept {
                store.send_back(&key, cx);
            }
        });
    }
}

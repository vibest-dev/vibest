//! What a pane of a split tab offers beside its terminal, and an agent that starts in one.

use gpui_kit::AppContext as _;
use gpui_kit::TestAppContext;
use gpui_kit::test::TestWindowExt;
use serde_json::json;
use vibest_desktop::keys::{self, Keys};
use vibest_desktop::ui::live_terminal::Cores;
use vibest_state::project_tabs::{session_tab_key, terminal_tab_key};
use vibest_state::terminal_tabs::{labels, pin};

use crate::palette::find;
use crate::terminals::{
    STARTED, asked, bounds, channel_of, default_core, once_started, shell, socket_of, types, types_into, until_store,
};
use crate::{click, frame, groups_of, no_start, open_on_core, press, snapshot_of, tab, until, with_screens};

const LAUNCH: &str = "POST /api/session/launch";

#[gpui_kit::test]
fn an_agent_starts_beside_the_pane_with_the_keyboard(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (project, main) = (group.members[0].project.id(), &group.tops[0]);
    let vibestd = with_screens(&once_started(project, "t70"));
    let launched = json!({
        "sessionId": STARTED, "projectId": project, "runtime": "hc", "terminal": { "address": "t70" },
        "location": "t70", "attach": null,
    });
    vibestd.data().answers.insert(LAUNCH.into(), launched);
    let (calls, core) = default_core("with-agent", vec![]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("with-agent")));
    let (window, store) = open_on_core(cx, &vibestd, snapshot, no_start(), here);
    until(cx, window, |_| channel_of(&calls, "t1").is_some());
    let core = core.recv().unwrap();
    types_into(cx, window, &core, "a", channel_of(&calls, "t1").unwrap());
    let person = [
        ("cmd-alt-d", "pane.split-right-with"),
        ("cmd-alt-l", "pane.resize:left"),
    ];
    let person = Keys::from(person.map(|(key, name)| (key.to_string(), name.into())));
    cx.update(|cx| keys::install(&person, cx));

    find(cx, window, "cmd-alt-d", "pi");
    until(cx, window, |_| !vibestd.asked(LAUNCH).is_empty());
    store.update(cx, |store, cx| store.set(once_started(project, "t70"), cx));
    let agent = session_tab_key(main.environment_id(), STARTED);
    until_store(cx, window, &store, |store| {
        store.splits().tab_of(&agent) == Some(&session_tab_key(main.environment_id(), main.id()))
    });
    store.read_with(cx, |store, _| {
        assert_eq!(format!("tab-{}", store.tab().unwrap().key()), tab(main));
        assert!(!store.tabs(&group.key).iter().any(|tab| tab.key() == agent));
    });
    until(cx, window, |_| channel_of(&calls, "t70").is_some());
    types_into(cx, window, &core, "b", channel_of(&calls, "t70").unwrap());

    let before = bounds(cx, window, &format!("pane-{agent}"));
    press(cx, window, "cmd-alt-l");
    assert!(bounds(cx, window, &format!("pane-{agent}")).left() < before.left());
}

#[gpui_kit::test]
fn the_line_over_a_pane_names_pins_and_closes_it(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let home = &group.members[0];
    let (calls, core) = default_core("line", vec![shell("t80", &labels(home.project.id()))]);
    let here = Cores::new(|name| (name == "HC_SOCKET").then(|| socket_of("line")));
    let (window, store) = open_on_core(cx, &with_screens(&snapshot), snapshot, no_start(), here);
    let [first, second] = ["t80", "t90"].map(|id| terminal_tab_key(&home.place.environment_id, id));
    until(cx, window, |window| window.try_find(format!("tab-{first}")).is_some());
    store.update(cx, |store, cx| store.select_tab(&group.key, &first, cx));
    until(cx, window, |_| channel_of(&calls, "t80").is_some());
    let core = core.recv().unwrap();
    types_into(cx, window, &core, "a", channel_of(&calls, "t80").unwrap());
    press(cx, window, "cmd-d");
    until(cx, window, |_| channel_of(&calls, "t90").is_some());

    let choose = |cx: &mut TestAppContext, row: &str| {
        let line = format!("pane-head-{first}");
        frame(cx, window);
        cx.update_window(window.into(), |_, window, cx| window.right_click(line, cx))
            .unwrap();
        frame(cx, window);
        click(cx, window, format!("tab-menu-{row}"));
        frame(cx, window);
    };
    choose(cx, "rename-pane");
    cx.update_window(window.into(), |_, window, cx| window.input("server", cx))
        .unwrap();
    press(cx, window, "enter");
    until(cx, window, |window| window.try_find("ok").is_none());
    store.read_with(cx, |store, _| {
        let layout = store.shown_layout().unwrap();
        assert_eq!(layout.focused(), first);
        assert_eq!(store.pane_title(&layout, &first), "server");
    });
    types(cx, window, &core, "s", channel_of(&calls, "t80").unwrap());
    choose(cx, "pin");
    until_store(cx, window, &store, |store| store.pinned(&first) == Some(true));
    let pinned = json!({ "terminal": "t80", "labels": pin(true) });
    assert_eq!(asked(&calls, "terminal.label"), [pinned]);

    // The buttons of a pane without the keyboard show under the pointer.
    cx.update_window(window.into(), |_, window, cx| {
        window.hover(format!("pane-head-{second}"), cx);
    })
    .unwrap();
    click(cx, window, format!("pane-close-{second}"));
    until(cx, window, |window| {
        window.try_find(format!("pane-head-{first}")).is_none()
    });
    assert_eq!(asked(&calls, "terminal.kill"), [json!({ "terminal": "t90" })]);
}

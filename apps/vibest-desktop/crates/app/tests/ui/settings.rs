//! The settings and what they change, and the alerts.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use gpui_kit::base::Root;
use gpui_kit::component::WindowExt;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext, WindowHandle};
use vibest_api::types::SessionNeeds;
use vibest_desktop::alerts::{News, news};
use vibest_desktop::keys::{self, TERMINAL};
use vibest_desktop::live::Snapshot;
use vibest_desktop::settings::{self, Settings, files};
use vibest_desktop::style;
use vibest_desktop::theme::Rgba;
use vibest_state::model::AgentStatus;

use crate::{click, frame, groups_of, open_window, press, snapshot_of};

fn folder(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("vibest-{name}-{}", std::process::id()))
}

/// Reads the files as the next start of the app does.
fn start(folder: &Path, cx: &mut TestAppContext) {
    // Another thread tells that a file changed.
    cx.executor().allow_parking();
    cx.update(|cx| {
        gpui_kit::init(cx);
        cx.set_global(Settings::default());
        files::start(Some(folder.to_path_buf()), cx);
    });
}

/// Opens a page of the settings.
pub fn show_page(cx: &mut TestAppContext, window: WindowHandle<Root>, name: &str) {
    click(cx, window, "settings");
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        let pages = window.find_all("sidebar-item");
        let page = pages.iter().find(|page| page.label() == Some(name)).unwrap();
        let at = page.bounds().center();
        window.drag(at, at, cx);
    })
    .unwrap();
    frame(cx, window);
}

#[gpui_kit::test]
fn a_changed_setting_and_key_are_there_after_a_restart(cx: &mut TestAppContext) {
    let folder = folder("settings");
    start(&folder, cx);
    cx.update(|cx| {
        settings::change(cx, |settings| {
            settings.zoom = 1.3;
            settings.interface_font = "Helvetica".into();
        });
        files::give_key("cmd-e", "sidebar.toggle", cx);
        files::give_key("cmd-b", TERMINAL, cx);
    });
    let written = std::fs::read_to_string(folder.join("keys.json")).unwrap();
    assert_eq!(
        written,
        "{\n  \"cmd-b\": \"terminal\",\n  \"cmd-e\": \"sidebar.toggle\"\n}\n"
    );
    start(&folder, cx);
    cx.update(|cx| {
        assert_eq!(settings::get(cx).interface_font, "Helvetica");
        assert_eq!(style::look(cx).zoom, 1.3);
        assert_eq!(keys::bound(cx)["cmd-e"], "sidebar.toggle");
        // The usual key again is no change.
        files::give_key("cmd-b", "sidebar.toggle", cx);
        files::give_key("cmd-e", TERMINAL, cx);
    });
    assert_eq!(std::fs::read_to_string(folder.join("keys.json")).unwrap(), "{}\n");
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn a_file_changed_by_an_editor_is_read_again(cx: &mut TestAppContext) {
    let folder = folder("edited");
    start(&folder, cx);
    // It waits for a change from here on.
    cx.run_until_parked();
    let deadline = Instant::now() + Duration::from_secs(10);
    while cx.update(|cx| style::look(cx).zoom) != 1.3 {
        assert!(Instant::now() < deadline, "nobody read the file again");
        std::fs::write(folder.join("settings.json"), r#"{ "zoom": 1.3 }"#).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        cx.run_until_parked();
    }
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn a_theme_file_and_single_colours_change_the_palette(cx: &mut TestAppContext) {
    let folder = folder("theme");
    std::fs::create_dir_all(folder.join("themes")).unwrap();
    let theme = r##"{ "background": "#101010", "colors": { "muted": "#80808080" } }"##;
    std::fs::write(folder.join("themes/mine.json"), theme).unwrap();
    let chosen = r##"{ "colorMode": "dark", "theme": "mine", "colors": { "border": "#ff0000" } }"##;
    std::fs::write(folder.join("settings.json"), chosen).unwrap();
    start(&folder, cx);
    cx.update(|cx| {
        assert_eq!(files::mistakes(cx), [""; 0]);
        let p = style::palette(cx);
        assert_eq!(
            (p.background, p.muted, p.border),
            (Rgba(0x101010ff), Rgba(0x80808080), Rgba(0xff0000ff))
        );
        assert_eq!(p.foreground, vibest_desktop::theme::DARK.foreground);
        assert!(files::themes(cx).contains(&"mine".to_string()));
    });
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn a_file_with_a_mistake_is_left_as_it_is(cx: &mut TestAppContext) {
    let folder = folder("mistake");
    std::fs::create_dir_all(&folder).unwrap();
    let file = folder.join("settings.json");
    std::fs::write(&file, r#"{ "zom": 2 }"#).unwrap();
    start(&folder, cx);
    cx.update(|cx| {
        assert!(files::mistakes(cx)[0].starts_with("settings.json: unknown field"));
        settings::change(cx, |settings| settings.zoom = 2.);
        assert_eq!(style::look(cx).zoom, 2.);
    });
    assert_eq!(std::fs::read_to_string(&file).unwrap(), r#"{ "zom": 2 }"#);
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn the_zoom_keys_change_the_size_of_everything(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    cx.update(|cx| files::start(None, cx));
    for (key, zoom) in [("cmd-=", 1.1), ("cmd-=", 1.2), ("cmd--", 1.1), ("cmd-0", 1.)] {
        press(cx, window, key);
        frame(cx, window);
        let drawn = cx
            .update_window(window.into(), |_, window, _| style::zoom(window))
            .unwrap();
        assert!((drawn - zoom).abs() < 0.001, "{key}: {drawn}");
    }
}

#[gpui_kit::test]
fn a_command_gets_the_keys_that_are_pressed(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    let has = |key: &str, cx: &mut TestAppContext| cx.update(|cx| keys::bound(cx).get(key).cloned());
    show_page(cx, window, "Keyboard");
    click(cx, window, "add-key-session.new");
    press(cx, window, "cmd-e");
    assert_eq!(has("cmd-e", cx).as_deref(), Some("session.new"));

    // The sidebar has this one, so the person is asked.
    click(cx, window, "add-key-session.new");
    press(cx, window, "cmd-b");
    frame(cx, window);
    assert_eq!(has("cmd-b", cx).as_deref(), Some("sidebar.toggle"));
    click(cx, window, "ok");
    assert_eq!(has("cmd-b", cx).as_deref(), Some("session.new"));

    frame(cx, window);
    click(cx, window, "drop-key-cmd-e");
    assert_eq!(has("cmd-e", cx), None);
}

#[gpui_kit::test]
fn an_agent_that_finishes_elsewhere_is_told_and_opened(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let groups = groups_of(&snapshot);
    let there = groups[1..].iter().find(|group| !group.tops.is_empty()).unwrap();
    let agent = &there.tops[0];
    let with = |needs| {
        let mut snapshot = Arc::unwrap_or_clone(snapshot.clone());
        let mut sessions = snapshot.state.sessions.iter_mut();
        let session = sessions.find(|session| session.key() == agent.key()).unwrap();
        session.session.needs = Some(needs);
        session.status = AgentStatus::Idle;
        Arc::new(snapshot)
    };
    let working = with(None);
    let finished = with(Some(SessionNeeds::Look));
    let key = agent.key();
    let told = |before: &Snapshot, after: &Snapshot, looking| {
        let news = news(&before.state, &after.state, looking);
        news.first().map(|(news, _)| *news)
    };
    let asks = with(Some(SessionNeeds::Answer));
    assert_eq!(told(&working, &asks, None), Some(News::NeedsYou));
    assert_eq!(told(&working, &asks, Some(&key)), None);
    assert_eq!(told(&asks, &working, None), None);
    assert_eq!(told(&working, &finished, Some(&key)), None);

    let (window, store) = open_window(cx, working);
    cx.update(|cx| settings::change(cx, |settings| settings.sounds = false));
    store.update(cx, |store, cx| store.set(finished, cx));
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| {
        assert_eq!(window.notifications(cx).len(), 1);
    })
    .unwrap();
    // It comes sliding in.
    cx.executor().advance_clock(Duration::from_secs(1));
    click(cx, window, "notification");
    store.read_with(cx, |store, _| {
        assert_eq!(store.session().map(|session| session.key()), Some(key));
    });
}

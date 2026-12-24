//! The settings and what they change, and the alerts.

use std::fs::Permissions;
use std::os::unix::fs::PermissionsExt as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use gpui_kit::base::Root;
use gpui_kit::component::WindowExt;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{App, AppContext as _, TestAppContext, WindowHandle};
use serde_json::json;
use vibest_api::types::SessionNeeds;
use vibest_desktop::alerts::{News, news};
use vibest_desktop::keys::{self, TERMINAL};
use vibest_desktop::live::Snapshot;
use vibest_desktop::settings::{self, Settings, files};
use vibest_desktop::store::PanelMode;
use vibest_desktop::style;
use vibest_desktop::theme::Rgba;
use vibest_state::model::AgentStatus;
use vibest_state::project_tabs::session_tab_key;

use crate::{click, frame, groups_of, no_start, open_on, open_window, press, snapshot_of, with_screens};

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

/// The name of the command that has the key.
fn bound(key: &str, cx: &App) -> Option<String> {
    let command = keys::bound(cx).get(key)?.as_str()?;
    Some(command.into())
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
fn the_themes_that_come_with_the_app_can_be_used(cx: &mut TestAppContext) {
    let folder = folder("bundled");
    std::fs::create_dir_all(&folder).unwrap();
    for theme in ["ink", "moss", "atom-one-dark"] {
        let chosen = json!({ "colorMode": "dark", "theme": theme }).to_string();
        std::fs::write(folder.join("settings.json"), chosen).unwrap();
        start(&folder, cx);
        cx.update(|cx| {
            assert_eq!(files::mistakes(cx), [""; 0], "{theme}");
            assert_ne!(style::palette(cx).background, vibest_desktop::theme::DARK.background);
            assert!(files::themes_like_this(cx).contains(&theme.to_string()));
        });
    }
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn a_file_with_a_mistake_is_left_as_it_is(cx: &mut TestAppContext) {
    let folder = folder("mistake");
    std::fs::create_dir_all(&folder).unwrap();
    let file = folder.join("settings.json");
    for (text, why) in [
        (r#"{ "zom": 2 }"#, "unknown field"),
        (r##"{ "colors": { "bordr": "#ff0000" } }"##, "colors: unknown field"),
        (r#"{ "colors": { "border": "red" } }"#, "colors: red is not"),
    ] {
        std::fs::write(&file, text).unwrap();
        start(&folder, cx);
        cx.update(|cx| {
            let said = files::mistakes(cx);
            assert!(said[0].starts_with(&format!("settings.json: {why}")), "{said:?}");
            settings::change(cx, |settings| settings.zoom = 2.);
            assert_eq!(style::look(cx).zoom, 2.);
        });
        assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
    }
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn the_keys_stay_when_their_file_has_a_mistake(cx: &mut TestAppContext) {
    let folder = folder("keys");
    std::fs::create_dir_all(&folder).unwrap();
    let file = folder.join("keys.json");
    let (wrong, right) = (r#"{ "cmd-e" "sidebar.toggle" }"#, r#"{ "cmd-e": "sidebar.toggle" }"#);
    std::fs::write(&file, wrong).unwrap();
    start(&folder, cx);
    let has = |key: &str, cx: &mut TestAppContext| cx.update(|cx| bound(key, cx));
    let mistakes = |cx: &mut TestAppContext| cx.update(|cx| files::mistakes(cx));
    assert_eq!(has("cmd-t", cx).as_deref(), Some("session.new"));
    assert_eq!(has("cmd-,", cx).as_deref(), Some("settings.open"));
    assert!(mistakes(cx)[0].starts_with("keys.json: "));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), wrong);

    // It waits for a change from here on.
    cx.run_until_parked();
    for (text, mistaken) in [(right, false), (wrong, true)] {
        let deadline = Instant::now() + Duration::from_secs(10);
        while mistakes(cx).is_empty() == mistaken {
            assert!(Instant::now() < deadline, "nobody read the file again");
            std::fs::write(&file, text).unwrap();
            std::thread::sleep(Duration::from_millis(50));
            cx.run_until_parked();
        }
        assert_eq!(has("cmd-e", cx).as_deref(), Some("sidebar.toggle"));
    }
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn the_usual_keys_come_back_and_the_persons_are_kept_aside_each_time(cx: &mut TestAppContext) {
    let folder = folder("reset");
    std::fs::create_dir_all(&folder).unwrap();
    let own = r#"{ "cmd-e": "sidebar.toggle", "cmd-b" }"#;
    std::fs::write(folder.join("keys.json"), own).unwrap();
    start(&folder, cx);
    cx.update(|cx| {
        assert!(!files::mistakes(cx).is_empty());
        let said = files::reset_keys(cx).unwrap();
        assert_eq!(said, "The usual keys are back. Yours are in keys.old.json.");
        assert!(files::mistakes(cx).is_empty());
        assert_eq!(bound("cmd-b", cx).as_deref(), Some("sidebar.toggle"));
        assert_eq!(bound("cmd-e", cx), None);
    });
    assert!(!folder.join("keys.json").exists());
    // They try one key and go back again.
    let said = cx.update(|cx| {
        files::give_key("cmd-e", "sidebar.toggle", cx);
        files::reset_keys(cx).unwrap()
    });
    assert_eq!(said, "The usual keys are back. Yours are in keys.old-2.json.");
    let kept = |file: &str| std::fs::read_to_string(folder.join(file)).unwrap();
    assert_eq!(kept("keys.old.json"), own);
    assert!(kept("keys.old-2.json").contains("cmd-e"));
    std::fs::remove_dir_all(folder).unwrap();
}

#[gpui_kit::test]
fn keys_that_cannot_be_kept_aside_stay_in_use(cx: &mut TestAppContext) {
    let folder = folder("locked");
    std::fs::create_dir_all(&folder).unwrap();
    let own = r#"{ "cmd-e": "sidebar.toggle", "cmd-b": "no.such" }"#;
    std::fs::write(folder.join("keys.json"), own).unwrap();
    start(&folder, cx);
    let allow = |mode| std::fs::set_permissions(&folder, Permissions::from_mode(mode)).unwrap();
    allow(0o500);
    cx.update(|cx| {
        assert!(files::reset_keys(cx).is_err());
        assert_eq!(bound("cmd-e", cx).as_deref(), Some("sidebar.toggle"));
        assert!(!files::mistakes(cx).is_empty(), "the file is still wrong");
    });
    allow(0o700);
    assert_eq!(std::fs::read_to_string(folder.join("keys.json")).unwrap(), own);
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
    let has = |key: &str, cx: &mut TestAppContext| cx.update(|cx| bound(key, cx));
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
    let pane = session_tab_key(agent.environment_id(), agent.id());
    let told = |before: &Snapshot, after: &Snapshot, looking: &[&str]| {
        let news = news(&before.state, &after.state, looking);
        news.first().map(|(news, _)| *news)
    };
    let asks = with(Some(SessionNeeds::Answer));
    assert_eq!(told(&working, &asks, &[]), Some(News::NeedsYou));
    assert_eq!(told(&working, &asks, &[pane.as_str()]), None);
    assert_eq!(told(&asks, &working, &[]), None);
    assert_eq!(told(&working, &finished, &[pane.as_str()]), None);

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

#[gpui_kit::test]
fn an_agent_behind_the_panel_is_told_and_not_seen(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_on(cx, &vibestd, snapshot.clone(), no_start());
    let agent = store.read_with(cx, |store, _| store.session().unwrap().clone());
    let seen = format!("POST /api/session/{}/mark-seen", agent.id());
    let done = json!({ "sessionId": agent.id() });
    vibestd.data().answers.insert(seen.clone(), done);
    cx.update_window(window.into(), |_, window, _| window.activate_window())
        .unwrap();
    cx.update(|cx| settings::change(cx, |settings| settings.sounds = false));
    let turn = |mode: PanelMode, cx: &mut TestAppContext| {
        for needs in [None, Some(SessionNeeds::Look)] {
            let mut snapshot = Snapshot::clone(&snapshot);
            let mut sessions = snapshot.state.sessions.iter_mut();
            let session = sessions.find(|session| session.key() == agent.key()).unwrap();
            session.session.needs = Some(needs);
            session.status = AgentStatus::Idle;
            store.update(cx, |store, cx| {
                store.set_panel_mode(mode, cx);
                store.set(Arc::new(snapshot), cx);
            });
            frame(cx, window);
        }
        let told = cx.update_window(window.into(), |_, window, cx| window.notifications(cx).len());
        (told.unwrap(), vibestd.asked(&seen).len())
    };
    assert_eq!(turn(PanelMode::Split, cx), (0, 1), "it is on screen");
    assert_eq!(turn(PanelMode::Panel, cx), (1, 1));
}

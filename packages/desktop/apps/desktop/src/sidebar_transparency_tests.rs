//! Integration tests for sidebar transparency: live slider drag, settings.json persistence,
//! docked vs floating sidebar greys, macOS Reduce transparency, and theme changes.

#![allow(
    clippy::disallowed_methods,
    reason = "test reads settings.json from a temporary folder"
)]

use std::time::{SystemTime, UNIX_EPOCH};

use rune::{Color, Key};
use vibest_client::settings::Settings;
use vibest_client::settings::files::{FILES, Files};
use vibest_client::store::STORE;
use vibest_ui::look::{sidebar_muted, sidebar_transparency_available, sidebar_transparency_preview};
use vibest_ui::theme::DARK;

use crate::testing::Client;

fn temp_settings_dir(name: &str) -> std::path::PathBuf {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("vibest-desktop-{name}-{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn text_color_of(client: &Client, text: &str) -> Option<Color> {
    client
        .elements()
        .into_iter()
        .find(|el| !el.exiting && el.text.as_deref() == Some(text))
        .and_then(|el| el.text_color)
}

fn slider_knob_center(client: &Client) -> (f32, f32) {
    let knob = client
        .elements()
        .into_iter()
        .find(|el| !el.exiting && el.path.ends_with("/transparency/knob"))
        .expect("sidebar transparency slider knob");
    (knob.rect[0] + knob.rect[2] * 0.5, knob.rect[1] + knob.rect[3] * 0.5)
}

fn slider_travel(client: &Client) -> f32 {
    let slider = client.element("transparency").expect("sidebar transparency slider");
    let knob = client
        .elements()
        .into_iter()
        .find(|el| !el.exiting && el.path.ends_with("/transparency/knob"))
        .expect("sidebar transparency slider knob");
    slider.rect[2] - knob.rect[2]
}

#[test]
fn slider_drag_updates_live_writes_settings_file_and_resets() {
    let dir = temp_settings_dir("slider-drag");
    let mut client = Client::open("../state/fixtures/focus.json");
    let work = client.state[&STORE].work().clone();
    client.state.put(&FILES, Files::new(Some(dir.clone()), &work));
    client.click("settings");
    client.wait_until(|c| c.has_text("Appearance"));

    if !sidebar_transparency_available() {
        assert!(!client.has_element("setting-transparency"));
        client.state[&FILES].change(|settings| settings.sidebar_transparency = 35);
        client.settle();
        assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar);
        assert_eq!(text_color_of(&client, "Projects"), Some(DARK.muted_foreground));
        assert_eq!(text_color_of(&client, "Working"), Some(DARK.working));
        assert_eq!(text_color_of(&client, "Needs you"), Some(DARK.blocked));
        std::fs::remove_dir_all(dir).unwrap();
        return;
    }

    assert!(client.has_element("setting-transparency"));
    assert_eq!(
        client.element("transparency-value").unwrap().text.as_deref(),
        Some("0%")
    );
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar);
    assert_eq!(text_color_of(&client, "Projects"), Some(DARK.muted_foreground));
    assert_eq!(text_color_of(&client, "Working"), Some(DARK.working));
    assert_eq!(text_color_of(&client, "Needs you"), Some(DARK.blocked));

    let (x0, y0) = slider_knob_center(&client);
    let travel = slider_travel(&client);
    let mid_x = x0 + travel * 0.5;
    let end_x = x0 + travel * (35.0 / 40.0);
    let files_version = client.state.version(&FILES);

    client.pointer_down(x0, y0);
    client.advance(0.0);
    client.pointer_move(mid_x, y0);
    client.settle();
    assert_eq!(
        client.element("transparency-value").unwrap().text.as_deref(),
        Some("20%")
    );
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar.alpha(0.8));
    assert_eq!(sidebar_transparency_preview(&client.state), Some(20));
    assert_eq!(client.state[&FILES].settings().sidebar_transparency, 0);
    assert_eq!(client.state.version(&FILES), files_version);
    assert!(!dir.join("settings.json").exists());

    client.pointer_move(end_x, y0);
    client.settle();
    client.pointer_up(end_x, y0);
    client.settle();

    assert_eq!(
        client.element("transparency-value").unwrap().text.as_deref(),
        Some("35%")
    );
    assert!(client.has_element("reset-transparency"));
    assert_eq!(sidebar_transparency_preview(&client.state), None);
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar.alpha(0.65));
    assert_eq!(
        std::fs::read_to_string(dir.join("settings.json")).unwrap(),
        "{\n  \"sidebarTransparency\": 35\n}\n"
    );

    let shifted = sidebar_muted(DARK.muted_foreground, DARK.foreground, 0.35);
    assert_eq!(text_color_of(&client, "Projects"), Some(shifted));
    assert_eq!(text_color_of(&client, "Appearance"), Some(DARK.muted_foreground));
    assert_eq!(
        text_color_of(&client, "Working"),
        Some(sidebar_muted(DARK.working, DARK.foreground, 0.175))
    );
    assert_eq!(
        text_color_of(&client, "Needs you"),
        Some(sidebar_muted(DARK.blocked, DARK.foreground, 0.175))
    );

    client.click("reset-transparency");
    client.settle();
    assert_eq!(
        client.element("transparency-value").unwrap().text.as_deref(),
        Some("0%")
    );
    assert!(!client.has_element("reset-transparency"));
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar);
    assert_eq!(text_color_of(&client, "Projects"), Some(DARK.muted_foreground));
    assert_eq!(text_color_of(&client, "Working"), Some(DARK.working));
    assert_eq!(text_color_of(&client, "Needs you"), Some(DARK.blocked));
    assert_eq!(std::fs::read_to_string(dir.join("settings.json")).unwrap(), "{}\n");

    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn escape_cancels_slider_drag_without_writing_settings_file() {
    if !sidebar_transparency_available() {
        return;
    }
    let dir = temp_settings_dir("slider-escape");
    let before = "{\n  \"sounds\": false\n}\n";
    std::fs::write(dir.join("settings.json"), before).unwrap();
    let mut client = Client::open("../state/fixtures/focus.json");
    let work = client.state[&STORE].work().clone();
    client.state.put(&FILES, Files::new(Some(dir.clone()), &work));
    client.click("settings");
    client.wait_until(|c| c.has_text("Appearance"));

    let (x0, y0) = slider_knob_center(&client);
    let mid_x = x0 + slider_travel(&client) * 0.5;
    let files_version = client.state.version(&FILES);

    client.pointer_down(x0, y0);
    client.advance(0.0);
    client.pointer_move(mid_x, y0);
    client.settle();
    assert_eq!(
        client.element("transparency-value").unwrap().text.as_deref(),
        Some("20%")
    );
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar.alpha(0.8));
    assert_eq!(client.state.version(&FILES), files_version);

    client.press(Key::Escape);
    client.settle();
    client.pointer_up(mid_x, y0);
    client.settle();

    assert!(client.has_text("Appearance"));
    assert_eq!(
        client.element("transparency-value").unwrap().text.as_deref(),
        Some("0%")
    );
    assert_eq!(sidebar_transparency_preview(&client.state), None);
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar);
    assert_eq!(text_color_of(&client, "Projects"), Some(DARK.muted_foreground));
    assert_eq!(text_color_of(&client, "Working"), Some(DARK.working));
    assert_eq!(text_color_of(&client, "Needs you"), Some(DARK.blocked));
    assert_eq!(client.state.version(&FILES), files_version);
    assert_eq!(std::fs::read_to_string(dir.join("settings.json")).unwrap(), before);

    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn releasing_slider_drag_keeps_other_settings_changed_in_file_meanwhile() {
    if !sidebar_transparency_available() {
        return;
    }
    let dir = temp_settings_dir("slider-concurrent-file");
    let mut client = Client::open("../state/fixtures/focus.json");
    let work = client.state[&STORE].work().clone();
    client.state.put(&FILES, Files::new(Some(dir.clone()), &work));
    client.click("settings");
    client.wait_until(|c| c.has_text("Appearance"));

    let (x0, y0) = slider_knob_center(&client);
    let travel = slider_travel(&client);
    let mid_x = x0 + travel * 0.5;
    let end_x = x0 + travel * (35.0 / 40.0);

    client.pointer_down(x0, y0);
    client.advance(0.0);
    client.pointer_move(mid_x, y0);
    client.settle();
    assert_eq!(sidebar_transparency_preview(&client.state), Some(20));

    std::fs::write(dir.join("settings.json"), "{\n  \"sounds\": false\n}\n").unwrap();

    client.pointer_move(end_x, y0);
    client.settle();
    client.pointer_up(end_x, y0);
    client.settle();

    let saved = Settings::parse(&std::fs::read_to_string(dir.join("settings.json")).unwrap()).unwrap();
    assert_eq!(saved.sidebar_transparency, 35);
    assert!(!saved.sounds);
    assert_eq!(client.state[&FILES].settings().sidebar_transparency, 35);
    assert!(!client.state[&FILES].settings().sounds);

    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn reduced_transparency_floating_drawer_and_theme_change_keep_rules() {
    if !sidebar_transparency_available() {
        return;
    }
    let mut client = Client::open("../state/fixtures/focus.json");
    client.state[&FILES].change(|settings| settings.sidebar_transparency = 35);
    client.click("settings");
    client.wait_until(|c| c.has_text("Appearance"));

    let shifted = sidebar_muted(DARK.muted_foreground, DARK.foreground, 0.35);
    let shifted_working = sidebar_muted(DARK.working, DARK.foreground, 0.175);
    let shifted_blocked = sidebar_muted(DARK.blocked, DARK.foreground, 0.175);
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar.alpha(0.65));
    assert_eq!(text_color_of(&client, "Projects"), Some(shifted));
    assert_eq!(text_color_of(&client, "Working"), Some(shifted_working));
    assert_eq!(text_color_of(&client, "Needs you"), Some(shifted_blocked));
    assert!(!client.has_text("Off while macOS reduces transparency."));

    client.set_system_reduced_transparency(true);
    client.settle();
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar);
    assert_eq!(text_color_of(&client, "Projects"), Some(DARK.muted_foreground));
    assert_eq!(text_color_of(&client, "Working"), Some(DARK.working));
    assert_eq!(text_color_of(&client, "Needs you"), Some(DARK.blocked));
    assert!(client.has_text("Off while macOS reduces transparency."));

    client.set_system_reduced_transparency(false);
    client.settle();
    assert_eq!(client.element("shell-page").unwrap().fill, DARK.sidebar.alpha(0.65));
    assert_eq!(text_color_of(&client, "Projects"), Some(shifted));
    assert_eq!(text_color_of(&client, "Working"), Some(shifted_working));
    assert_eq!(text_color_of(&client, "Needs you"), Some(shifted_blocked));

    client.wait_until(|c| c.has_element("dark-theme-option-ink"));
    client.click("dark-theme-option-ink");
    client.settle();
    assert_eq!(client.state[&FILES].settings().sidebar_transparency, 35);
    let ink_sidebar = client.state[&FILES].dark().sidebar;
    assert_eq!(ink_sidebar.a, 1.0);
    assert_eq!(client.element("shell-page").unwrap().fill, ink_sidebar.alpha(0.65));

    client.click("toggle-sidebar");
    client.settle();
    client.pointer_move(2.0, 400.0);
    client.advance(0.0);
    client.advance(0.2);
    client.settle();
    assert!(client.has_element("sidebar-face"));
    assert_eq!(client.element("sidebar-face").unwrap().fill, ink_sidebar);
    let ink = client.state[&FILES].dark().clone();
    assert_eq!(text_color_of(&client, "Projects"), Some(ink.muted_foreground));
    assert_eq!(text_color_of(&client, "Working"), Some(ink.working));
    assert_eq!(text_color_of(&client, "Needs you"), Some(ink.blocked));
}

#[test]
fn panes_too_lets_a_pane_through_by_half_in_the_dark() {
    if !sidebar_transparency_available() {
        return;
    }
    let mut client = Client::open("../state/fixtures/focus.json");
    client.state[&FILES].change(|settings| settings.sidebar_transparency = 40);
    client.settle();
    let see_through = DARK.background.alpha(0.5);
    assert!(client.elements().iter().all(|el| el.fill != see_through));

    client.state[&FILES].change(|settings| settings.panes_too = true);
    client.settle();
    assert!(client.elements().iter().any(|el| el.fill == see_through));
}

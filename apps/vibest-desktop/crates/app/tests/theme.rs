use std::path::Path;

use vibest_desktop::style::{BAR_PAD, GAP, LIGHTS_INSET, PANEL_WEIGHT, SIDEBAR_WIDTH, TAB_HEIGHT};
use vibest_desktop::theme::{DARK, LIGHT, Rgba};

#[test]
fn sizes_come_from_the_layout() {
    assert_eq!((LIGHTS_INSET, BAR_PAD, TAB_HEIGHT), (70., 6., 28.));
    assert_eq!((SIDEBAR_WIDTH, GAP, PANEL_WEIGHT), (256., 6., 1.4));
}

#[test]
fn palettes_come_from_the_herdr_app_themes() {
    assert_eq!(LIGHT.background, Rgba(0xffffffff));
    assert_eq!(LIGHT.chrome, Rgba(0xf7f7f7ff));
    assert_eq!(LIGHT.solid, Rgba(0x18181bff));
    assert_eq!(DARK.background, Rgba(0x0d1117ff));
    assert_eq!(DARK.terminal_foreground, Rgba(0xe6edf3ff));
    assert_eq!(DARK.ansi[1], Rgba(0xcd3131ff));
    assert_eq!(DARK.issue_in_review, Rgba(0x4cb782ff));
}

fn sources(dir: &Path, found: &mut Vec<std::path::PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, found);
        } else if path.extension().is_some_and(|e| e == "rs") {
            found.push(path);
        }
    }
}

fn written_by_hand(patterns: &[&str], but: Option<&str>, instead: &str) {
    let mut files = vec![];
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut files);
    for path in files.iter().filter(|path| !but.is_some_and(|but| path.ends_with(but))) {
        let text = std::fs::read_to_string(path).unwrap();
        // herdr-app's files turn the terminal's own colours and fonts into GPUI's.
        if text.starts_with("//! From https://github.com/herdrdev/herdr-app") {
            continue;
        }
        for pattern in patterns {
            assert!(
                !text.contains(pattern),
                "{} writes {pattern} by hand; {instead}",
                path.display()
            );
        }
    }
}

#[test]
fn no_colour_is_written_by_hand() {
    written_by_hand(
        &["rgb(", "hsla("],
        None,
        "add the colour to the herdr-app vibest themes",
    );
}

#[test]
fn every_icon_is_the_layouts() {
    written_by_hand(&["IconName"], None, "name the layout's icon in parts::icon");
}

#[test]
fn what_moves_takes_its_time_from_motion() {
    let mut files = vec![];
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src/ui"), &mut files);
    for path in files {
        let text = std::fs::read_to_string(&path).unwrap();
        for new in ["Transition::new(", "Animation::new("] {
            for (at, _) in text.match_indices(new) {
                let time = text[at + new.len()..].trim_start();
                assert!(
                    time.starts_with("motion::"),
                    "{} times a {new}..) by hand; use a duration of motion.rs",
                    path.display()
                );
            }
        }
    }
}

#[test]
fn no_font_is_named_by_hand() {
    written_by_hand(
        &[
            "font_family(\"",
            "font(\"",
            "\"Geist\"",
            "\"Geist Mono",
            "\"Menlo",
            "SystemUIFont",
        ],
        Some("src/style.rs"),
        "use the theme's font, or style::MONO",
    );
}

#[cfg(target_os = "macos")]
#[test]
fn each_weight_and_slant_the_window_draws_has_a_face_of_its_own() {
    use gpui_kit::{Font, FontStyle, FontWeight, PlatformTextSystem as _, font};
    use vibest_desktop::style::{MONO, SANS};

    let text = gpui_platform_apple::AppleTextSystem::new();
    text.add_fonts(vibest_desktop::assets::fonts()).unwrap();
    for (family, upright, italic) in [
        (SANS, &[400., 500., 600., 700.][..], &[400.][..]),
        (MONO, &[400., 500., 700.][..], &[500., 700.][..]),
    ] {
        let styles = [(FontStyle::Normal, upright), (FontStyle::Italic, italic)];
        let faces: std::collections::HashSet<_> = styles
            .iter()
            .flat_map(|(style, weights)| weights.iter().map(move |weight| (*style, *weight)))
            .map(|(style, weight)| {
                text.font_id(&Font {
                    weight: FontWeight(weight),
                    style,
                    ..font(family)
                })
                .unwrap()
            })
            .collect();
        assert_eq!(faces.len(), upright.len() + italic.len(), "{family}");
    }
}

use std::path::Path;

use vibest_desktop::theme::{DARK, LIGHT, Rgba};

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

#[test]
fn no_colour_is_written_by_hand() {
    let mut files = vec![];
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut files);
    for path in files {
        let text = std::fs::read_to_string(&path).unwrap();
        // herdr-app's files turn the terminal's own colours into GPUI's.
        if text.starts_with("//! From https://github.com/herdrdev/herdr-app") {
            continue;
        }
        for pattern in ["rgb(", "hsla("] {
            assert!(
                !text.contains(pattern),
                "{} writes a colour by hand ({pattern}); add it to the herdr-app vibest themes",
                path.display()
            );
        }
    }
}

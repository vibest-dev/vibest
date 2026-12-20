use std::path::Path;

use vibest_desktop::theme::{DARK, LIGHT, Rgba};

#[test]
fn themes_come_from_tokens_json() {
    assert_eq!(LIGHT.colors.background, Rgba(0xffffffff));
    assert_eq!(DARK.colors.background, Rgba(0x161616ff));
    assert_eq!(LIGHT.colors.border, Rgba(0x00000014));
    assert_eq!(LIGHT.radius.lg, 10.0);
    assert_eq!(LIGHT.text.sm.size, 14.0);
    assert_eq!(DARK.control_height.button.default, 32.0);
    assert_eq!(LIGHT.font.mono.first(), Some(&"ui-monospace"));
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
        for pattern in ["rgb(", "hsla("] {
            assert!(
                !text.contains(pattern),
                "{} writes a colour by hand ({pattern}); add it to packages/ui/styles.css",
                path.display()
            );
        }
    }
}

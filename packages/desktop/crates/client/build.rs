//! From apps/vibest-desktop/crates/app/build.rs; changed: only the colours.
//!
//! Reads the themes the client shares with the herdr-app vibest layout (apps/vibest-herdr-app-layout/src/themes) into
//! Rust: `theme.rs`, one `Palette` constant per mode.
#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a build script reads files, and stops at one it cannot read"
)]

use std::fmt::Write;
use std::path::PathBuf;

use serde_json::{Map, Value};

const THEMES: &str = "../../../../apps/vibest-herdr-app-layout/src/themes";

fn read(path: &str) -> String {
    println!("cargo:rerun-if-changed={path}");
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// `#rrggbb` or `#rrggbbaa` as 0xRRGGBBAA.
fn rgba(name: &str, value: &Value) -> String {
    let hex = value
        .as_str()
        .and_then(|s| s.strip_prefix('#'))
        .unwrap_or_else(|| panic!("{name}: not a colour"));
    match hex.len() {
        6 => format!("Rgba(0x{hex}ff)"),
        8 => format!("Rgba(0x{hex})"),
        _ => panic!("{name}: not a colour"),
    }
}

/// The terminal's colours (the theme's top level), then its `colors`, by name.
fn colours(mode: &str) -> Vec<(String, String)> {
    let theme: Map<String, Value> =
        serde_json::from_str(&read(&format!("{THEMES}/vibest-{mode}.json"))).expect("theme JSON");
    let colors = theme["colors"].as_object().expect("theme colors");
    let mut out = vec![];
    // `colors` names its own foreground.
    for (name, key) in [
        ("background", "background"),
        ("terminal_foreground", "foreground"),
        ("selection", "selection"),
        ("cursor", "cursor"),
    ] {
        out.push((name.to_string(), rgba(key, &theme[key])));
    }
    let ansi: Vec<String> = theme["ansi"]
        .as_array()
        .expect("theme ansi")
        .iter()
        .map(|c| rgba("ansi", c))
        .collect();
    out.push(("ansi".to_string(), format!("[{}]", ansi.join(", "))));
    for (key, value) in colors {
        out.push((key.clone(), rgba(key, value)));
    }
    out
}

fn main() {
    let modes = [("LIGHT", colours("light")), ("DARK", colours("dark"))];
    let keys: Vec<&String> = modes[0].1.iter().map(|(k, _)| k).collect();
    assert_eq!(
        keys,
        modes[1].1.iter().map(|(k, _)| k).collect::<Vec<_>>(),
        "the light and dark themes name the same colours"
    );
    let mut out = String::from(
        "#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]\n#[serde(deny_unknown_fields)]\npub struct Palette {\n",
    );
    for key in &keys {
        let kind = if *key == "ansi" { "[Rgba; 16]" } else { "Rgba" };
        writeln!(out, "    pub {key}: {kind},").unwrap();
    }
    out.push_str("}\n");
    for (name, colours) in &modes {
        write!(out, "\npub const {name}: Palette = Palette {{ ").unwrap();
        for (key, value) in colours {
            write!(out, "{key}: {value}, ").unwrap();
        }
        out.push_str("};\n");
    }
    let path = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR")).join("theme.rs");
    std::fs::write(path, out).expect("theme.rs");
}

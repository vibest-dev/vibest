//! Reads what the desktop client shares with the herdr-app vibest layout (apps/vibest-herdr-app-layout/src) into Rust:
//! `theme.rs`, one `Palette` constant per mode; `numbers.rs`, the sizes its views share and those of its frame;
//! `icons.rs`, its icons and the ones it takes from herdr-app (assets/mods), each by the path the layout names it with.

use std::fmt::Write;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

const LAYOUT: &str = "../../../vibest-herdr-app-layout/src";
/// The sizes the layout's frame gives its parts: our name, the part, and where the part says it.
const FRAME: [(&str, &str, &str); 12] = [
    ("LIGHTS_LEFT", "root", "/traffic_lights/0"),
    ("LIGHTS_TOP", "root", "/traffic_lights/1"),
    ("SIDEBAR_WIDTH", "sidebar", "/size/px"),
    ("SIDEBAR_MIN", "sidebar", "/min"),
    ("SIDEBAR_MAX", "sidebar", "/max"),
    ("SIDEBAR_HEADER", "sidebar-header", "/size/px"),
    ("SIDEBAR_FOOTER", "sidebar-footer", "/size/px"),
    ("MAIN_MIN", "workspace-main", "/min"),
    ("PANEL_MIN", "right-panel", "/min"),
    ("PANEL_WEIGHT", "right-panel", "/size/weight"),
    ("DIVIDER", "root", "/divider/width"),
    ("PANE_GAP", "root", "/gap"),
];
const NUMBERS: [&str; 5] = ["metrics", "text-size", "tokens", "icon-button", "sidebar-toggle"];

fn read(path: &str) -> String {
    println!("cargo:rerun-if-changed={path}");
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn generate(name: &str, text: String) {
    let path = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR")).join(name);
    std::fs::write(path, text).expect(name);
}

/// `8`, or a sum of numbers and names such as `76 - EDGE`, as Rust; nothing for any other value.
fn number(value: &str) -> Option<String> {
    let word = |word: &str| match word.parse::<f32>() {
        Ok(_) => Some(format!("{word}_f32")),
        Err(_) => word
            .chars()
            .all(|c| matches!(c, 'A'..='Z' | '_' | '+' | '-'))
            .then(|| word.to_string()),
    };
    Some(value.split(' ').map(word).collect::<Option<Vec<_>>>()?.join(" "))
}

/// The numbers the layout's shared files export, under their own names.
fn numbers() -> String {
    let mut out = String::new();
    for file in NUMBERS {
        for line in read(&format!("{LAYOUT}/shared/{file}.ts")).lines() {
            let constant = line.strip_prefix("export const ").and_then(|l| l.split_once(" = "));
            if let Some((name, value)) = constant.and_then(|(name, value)| Some((name, number(value)?))) {
                writeln!(out, "pub const {name}: f32 = {value};").unwrap();
            }
        }
    }
    out
}

fn part<'v>(at: &'v Value, id: &str) -> Option<&'v Value> {
    if at["id"] == id {
        return Some(at);
    }
    at["children"].as_array()?.iter().find_map(|child| part(child, id))
}

fn frame() -> String {
    let root: Value = serde_json::from_str(&read(&format!("{LAYOUT}/layouts/vibest.json"))).expect("JSON");
    let mut out = String::new();
    for (name, id, at) in FRAME {
        let size = part(&root, id).and_then(|part| part.pointer(at)?.as_f64());
        let size = size.unwrap_or_else(|| panic!("the layout's {id} has no {at}"));
        writeln!(out, "pub const {name}: f32 = {size}_f32;").unwrap();
    }
    out
}

/// Every svg in `dir` by its path from `root`.
fn svgs(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    for entry in std::fs::read_dir(dir).unwrap_or_else(|e| panic!("{}: {e}", dir.display())) {
        let path = entry.expect("a directory entry").path();
        if path.is_dir() {
            svgs(root, &path, out);
        } else if path.extension().is_some_and(|e| e == "svg") {
            let name = path
                .strip_prefix(root)
                .expect("a path in root")
                .to_str()
                .expect("UTF-8");
            out.push((name.to_string(), path.clone()));
        }
    }
}

fn icons() -> String {
    let mut icons = vec![];
    for root in [LAYOUT, "assets"] {
        println!("cargo:rerun-if-changed={root}/mods");
        let root = std::fs::canonicalize(root).expect(root);
        svgs(&root, &root.join("mods"), &mut icons);
    }
    icons.sort();
    let mut out = String::from("pub fn icon(path: &str) -> Option<&'static [u8]> {\n    match path {\n");
    for (name, path) in icons {
        writeln!(out, "        {name:?} => Some(include_bytes!({path:?})),").unwrap();
    }
    out.push_str("        _ => None,\n    }\n}\n");
    out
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
        serde_json::from_str(&read(&format!("{LAYOUT}/themes/vibest-{mode}.json"))).expect("theme JSON");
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
    generate("theme.rs", out);
    generate("numbers.rs", numbers() + &frame());
    generate("icons.rs", icons());
}

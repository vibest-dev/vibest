//! A view takes its colours, text styles, corners and distances from DESIGN.md: here are those it has of its own instead.
//! A width or a height is a view's own measure and stays with it.

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "the test reads the code of the views"
)]

use std::fs;
use std::path::{Path, PathBuf};

/// What gives an element a corner or a distance, and a text the height of its lines.
const DISTANCES: &[&str] = &[
    "Transition::offset(",
    ".radius(",
    ".gap(",
    ".gaps(",
    ".padding(",
    ".px(",
    ".py(",
    ".pt(",
    ".pb(",
    ".pl(",
    ".pr(",
    ".lh(",
];

/// What a view may make of its own, and where.
const ALLOWED: &[(&str, &str)] = &[
    // The colours that a program in the terminal asks for.
    ("features/terminal/src/rows.rs", "Color::srgb_u8"),
    // The person's own font of the terminal.
    ("features/terminal/src/metrics.rs", "TextStyle::new"),
    ("features/terminal/src/metrics.rs", "TextStyle {"),
    ("features/terminal/src/rows.rs", "TextStyle {"),
    // In place of a project's colour that cannot be read, which does not happen.
    ("features/sidebar/src/projects.rs", "Color::BLACK"),
];

/// A size as it is written. Zero is none.
fn is_number(word: &str) -> bool {
    let word = word.trim().trim_start_matches('-');
    word.starts_with(|first: char| first.is_ascii_digit()) && word.parse() != Ok(0.0_f32)
}

/// The names that this code gives to numbers.
fn named(code: &str) -> Vec<String> {
    let name = |line: &str| {
        let (name, value) = line.split_once("const ")?.1.split_once(": f32 = ")?;
        is_number(value.trim_end_matches(';')).then(|| name.to_owned())
    };
    code.lines().filter_map(name).collect()
}

/// The corners and distances in this code that are a number, or one of these names of numbers.
fn distances(code: &str, names: &[String]) -> Vec<String> {
    let is_own = |word: &str| {
        let name = word.trim().rsplit("::").next().unwrap_or_default();
        is_number(word) || names.iter().any(|each| each == name)
    };
    let given = |call: &&str| {
        let calls = code.split(call).skip(1);
        let words = calls.map(|rest| rest.split(')').next().unwrap_or_default());
        let own = words.filter(|words| words.split(',').any(is_own));
        own.map(|words| format!("{call}{words})")).collect::<Vec<_>>()
    };
    DISTANCES.iter().flat_map(given).collect()
}

/// The colours and text styles that this code makes, whatever they are made of.
fn colors_and_styles(code: &str) -> Vec<String> {
    let made = |kind: &&str| {
        let uses = code.split(kind).skip(1);
        let is_part = |part: char| part.is_ascii_alphanumeric() || part == '_';
        let names = uses.map(|rest| rest.split(|part: char| !is_part(part)).next().unwrap_or_default());
        names.map(|name| format!("{kind}{name}")).collect::<Vec<_>>()
    };
    let mut found: Vec<_> = ["Color::", "TextStyle::"].iter().flat_map(made).collect();
    // A style of the design with another size. After an arrow it is what a function gives.
    let mut before = code.split("TextStyle {").collect::<Vec<_>>();
    before.pop();
    found.extend(
        before
            .iter()
            .filter(|each| !each.ends_with("-> "))
            .map(|_| "TextStyle {".to_owned()),
    );
    found
}

fn code_in(folder: &Path, found: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            code_in(&path, found);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
}

#[test]
fn a_distance_of_a_view_is_told_from_one_of_the_design() {
    let names = named("pub const INSET: f32 = 6.;\nconst SIDE: f32 = SPACING_2;");
    assert_eq!(names, ["INSET"]);
    let code = ".px(8.0).py(0.0).gap(SPACING_1).pl(SIDE).radius(SIZE_DOT / 2.0).gaps(0.0, 6.) \
                .padding(split::INSET) Transition::offset(0.0, -4.0)";
    let own = [
        "Transition::offset(0.0, -4.0)",
        ".gaps(0.0, 6.)",
        ".padding(split::INSET)",
        ".px(8.0)",
    ];
    assert_eq!(distances(code, &names), own);
}

#[test]
fn a_colour_and_a_text_style_are_found_whatever_they_are_made_of() {
    let code = "Color::srgb(0) Color::srgb_u8(255, 0, 0) TextStyle::new(SIZE, WEIGHT) p.border TEXT_SM \
                fn font() -> TextStyle { TextStyle { size: SIZE, ..TEXT_SM } }";
    let own = ["Color::srgb", "Color::srgb_u8", "TextStyle::new", "TextStyle {"];
    assert_eq!(colors_and_styles(code), own);
}

#[test]
fn views_take_their_look_from_the_design() {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut files = vec![];
    code_in(&desktop.join("apps/desktop/src"), &mut files);
    for feature in fs::read_dir(desktop.join("features")).unwrap() {
        code_in(&feature.unwrap().path().join("src"), &mut files);
    }
    let read = |file: PathBuf| (fs::read_to_string(&file).unwrap(), file);
    let views: Vec<_> = files.into_iter().map(read).collect();
    let names: Vec<_> = views.iter().flat_map(|(code, _)| named(code)).collect();
    let mut own = vec![];
    for (code, file) in &views {
        let mut found = colors_and_styles(code);
        found.retain(|made| {
            let mut allowed = ALLOWED.iter();
            !allowed.any(|(place, each)| file.ends_with(place) && made == each)
        });
        found.extend(distances(code, &names));
        own.extend(found.iter().map(|each| format!("{}: {each}", file.display())));
    }
    assert!(own.is_empty(), "take these from DESIGN.md:\n{}", own.join("\n"));
}

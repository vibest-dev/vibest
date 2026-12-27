//! A view takes its colours, text styles, corners and distances from DESIGN.md: here are the calls that get a number of
//! their own instead. A width or a height is a view's own measure and stays with it.

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "the test reads the code of the views"
)]

use std::fs;
use std::path::{Path, PathBuf};

const CALLS: &[&str] = &[
    "Color::srgb(",
    "Color::srgba(",
    "TextStyle::new(",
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
];

/// The calls in this code that are given a number. Zero is no size.
fn numbers(code: &str) -> Vec<String> {
    let is_number = |word: &str| {
        let word = word.trim().trim_start_matches('-');
        word.starts_with(|first: char| first.is_ascii_digit()) && word.parse() != Ok(0.0_f32)
    };
    let given = |call: &str| {
        let calls = code.split(call).skip(1);
        let words = calls.map(|rest| rest.split(')').next().unwrap_or_default().to_owned());
        let refused = words.filter(|words| words.split(',').any(is_number));
        refused.map(|words| format!("{call}{words})")).collect::<Vec<_>>()
    };
    CALLS.iter().flat_map(|call| given(call)).collect()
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
fn a_number_is_told_from_a_name() {
    let code = ".px(8.0).py(0.0).gap(SPACING_1).radius(SIZE_DOT / 2.0).gaps(0.0, 6.) Color::srgb(0x112233)";
    assert_eq!(numbers(code), ["Color::srgb(0x112233)", ".gaps(0.0, 6.)", ".px(8.0)"]);
}

#[test]
fn views_take_their_look_from_the_design() {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut files = vec![];
    code_in(&desktop.join("apps/desktop/src"), &mut files);
    for feature in fs::read_dir(desktop.join("features")).unwrap() {
        code_in(&feature.unwrap().path().join("src"), &mut files);
    }
    let mut own = vec![];
    for file in files {
        let code = fs::read_to_string(&file).unwrap();
        own.extend(numbers(&code).iter().map(|call| format!("{}: {call}", file.display())));
    }
    assert!(own.is_empty(), "take these from DESIGN.md:\n{}", own.join("\n"));
}

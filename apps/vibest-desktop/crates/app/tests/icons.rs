//! The icon table and the pictures drawn from it. The pictures are drawn on the CPU, so their pixels can be read here.

use std::sync::Arc;

use gpui_kit::{RenderImage, TestAppContext, white};
use vibest_desktop::icons::{Face, PLACEHOLDER, PROGRAMS, Paint, ROOM, ROWS, Row, hop, picture, program, row_of};
use vibest_desktop::style::hex;

/// The pixel (blue, green, red, alpha) at a place of the picture, each way from 0 to 1.
fn pixel(picture: &RenderImage, x: f32, y: f32) -> [u8; 4] {
    let side = picture.size(0).width.0 as usize;
    let at = |part: f32| (part * side as f32) as usize;
    let from = (at(y) * side + at(x)) * 4;
    picture.as_bytes(0).unwrap()[from..from + 4].try_into().unwrap()
}

/// What a card's picture adds to the picture of the card alone, in points from the middle of the card.
struct Drawn {
    /// The middle of the bounds, as exact as a pixel.
    middle: [f32; 2],
    size: [f32; 2],
    /// The centre of mass, which soft edges do not make less exact.
    mass: [f32; 2],
    /// Square points, a pixel counting as much as it is covered.
    area: f32,
}

fn drawn(card: &RenderImage, empty: &RenderImage, points: f32, scale: f32) -> Drawn {
    let side = card.size(0).width.0 as usize;
    let bytes = |picture: &RenderImage| picture.as_bytes(0).unwrap().to_vec();
    let (mut from, mut to, mut sum, mut area) = ([f32::MAX; 2], [f32::MIN; 2], [0_f32; 2], 0_f32);
    for (i, (a, b)) in bytes(card).chunks(4).zip(bytes(empty).chunks(4)).enumerate() {
        let cover = a.iter().zip(b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
        // The two may round the card's colour differently.
        if cover < 8 {
            continue;
        }
        area += cover as f32;
        for (axis, at) in [i % side, i / side].into_iter().enumerate() {
            from[axis] = from[axis].min(at as f32);
            to[axis] = to[axis].max(at as f32 + 1.);
            sum[axis] += (at as f32 + 0.5) * cover as f32;
        }
    }
    let card_middle = points / 2. + ROOM;
    Drawn {
        middle: [0, 1].map(|axis| (from[axis] + to[axis]) / 2. / scale - card_middle),
        size: [0, 1].map(|axis| (to[axis] - from[axis]) / scale),
        mass: [0, 1].map(|axis| sum[axis] / area / scale - card_middle),
        area: area / scale / scale,
    }
}

#[gpui_kit::test]
fn every_glyph_is_in_the_middle_of_its_card(cx: &mut TestAppContext) {
    let apps = ROWS.iter().chain([&PLACEHOLDER]).map(|row| {
        let Paint::Flat(fill) = row.card else {
            panic!("{} has a gradient", row.id)
        };
        (row.id, Face::App(row), hex(fill), 18.)
    });
    let letters = ["AP", "SP", "MV", "TL", "WM", "IL", "项"].map(|text| {
        let fill = hex("#5b8def");
        (text, Face::Letters(text.into(), fill), fill, 22.)
    });
    for (name, face, fill, points) in apps.chain(letters) {
        let at = |scale: f32| {
            let (card, empty) = cx.update(|cx| {
                (
                    picture(&face, points, scale, false, cx),
                    picture(&Face::Plain(fill), points, scale, false, cx),
                )
            });
            drawn(&card, &empty, points, scale)
        };
        // Bounds are exact only when a pixel is small. From there the centre of mass leads to them at 1x and 2x.
        let fine = at(8.);
        assert!(fine.area > 0., "{name} draws nothing");
        let widest = fine.size[0].max(fine.size[1]) / points;
        assert!((0.2..0.7).contains(&widest), "{name} is {widest} of the card");
        for (scale, seen) in [(1., at(1.)), (2., at(2.)), (8., at(8.))] {
            let grown = (seen.area / fine.area).sqrt();
            for axis in [0, 1] {
                let off = seen.mass[axis] + (fine.middle[axis] - fine.mass[axis]) * grown;
                assert!(off.abs() < 0.25, "{name} at {scale}x: {off} points off on axis {axis}");
            }
        }
        if let Face::Letters(..) = face {
            // A pixel on either side is only touched.
            assert!(
                fine.size[0] <= points * 0.62 + 0.25,
                "{name} is {} points wide",
                fine.size[0]
            );
        }
    }
}

#[gpui_kit::test]
fn every_program_has_a_glyph_in_its_card(cx: &mut TestAppContext) {
    for row in &PROGRAMS {
        let Paint::Flat(fill) = row.card else {
            panic!("{} has a gradient", row.id)
        };
        let seen = cx.update(|cx| {
            let card = picture(&Face::App(row), 20., 2., false, cx);
            drawn(&card, &picture(&Face::Plain(hex(fill)), 20., 2., false, cx), 20., 2.)
        });
        let widest = seen.size[0].max(seen.size[1]) / 20.;
        assert!((0.4..0.7).contains(&widest), "{} is {widest} of the card", row.id);
        for off in seen.middle {
            assert!(off.abs() < 1., "{} is {off} points off", row.id);
        }
    }
}

#[test]
fn a_command_means_one_row() {
    let rows = ROWS.iter().chain(&PROGRAMS);
    let mut names: Vec<&str> = rows
        .flat_map(|row| std::iter::once(&row.id).chain(row.commands))
        .copied()
        .collect();
    let all = names.len();
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), all);
}

#[test]
fn a_terminal_shows_the_program_it_runs() {
    let cases: [(&str, &[&str]); 20] = [
        ("shell", &[]),
        ("shell", &["/bin/zsh"]),
        ("shell", &["-zsh"]),
        ("nvim", &["nvim", "x.rs"]),
        ("vim", &["vi"]),
        ("cursor", &["agent"]),
        ("goose", &["goose"]),
        ("vite", &["node", "/x/node_modules/.bin/vite", "dev"]),
        ("vitest", &["npx", "vitest"]),
        ("node", &["node", "server.js"]),
        ("python", &["python3", "-m", "http.server", "8799"]),
        ("pytest", &["uv", "run", "pytest"]),
        ("cargo", &["sudo", "cargo", "install"]),
        ("pi", &["node", "/x/@y/pi-coding-agent/dist/cli.js", "--continue"]),
        ("claude", &["node", "/x/@y/claude-code/cli.js"]),
        ("node", &["node", "/x/other/cli.js"]),
        ("program", &["./mytool"]),
        // Started by herdr-app, in the person's shell.
        (
            "vim",
            &["/bin/zsh", "-ic", r#""$@"; exec "$0" -i"#, "/bin/zsh", "vi", "x"],
        ),
        (
            "cursor",
            &["/bin/zsh", "-lic", r#""$@"; exec "$0" -li"#, "/bin/zsh", "cursor-agent"],
        ),
        (
            "vim",
            &[
                "/usr/bin/fish",
                "-lic",
                "command $argv[2..]; exec $argv[1] -li",
                "/usr/bin/fish",
                "vi",
            ],
        ),
    ];
    for (id, argv) in cases {
        let words: Vec<String> = argv.iter().map(ToString::to_string).collect();
        assert_eq!(program(&words).id, id, "{argv:?}");
    }
}

#[test]
fn harnesses_find_their_rows() {
    // The harnesses of packages/plugin-harnesses/src/index.ts.
    for harness in ["agy", "claude", "grok", "opencode", "pi"] {
        assert_ne!(row_of(harness).id, PLACEHOLDER.id, "{harness} has no row");
    }
    assert_eq!(row_of("agy").id, "antigravity");
    assert_eq!(row_of("no such harness").id, PLACEHOLDER.id);
}

#[gpui_kit::test]
fn a_picture_is_drawn_once(cx: &mut TestAppContext) {
    cx.update(|cx| {
        let pi = Face::App(row_of("pi"));
        let first = picture(&pi, 18., 2., false, cx);
        assert_eq!(first.size(0).width.0, ((18. + 2. * ROOM) * 2.) as i32);
        assert!(Arc::ptr_eq(&first, &picture(&pi, 18., 2., false, cx)));
        let plain = picture(&Face::Plain(white()), 18., 2., false, cx);
        assert!(Arc::ptr_eq(&plain, &picture(&Face::Plain(white()), 18., 2., false, cx)));
        for other in [
            picture(&pi, 18., 1., false, cx),
            picture(&pi, 18., 2., true, cx),
            picture(&pi, 22., 2., false, cx),
            picture(&Face::App(row_of("claude")), 18., 2., false, cx),
            plain,
        ] {
            assert!(!Arc::ptr_eq(&first, &other));
        }
    });
}

#[gpui_kit::test]
fn a_row_can_have_gradients_and_a_backing(cx: &mut TestAppContext) {
    static MADE: Row = Row {
        id: "made",
        name: "Made",
        commands: &[],
        // A frame.
        glyph: br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path fill-rule="evenodd" d="M0 0H3V3H0ZM1 1H2V2H1Z"/></svg>"#,
        card: Paint::Linear(90., &[(0., "#ff0000"), (1., "#0000ff")]),
        ink: Paint::Radial(&[(0., "#ffffff"), (1., "#000000")]),
        backing: Some("#00ff00"),
        step: 2.,
    };
    let made = cx.update(|cx| picture(&Face::App(&MADE), 64., 1., false, cx));
    let [blue, _, red, _] = pixel(&made, 0.1, 0.5);
    assert!(blue > red, "a quarter turn from downwards points left");
    let [blue, _, red, _] = pixel(&made, 0.9, 0.5);
    assert!(red > blue);
    assert_eq!(pixel(&made, 0.5, 0.5), [0, 255, 0, 255], "the backing in the frame");
    let [_, inside, _, _] = pixel(&made, 0.618, 0.5);
    let [_, outside, _, _] = pixel(&made, 0.743, 0.5);
    assert!(
        inside > outside,
        "the glyph gets darker outwards: {inside} to {outside}"
    );
}

#[test]
fn a_bounce_ends_where_it_starts() {
    assert_eq!((hop(0.), hop(1.)), (0., 0.));
    assert!((hop(1. / 3.) - 1.).abs() < 1e-5);
    assert!((hop(5. / 6.) - 0.25).abs() < 1e-5);
}

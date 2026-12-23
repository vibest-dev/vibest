//! The icon table and the pictures drawn from it. The pictures are drawn on the CPU, so their pixels can be read here.

use std::sync::Arc;

use gpui_kit::{RenderImage, TestAppContext, white};
use vibest_desktop::icons::{Face, PLACEHOLDER, Paint, ROOM, ROWS, Row, hop, picture, row_of};
use vibest_desktop::style::hex;

/// The pixel (blue, green, red, alpha) at a place of the picture, each way from 0 to 1.
fn pixel(picture: &RenderImage, x: f32, y: f32) -> [u8; 4] {
    let side = picture.size(0).width.0 as usize;
    let at = |part: f32| (part * side as f32) as usize;
    let from = (at(y) * side + at(x)) * 4;
    picture.as_bytes(0).unwrap()[from..from + 4].try_into().unwrap()
}

#[gpui_kit::test]
fn every_row_draws_its_glyph(cx: &mut TestAppContext) {
    for row in ROWS.iter().chain([&PLACEHOLDER]) {
        let Paint::Flat(fill) = row.card else { continue };
        let (card, empty) = cx.update(|cx| {
            (
                picture(Face::App(row), 64., 1., false, cx),
                picture(Face::Plain(hex(fill)), 64., 1., false, cx),
            )
        });
        let pixels = |picture: &RenderImage| picture.as_bytes(0).unwrap().to_vec();
        let drawn = pixels(&card)
            .chunks(4)
            .zip(pixels(&empty).chunks(4))
            .filter(|(card, empty)| card.iter().zip(*empty).any(|(a, b)| a.abs_diff(*b) > 40))
            .count() as f32;
        // The glyph's square is 38 points wide: one that fills it is a background, not a shape.
        let share = drawn / (38. * 38.);
        assert!((0.05..0.9).contains(&share), "{}: {share} of the square", row.id);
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
        let first = picture(pi, 18., 2., false, cx);
        assert_eq!(first.size(0).width.0, ((18. + 2. * ROOM) * 2.) as i32);
        assert!(Arc::ptr_eq(&first, &picture(pi, 18., 2., false, cx)));
        let plain = picture(Face::Plain(white()), 18., 2., false, cx);
        assert!(Arc::ptr_eq(&plain, &picture(Face::Plain(white()), 18., 2., false, cx)));
        for other in [
            picture(pi, 18., 1., false, cx),
            picture(pi, 18., 2., true, cx),
            picture(pi, 22., 2., false, cx),
            picture(Face::App(row_of("claude")), 18., 2., false, cx),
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
        // The left half of its square.
        glyph: br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><path d="M0 0H1V2H0Z"/></svg>"#,
        card: Paint::Linear(90., &[(0., "#ff0000"), (1., "#0000ff")]),
        ink: Paint::Radial(&[(0., "#ffffff"), (1., "#000000")]),
        backing: Some("#00ff00"),
    };
    let made = cx.update(|cx| picture(Face::App(&MADE), 64., 1., false, cx));
    let [blue, _, red, _] = pixel(&made, 0.1, 0.5);
    assert!(blue > red, "a quarter turn from downwards points left");
    let [blue, _, red, _] = pixel(&made, 0.9, 0.5);
    assert!(red > blue);
    assert_eq!(
        pixel(&made, 0.65, 0.5),
        [0, 255, 0, 255],
        "the backing beside the glyph"
    );
    let [_, centre, _, _] = pixel(&made, 0.48, 0.5);
    let [_, edge, _, _] = pixel(&made, 0.25, 0.5);
    assert!(centre > 200 && edge < 80, "the glyph's gradient: {centre} to {edge}");
}

#[test]
fn a_bounce_ends_where_it_starts() {
    assert_eq!((hop(0.), hop(1.)), (0., 0.));
    assert!((hop(1. / 3.) - 1.).abs() < 1e-5);
    assert!((hop(5. / 6.) - 0.25).abs() < 1e-5);
}

//! Unit tests for marks geometry, visibility culling, hit-testing, card placement, ink contour, and PNG rendering.

use rune::{ImageLimits, encode_png_rgba8, probe_raster, raster_rgba_contain};

use super::{
    Mark, MarkShape, MarkState, PenSample, Placement, badge_rect, build_outline, card_place, draw_into_png,
    draw_into_viewport_png, hit_badge, hit_mark, is_visible, outline_bounds, point_hits_outline,
};
use crate::style::{SIZE_TILE, SPACING_2};
use crate::theme::{DARK, LIGHT};

fn sample_pen() -> Vec<PenSample> {
    vec![
        PenSample {
            at: [100.0, 100.0],
            time: 0.00,
        },
        PenSample {
            at: [130.0, 108.0],
            time: 0.02,
        },
        PenSample {
            at: [165.0, 128.0],
            time: 0.04,
        },
        PenSample {
            at: [200.0, 120.0],
            time: 0.06,
        },
    ]
}

fn solid_png(width: u32, height: u32, rgba: [u8; 4]) -> Vec<u8> {
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for _ in 0..(width * height) {
        pixels.extend_from_slice(&rgba);
    }
    encode_png_rgba8(width, height, &pixels).expect("encode fixture PNG")
}

#[test]
fn placement_converts_between_page_and_view_coordinates() {
    let p = Placement::new([50.0, 120.0], 1.5, [800.0, 600.0]);
    let view = p.page_to_view([150.0, 220.0]);
    assert!((view[0] - 150.0).abs() < 1e-4);
    assert!((view[1] - 150.0).abs() < 1e-4);

    let back = p.view_to_page(view);
    assert!((back[0] - 150.0).abs() < 1e-4);
    assert!((back[1] - 220.0).abs() < 1e-4);

    let vr = p.rect_to_view([150.0, 220.0, 40.0, 20.0]);
    assert_eq!(vr, [150.0, 150.0, 60.0, 30.0]);
    let pr = p.rect_to_page(vr);
    assert!((pr[0] - 150.0).abs() < 1e-4);
    assert!((pr[1] - 220.0).abs() < 1e-4);
    assert!((pr[2] - 40.0).abs() < 1e-4);
    assert!((pr[3] - 20.0).abs() < 1e-4);
}

#[test]
fn visibility_culls_offscreen_marks_and_keeps_partially_visible_marks() {
    let placement = Placement::new([0.0, 400.0], 1.0, [600.0, 400.0]);

    let above = Mark {
        number: 1,
        shape: MarkShape::Point { at: [100.0, 50.0] },
        state: MarkState::Written,
    };
    let below = Mark {
        number: 2,
        shape: MarkShape::Box {
            rect: [50.0, 950.0, 120.0, 80.0],
        },
        state: MarkState::Written,
    };
    let right_outside = Mark {
        number: 3,
        shape: MarkShape::Arrow {
            from: [700.0, 500.0],
            to: [850.0, 550.0],
        },
        state: MarkState::Answered,
    };
    let inside = Mark {
        number: 4,
        shape: MarkShape::Point { at: [200.0, 550.0] },
        state: MarkState::Working,
    };
    let straddling_top = Mark {
        number: 5,
        shape: MarkShape::Box {
            rect: [80.0, 350.0, 120.0, 100.0],
        },
        state: MarkState::Changed,
    };

    assert!(!is_visible(&above, placement));
    assert!(!is_visible(&below, placement));
    assert!(!is_visible(&right_outside, placement));
    assert!(is_visible(&inside, placement));
    assert!(is_visible(&straddling_top, placement));
    assert!(!is_visible(&inside, Placement::new([0.0, 0.0], 0.0, [600.0, 400.0])));
}

#[test]
fn hit_badge_and_hit_mark_respect_shapes_zoom_and_topmost_order() {
    let placement = Placement::new([20.0, 40.0], 2.0, [800.0, 600.0]);
    let marks = vec![
        Mark {
            number: 1,
            shape: MarkShape::Box {
                rect: [40.0, 60.0, 100.0, 50.0],
            },
            state: MarkState::Written,
        },
        Mark {
            number: 2,
            shape: MarkShape::Point { at: [140.0, 60.0] },
            state: MarkState::Working,
        },
        Mark {
            number: 3,
            shape: MarkShape::Arrow {
                from: [200.0, 100.0],
                to: [280.0, 140.0],
            },
            state: MarkState::Answered,
        },
        Mark {
            number: 4,
            shape: MarkShape::Pen { samples: sample_pen() },
            state: MarkState::Changed,
        },
    ];

    // Badge #1 sits at box top-right (140, 60), identical to Point #2: topmost (#2) wins.
    let overlap_view = placement.page_to_view([140.0, 60.0]);
    assert_eq!(hit_badge(&marks, placement, overlap_view), Some(2));
    assert_eq!(hit_mark(&marks, placement, overlap_view), Some(2));

    // Inside Box #1 (away from badge): no badge hit, shape hit returns #1.
    let box_center = placement.page_to_view([90.0, 85.0]);
    assert_eq!(hit_badge(&marks, placement, box_center), None);
    assert_eq!(hit_mark(&marks, placement, box_center), Some(1));

    // Midpoint of Arrow #3 hits #3; point far away hits nothing.
    let arrow_mid = placement.page_to_view([240.0, 120.0]);
    assert_eq!(hit_mark(&marks, placement, arrow_mid), Some(3));
    assert_eq!(hit_mark(&marks, placement, [5.0, 5.0]), None);

    // Along Pen #4 curve hits #4.
    let pen_mid = placement.page_to_view([165.0, 128.0]);
    assert_eq!(hit_mark(&marks, placement, pen_mid), Some(4));

    // Badge rect has exact SIZE_TILE diameter centered on anchor.
    let rect = badge_rect(&marks[2], placement).expect("arrow badge rect");
    let arrow_start = placement.page_to_view([200.0, 100.0]);
    assert!((rect[0] - (arrow_start[0] - SIZE_TILE / 2.0)).abs() < 1e-4);
    assert!((rect[1] - (arrow_start[1] - SIZE_TILE / 2.0)).abs() < 1e-4);
    assert_eq!([rect[2], rect[3]], [SIZE_TILE, SIZE_TILE]);
}

#[test]
fn a_number_at_the_edge_is_wholly_inside() {
    let placement = Placement::viewport([600.0, 400.0]);
    let place = |at| {
        let shape = MarkShape::Point { at };
        let mark = Mark {
            number: 1,
            shape,
            state: MarkState::Written,
        };
        badge_rect(&mark, placement).map(|[x, y, ..]| [x, y])
    };
    assert_eq!(place([600.0, 0.0]), Some([600.0 - SIZE_TILE, 0.0]));
    assert_eq!(
        place([300.0, -5.0]),
        Some([300.0 - SIZE_TILE / 2.0, -5.0 - SIZE_TILE / 2.0])
    );
}

#[test]
fn card_place_prefers_right_flips_left_and_clamps_to_viewport() {
    let placement = Placement::new([0.0, 0.0], 1.0, [500.0, 400.0]);
    let card_size = [200.0, 90.0];

    // Left mark: card stands to its right with SPACING_2 clearance.
    let left_mark = Mark {
        number: 1,
        shape: MarkShape::Point { at: [80.0, 120.0] },
        state: MarkState::Written,
    };
    let [rx, ry] = card_place(&left_mark, placement, card_size).expect("card right");
    assert!((rx - (80.0 + SIZE_TILE / 2.0 + SPACING_2)).abs() < 1e-4);
    assert!(ry >= SPACING_2 && ry + card_size[1] <= 400.0 - SPACING_2);

    // Near right edge: card flips to the left of the mark and stays inside viewport.
    let right_mark = Mark {
        number: 2,
        shape: MarkShape::Point { at: [440.0, 120.0] },
        state: MarkState::Written,
    };
    let [lx, ly] = card_place(&right_mark, placement, card_size).expect("card left");
    assert!(lx + card_size[0] <= 440.0 - SIZE_TILE / 2.0 - SPACING_2 + 1e-4);
    assert!(lx >= SPACING_2);
    assert!(ly >= SPACING_2);

    // Wide box spanning almost the whole viewport: falls back below and stays inside viewport.
    let wide_mark = Mark {
        number: 3,
        shape: MarkShape::Box {
            rect: [40.0, 40.0, 420.0, 80.0],
        },
        state: MarkState::Changed,
    };
    let [bx, by] = card_place(&wide_mark, placement, card_size).expect("card below");
    assert!(bx >= SPACING_2 && bx + card_size[0] <= 500.0 - SPACING_2);
    assert!(by >= 120.0 + SPACING_2 - 1e-4 && by + card_size[1] <= 400.0 - SPACING_2);
}

#[test]
fn freehand_contour_builds_closed_polygon_and_hits_curve() {
    let samples = sample_pen();
    let outline = build_outline(&samples, 4.0);
    assert!(outline.len() >= 12, "contour should have smoothed sides and end caps");
    let [x, y, w, h] = outline_bounds(&outline).expect("contour bounds");
    assert!(x <= 100.0 && x + w >= 200.0);
    assert!(y <= 100.0 && y + h >= 128.0);
    assert!(point_hits_outline([130.0, 108.0], &outline, 1.0));
    assert!(!point_hits_outline([10.0, 10.0], &outline, 1.0));

    // Single-point tap builds a round dot polygon.
    let dot = build_outline(&samples[..1], 4.0);
    assert!(dot.len() >= 16);
    assert!(point_hits_outline([100.0, 100.0], &dot, 0.5));
}

#[test]
fn draw_into_png_renders_all_shapes_and_states_at_1x_and_2x() {
    let base_1x = solid_png(240, 160, [255, 255, 255, 255]);
    let base_2x = solid_png(480, 320, [24, 24, 24, 255]);

    let cases = [
        (
            Mark {
                number: 1,
                shape: MarkShape::Point { at: [80.0, 70.0] },
                state: MarkState::Written,
            },
            &base_1x,
            1.0_f32,
            &*LIGHT,
            false,
            [255, 255, 255, 255],
        ),
        (
            Mark {
                number: 2,
                shape: MarkShape::Box {
                    rect: [40.0, 30.0, 140.0, 80.0],
                },
                state: MarkState::Working,
            },
            &base_2x,
            2.0_f32,
            &*DARK,
            true,
            [24, 24, 24, 255],
        ),
        (
            Mark {
                number: 3,
                shape: MarkShape::Arrow {
                    from: [40.0, 120.0],
                    to: [180.0, 50.0],
                },
                state: MarkState::Answered,
            },
            &base_1x,
            1.0_f32,
            &*LIGHT,
            false,
            [255, 255, 255, 255],
        ),
        (
            Mark {
                number: 4,
                shape: MarkShape::Pen {
                    samples: vec![
                        PenSample {
                            at: [30.0, 80.0],
                            time: 0.0,
                        },
                        PenSample {
                            at: [110.0, 60.0],
                            time: 0.02,
                        },
                        PenSample {
                            at: [190.0, 100.0],
                            time: 0.04,
                        },
                    ],
                },
                state: MarkState::Changed,
            },
            &base_2x,
            2.0_f32,
            &*DARK,
            true,
            [24, 24, 24, 255],
        ),
    ];

    for (mark, base, scale, palette, dark, bg_rgba) in cases {
        let placement = Placement::new([0.0, 0.0], 1.0, [240.0, 160.0]);
        let out = draw_into_png(base, &mark, placement, scale, palette, dark).expect("draw_into_png succeeds");
        assert!(out.starts_with(b"\x89PNG\r\n\x1a\n"), "valid PNG signature");

        let limits = ImageLimits::new();
        let expected_size = probe_raster(base, limits).expect("probe base").encoded_size;
        let out_size = probe_raster(&out, limits).expect("probe output").encoded_size;
        assert_eq!(out_size, expected_size);

        let (_, _, rgba) = raster_rgba_contain(&out, out_size[0], out_size[1], limits).expect("decode output");
        let changed_pixels = rgba.as_chunks::<4>().0.iter().filter(|&&px| px != bg_rgba).count();
        assert!(
            changed_pixels > 50,
            "mark {} ({:?}) should paint visible pixels onto PNG (changed={changed_pixels})",
            mark.number,
            mark.state
        );
    }

    // Viewport-points convenience helper infers 2x scale from 480x320 PNG and [240, 160] pt size.
    let vp_out = draw_into_viewport_png(
        &base_2x,
        [240.0, 160.0],
        &Mark {
            number: 7,
            shape: MarkShape::Box {
                rect: [30.0, 25.0, 120.0, 70.0],
            },
            state: MarkState::Written,
        },
        &DARK,
        true,
    )
    .expect("draw_into_viewport_png succeeds");
    assert!(vp_out.starts_with(b"\x89PNG\r\n\x1a\n"));

    // Rejects invalid scale.
    let err = draw_into_png(
        &base_1x,
        &Mark {
            number: 1,
            shape: MarkShape::Point { at: [10.0, 10.0] },
            state: MarkState::Written,
        },
        Placement::new([0.0, 0.0], 1.0, [240.0, 160.0]),
        0.0,
        &LIGHT,
        false,
    );
    assert!(err.is_err());
}

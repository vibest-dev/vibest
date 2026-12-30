//! Unit tests for point-mark geometry, visibility culling, hit-testing, card placement, and PNG rendering.

use rune::{ImageLimits, encode_png_rgba8, probe_raster, raster_rgba_contain};

use super::{Mark, Placement, badge_rect, card_place, draw_into_png, draw_into_viewport_png, hit_badge, is_visible};
use crate::style::{SIZE_TILE, SPACING_2};
use crate::theme::{DARK, LIGHT};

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
fn visibility_culls_offscreen_marks_and_keeps_visible_marks() {
    let placement = Placement::new([0.0, 400.0], 1.0, [600.0, 400.0]);

    let above = Mark {
        number: 1,
        at: [100.0, 50.0],
    };
    let below = Mark {
        number: 2,
        at: [100.0, 950.0],
    };
    let right_outside = Mark {
        number: 3,
        at: [700.0, 500.0],
    };
    let inside = Mark {
        number: 4,
        at: [200.0, 550.0],
    };

    assert!(!is_visible(&above, placement));
    assert!(!is_visible(&below, placement));
    assert!(!is_visible(&right_outside, placement));
    assert!(is_visible(&inside, placement));
    assert!(!is_visible(&inside, Placement::new([0.0, 0.0], 0.0, [600.0, 400.0])));
}

#[test]
fn hit_badge_respects_zoom_and_topmost_order() {
    let placement = Placement::new([20.0, 40.0], 2.0, [800.0, 600.0]);
    let marks = vec![
        Mark {
            number: 1,
            at: [140.0, 60.0],
        },
        Mark {
            number: 2,
            at: [140.0, 60.0],
        },
        Mark {
            number: 3,
            at: [200.0, 100.0],
        },
    ];

    let overlap_view = placement.page_to_view([140.0, 60.0]);
    assert_eq!(hit_badge(&marks, placement, overlap_view), Some(2));
    assert_eq!(hit_badge(&marks, placement, [5.0, 5.0]), None);

    let rect = badge_rect(&marks[2], placement).expect("badge rect");
    let center = placement.page_to_view([200.0, 100.0]);
    assert!((rect[0] - (center[0] - SIZE_TILE / 2.0)).abs() < 1e-4);
    assert!((rect[1] - (center[1] - SIZE_TILE / 2.0)).abs() < 1e-4);
    assert_eq!([rect[2], rect[3]], [SIZE_TILE, SIZE_TILE]);
}

#[test]
fn a_number_at_the_edge_is_wholly_inside() {
    let placement = Placement::viewport([600.0, 400.0]);
    let place = |at| badge_rect(&Mark { number: 1, at }, placement).map(|[x, y, ..]| [x, y]);
    assert_eq!(place([600.0, 0.0]), Some([600.0 - SIZE_TILE, 0.0]));
    assert_eq!(
        place([300.0, -5.0]),
        Some([300.0 - SIZE_TILE / 2.0, -5.0 - SIZE_TILE / 2.0])
    );
}

#[test]
fn card_place_prefers_right_flips_left_and_clamps_to_viewport() {
    let placement = Placement::viewport([500.0, 400.0]);
    let card_size = [200.0, 90.0];

    let left_mark = Mark {
        number: 1,
        at: [80.0, 120.0],
    };
    let [rx, ry] = card_place(&left_mark, placement, card_size).expect("card right");
    assert!((rx - (80.0 + SIZE_TILE / 2.0 + SPACING_2)).abs() < 1e-4);
    assert!(ry >= SPACING_2 && ry + card_size[1] <= 400.0 - SPACING_2);

    let right_mark = Mark {
        number: 2,
        at: [440.0, 120.0],
    };
    let [lx, ly] = card_place(&right_mark, placement, card_size).expect("card left");
    assert!(lx + card_size[0] <= 440.0 - SIZE_TILE / 2.0 - SPACING_2 + 1e-4);
    assert!(lx >= SPACING_2);
    assert!(ly >= SPACING_2);
}

#[test]
fn draw_into_png_renders_point_mark_at_1x_and_2x_light_and_dark() {
    let base_1x = solid_png(240, 160, [255, 255, 255, 255]);
    let base_2x = solid_png(480, 320, [24, 24, 24, 255]);

    for (mark, base, scale, palette, dark, bg_rgba) in [
        (
            Mark {
                number: 1,
                at: [80.0, 70.0],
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
                at: [140.0, 90.0],
            },
            &base_2x,
            2.0_f32,
            &*DARK,
            true,
            [24, 24, 24, 255],
        ),
    ] {
        let placement = Placement::viewport([240.0, 160.0]);
        let outline = [20.0, 20.0, 180.0, 110.0];
        let out =
            draw_into_png(base, &mark, Some(outline), placement, scale, palette, dark).expect("draw_into_png succeeds");
        assert!(out.starts_with(b"\x89PNG\r\n\x1a\n"), "valid PNG signature");

        let limits = ImageLimits::new();
        let expected_size = probe_raster(base, limits).expect("probe base").encoded_size;
        let out_size = probe_raster(&out, limits).expect("probe output").encoded_size;
        assert_eq!(out_size, expected_size);

        let (_, _, rgba) = raster_rgba_contain(&out, out_size[0], out_size[1], limits).expect("decode output");
        let changed_pixels = rgba.as_chunks::<4>().0.iter().filter(|&&px| px != bg_rgba).count();
        assert!(
            changed_pixels > 50,
            "mark {} should paint visible pixels onto PNG (changed={changed_pixels})",
            mark.number
        );
        // Check a point on the outline far from the badge center to confirm the element outline is painted too.
        let edge_x = (20.0 * scale).round() as usize;
        let edge_y = (25.0 * scale).round() as usize;
        let edge_px = rgba.as_chunks::<4>().0[edge_y * (out_size[0] as usize) + edge_x];
        assert_ne!(
            edge_px, bg_rgba,
            "element outline should be drawn into the PNG beside mark {}",
            mark.number
        );
    }

    let vp_out = draw_into_viewport_png(
        &base_2x,
        [240.0, 160.0],
        &Mark {
            number: 7,
            at: [120.0, 80.0],
        },
        Some([30.0, 30.0, 160.0, 90.0]),
        &DARK,
        true,
    )
    .expect("draw_into_viewport_png succeeds");
    assert!(vp_out.starts_with(b"\x89PNG\r\n\x1a\n"));

    let err = draw_into_png(
        &base_1x,
        &Mark {
            number: 1,
            at: [10.0, 10.0],
        },
        None,
        Placement::viewport([240.0, 160.0]),
        0.0,
        &LIGHT,
        false,
    );
    assert!(err.is_err());
}

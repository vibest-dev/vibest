//! Unit tests for part outlines, corner badge placement and collision offsets, name tag placement, field placement,
//! and PNG export.

use rune::{ImageLimits, encode_png_rgba8, probe_raster, raster_rgba_contain};
use vibest_state::comments::{FieldPlace, FieldSide};

use super::{
    BAR_CLEARANCE, Mark, Placement, badge_rect_at, draw_into_png, draw_into_viewport_png, field_place, is_visible,
    outline_rect, tag_place,
};
use crate::style::{SIZE_TILE, SPACING_0_5, SPACING_1, SPACING_2};
use crate::theme::{DARK, LIGHT};

fn solid_png(width: u32, height: u32, rgba: [u8; 4]) -> Vec<u8> {
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for _ in 0..(width * height) {
        pixels.extend_from_slice(&rgba);
    }
    encode_png_rgba8(width, height, &pixels).expect("encode fixture PNG")
}

fn sample_mark(number: usize, rect: [f32; 4]) -> Mark {
    Mark {
        number,
        rect,
        name: format!("Text “Sample {number}”"),
        text: format!("Note {number}"),
        is_open: false,
        can_widen: false,
    }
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
fn outline_expands_by_spacing_1_and_culls_offscreen_parts() {
    assert_eq!(outline_rect([20.0, 30.0, 100.0, 40.0]), [16.0, 26.0, 108.0, 48.0]);

    let placement = Placement::new([0.0, 400.0], 1.0, [600.0, 400.0]);
    assert!(!is_visible([100.0, 50.0, 100.0, 30.0], placement));
    assert!(!is_visible([100.0, 950.0, 100.0, 30.0], placement));
    assert!(is_visible([200.0, 550.0, 100.0, 30.0], placement));
    assert!(!is_visible(
        [200.0, 550.0, 100.0, 30.0],
        Placement::new([0.0, 0.0], 0.0, [600.0, 400.0])
    ));
}

#[test]
fn badges_stand_on_outline_corner_clamped_inside_and_offset_collisions() {
    let placement = Placement::viewport([600.0, 400.0]);
    let mut occupied = Vec::new();

    // Near top-left edge: clamped SPACING_1 inside the page.
    let top_edge = badge_rect_at(outline_rect([4.0, 4.0, 120.0, 30.0]), placement, &mut occupied).expect("badge 1");
    assert_eq!([top_edge[0], top_edge[1]], [SPACING_1, SPACING_1]);

    // Second badge on the exact same corner stands side by side to the right.
    let second = badge_rect_at(outline_rect([4.0, 4.0, 120.0, 30.0]), placement, &mut occupied).expect("badge 2");
    assert!((second[0] - (top_edge[0] + SIZE_TILE + SPACING_0_5)).abs() < 1e-4);
    assert_eq!(second[1], top_edge[1]);
}

#[test]
fn tag_stands_above_outline_or_inside_when_near_top() {
    let placement = Placement::viewport([600.0, 400.0]);
    let [x, y] = tag_place(outline_rect([80.0, 120.0, 160.0, 40.0]), placement, 200.0).expect("tag above");
    assert_eq!(x, 80.0 - SPACING_1);
    assert_eq!(y, 120.0 - SPACING_1 - SIZE_TILE - SPACING_1);

    let [_, inside_y] = tag_place(outline_rect([80.0, 8.0, 160.0, 40.0]), placement, 200.0).expect("tag inside");
    assert_eq!(inside_y, 8.0);
}

#[test]
fn field_place_follows_offset_clamps_above_bar_and_centres_when_gone() {
    let placement = Placement::viewport([500.0, 400.0]);
    let size = [320.0, 80.0];

    let [x, y] = field_place(
        Some(outline_rect([20.0, 60.0, 120.0, 40.0])),
        Some(FieldPlace::new(FieldSide::Right, 136.0, 0.0)),
        placement,
        size,
    )
    .expect("field right");
    assert_eq!(x, 16.0 + 136.0);
    assert_eq!(y, 56.0);

    // Above stays clear of the 32px name tag even as the field grows taller.
    let [_, above_y] = field_place(
        Some(outline_rect([20.0, 260.0, 400.0, 40.0])),
        Some(FieldPlace::new(FieldSide::Above, 0.0, -106.0)),
        placement,
        [320.0, 120.0],
    )
    .expect("field above");
    assert_eq!(above_y, 256.0 - 32.0 - 120.0);

    // Gone part centres above the bar.
    let [gx, gy] = field_place(None, None, placement, size).expect("gone field");
    assert_eq!(gx, (500.0 - 320.0) / 2.0);
    assert_eq!(gy, 400.0 - BAR_CLEARANCE - 80.0);
    assert!(gy + size[1] <= 400.0 - BAR_CLEARANCE + 0.5);
    assert!(gx >= SPACING_2);
}

#[test]
fn draw_into_png_renders_outline_and_corner_badge_at_1x_and_2x_light_and_dark() {
    let base_1x = solid_png(240, 160, [255, 255, 255, 255]);
    let base_2x = solid_png(480, 320, [24, 24, 24, 255]);

    for (mark, base, scale, palette, dark, bg_rgba) in [
        (
            sample_mark(1, [40.0, 30.0, 140.0, 80.0]),
            &base_1x,
            1.0_f32,
            &*LIGHT,
            false,
            [255, 255, 255, 255],
        ),
        (
            sample_mark(2, [50.0, 35.0, 130.0, 75.0]),
            &base_2x,
            2.0_f32,
            &*DARK,
            true,
            [24, 24, 24, 255],
        ),
    ] {
        let placement = Placement::viewport([240.0, 160.0]);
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
            "mark {} should paint visible outline and corner badge pixels (changed={changed_pixels})",
            mark.number
        );
        // Check a point on the right edge of the outline (far from the top-left corner badge).
        let outline = outline_rect(mark.rect);
        let right_x = ((outline[0] + outline[2] - 1.0) * scale).round() as usize;
        let mid_y = ((outline[1] + outline[3] / 2.0) * scale).round() as usize;
        let edge_px = rgba.as_chunks::<4>().0[mid_y * (out_size[0] as usize) + right_x];
        assert_ne!(
            edge_px, bg_rgba,
            "element outline should be drawn into the PNG beside corner mark {}",
            mark.number
        );
    }

    let vp_out = draw_into_viewport_png(
        &base_2x,
        [240.0, 160.0],
        &sample_mark(7, [30.0, 30.0, 160.0, 90.0]),
        &DARK,
        true,
    )
    .expect("draw_into_viewport_png succeeds");
    assert!(vp_out.starts_with(b"\x89PNG\r\n\x1a\n"));

    let err = draw_into_png(
        &base_1x,
        &sample_mark(1, [20.0, 20.0, 60.0, 40.0]),
        Placement::viewport([240.0, 160.0]),
        0.0,
        &LIGHT,
        false,
    );
    assert!(err.is_err());
}

//! Unit tests for drawing shapes (`Box`, `Arrow`, `Pen`), stroke contour building, per-file unfinished draft
//! isolation, and PNG export of every drawn shape.

use rune::{Cx, El, Env, ImageLimits, Runtime, el, encode_png_rgba8, probe_raster, raster_rgba_contain, row};
use rune_kit::KitCx as _;
use vibest_kernel::App;

use super::{
    Layer, Mark, MarkShape, PenSample, Placement, active_preview, badge_rect_for_mark, build_outline, draw_into_png,
    is_drawing, outline_bounds, tag_place,
};
use crate::look;
use crate::theme::{DARK, LIGHT};

fn solid_png(width: u32, height: u32, rgba: [u8; 4]) -> Vec<u8> {
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for _ in 0..(width * height) {
        pixels.extend_from_slice(&rgba);
    }
    encode_png_rgba8(width, height, &pixels).expect("encode fixture PNG")
}

fn sample_pen() -> Vec<PenSample> {
    vec![
        PenSample {
            at: [40.0, 70.0],
            time: 0.00,
        },
        PenSample {
            at: [80.0, 56.0],
            time: 0.02,
        },
        PenSample {
            at: [130.0, 92.0],
            time: 0.04,
        },
        PenSample {
            at: [175.0, 78.0],
            time: 0.06,
        },
    ]
}

#[test]
fn freehand_contour_builds_closed_polygon_within_bounds() {
    let samples = sample_pen();
    let outline = build_outline(&samples, 4.0);
    assert!(outline.len() >= 12, "contour should have smoothed sides and end caps");
    let [x, y, w, h] = outline_bounds(&outline).expect("contour bounds");
    assert!(x <= 40.0 && x + w >= 175.0);
    assert!(y <= 56.0 && y + h >= 92.0);

    let dot = build_outline(&samples[..1], 4.0);
    assert!(dot.len() >= 16);
    let [dx, dy, dw, dh] = outline_bounds(&dot).expect("dot bounds");
    assert!(dx < 40.0 && dx + dw > 40.0);
    assert!(dy < 70.0 && dy + dh > 70.0);
}

#[test]
fn draw_into_png_renders_box_arrow_and_pen_shapes_in_light_and_dark() {
    let base_1x = solid_png(240, 160, [255, 255, 255, 255]);
    let base_2x = solid_png(480, 320, [24, 24, 24, 255]);

    let cases = [
        (
            Mark {
                number: 1,
                rect: [30.0, 20.0, 160.0, 90.0],
                shape: MarkShape::Box {
                    rect: [40.0, 30.0, 140.0, 70.0],
                },
                name: "Box around card".into(),
                text: "Tighter box".into(),
                is_open: false,
                can_widen: false,
            },
            &base_1x,
            1.0_f32,
            &*LIGHT,
            false,
            [255, 255, 255, 255],
            [178.0, 65.0],
        ),
        (
            Mark {
                number: 2,
                rect: [140.0, 30.0, 80.0, 40.0],
                shape: MarkShape::Arrow {
                    from: [40.0, 120.0],
                    to: [180.0, 50.0],
                },
                name: "Arrow to button".into(),
                text: "Brighter button".into(),
                is_open: false,
                can_widen: false,
            },
            &base_2x,
            2.0_f32,
            &*DARK,
            true,
            [24, 24, 24, 255],
            [110.0, 85.0],
        ),
        (
            Mark {
                number: 3,
                rect: [30.0, 40.0, 170.0, 70.0],
                shape: MarkShape::Pen { samples: sample_pen() },
                name: "Line at text".into(),
                text: "Remove this line".into(),
                is_open: false,
                can_widen: false,
            },
            &base_1x,
            1.0_f32,
            &*LIGHT,
            false,
            [255, 255, 255, 255],
            [80.0, 56.0],
        ),
    ];

    for (mark, base, scale, palette, dark, bg_rgba, sample_pt) in cases {
        let placement = Placement::viewport([240.0, 160.0]);
        let out = draw_into_png(base, &mark, placement, scale, palette, dark).expect("draw_into_png succeeds");
        assert!(out.starts_with(b"\x89PNG\r\n\x1a\n"));

        let limits = ImageLimits::new();
        let expected_size = probe_raster(base, limits).expect("probe base").encoded_size;
        let out_size = probe_raster(&out, limits).expect("probe output").encoded_size;
        assert_eq!(out_size, expected_size);

        let (_, _, rgba) = raster_rgba_contain(&out, out_size[0], out_size[1], limits).expect("decode output");
        let px_x = (sample_pt[0] * scale).round() as usize;
        let px_y = (sample_pt[1] * scale).round() as usize;
        let hit = rgba.as_chunks::<4>().0[px_y * (out_size[0] as usize) + px_x];
        assert_ne!(
            hit, bg_rgba,
            "drawn shape for mark {} should paint pixels at {sample_pt:?}",
            mark.number
        );
    }
}

#[test]
fn arrow_and_pen_badges_anchor_at_start_of_stroke() {
    let placement = Placement::viewport([400.0, 300.0]);
    let mut occupied = Vec::new();
    let arrow = Mark {
        number: 1,
        rect: [200.0, 40.0, 120.0, 40.0],
        shape: MarkShape::Arrow {
            from: [60.0, 180.0],
            to: [240.0, 60.0],
        },
        name: "Arrow to button".into(),
        text: "Point here".into(),
        is_open: false,
        can_widen: false,
    };
    let badge = badge_rect_for_mark(&arrow, placement, &mut occupied).expect("arrow badge");
    assert!((badge[0] + badge[2] / 2.0 - 60.0).abs() < 1.0);
    assert!((badge[1] + badge[3] / 2.0 - 180.0).abs() < 1.0);
}

#[test]
fn open_arrow_tag_stands_at_start_not_tip() {
    let placement = Placement::viewport([640.0, 420.0]);
    let right_to_left = Mark {
        number: 2,
        rect: [60.0, 200.0, 140.0, 48.0],
        shape: MarkShape::Arrow {
            from: [420.0, 224.0],
            to: [130.0, 224.0],
        },
        name: "Arrow to button".into(),
        text: String::new(),
        is_open: true,
        can_widen: false,
    };
    let [tx, ty] = tag_place(right_to_left.tag_anchor(), placement, 140.0).expect("right-to-left arrow tag");
    assert!(
        (tx - 420.0).abs() < 1.0,
        "tag should sit at arrow start x=420, not tip x=130: got {tx}"
    );
    assert!(ty < 224.0, "tag should stand above arrow start y=224: got {ty}");

    let bottom_to_top = Mark {
        number: 3,
        rect: [160.0, 60.0, 140.0, 40.0],
        shape: MarkShape::Arrow {
            from: [220.0, 320.0],
            to: [220.0, 80.0],
        },
        name: "Arrow to heading".into(),
        text: String::new(),
        is_open: true,
        can_widen: false,
    };
    let [_, up_y] = tag_place(bottom_to_top.tag_anchor(), placement, 140.0).expect("bottom-to-top arrow tag");
    assert!(
        up_y > 260.0,
        "upward arrow tag should sit near arrow start y=320, not tip y=80: got {up_y}"
    );

    // Rendered Layer places the open tag at the arrow's start rather than over the tip.
    fn view(app: &App, cx: &mut Cx<App>) -> El {
        let mark = Mark {
            number: 2,
            rect: [60.0, 200.0, 140.0, 48.0],
            shape: MarkShape::Arrow {
                from: [420.0, 224.0],
                to: [130.0, 224.0],
            },
            name: "Arrow to button".into(),
            text: String::new(),
            is_open: true,
            can_widen: false,
        };
        let marks = std::slice::from_ref(&mark);
        look::wear(app, cx, |cx| {
            let k = cx.kit();
            el().size(640.0, 420.0).child(
                Layer::new("page-marks", marks, Placement::viewport([640.0, 420.0]))
                    .active(true)
                    .build(&k),
            )
        })
    }
    let app = App::new(&[crate::register]);
    let mut rt = Runtime::new(app, view, (640.0, 420.0), Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    rt.frame(0.0);
    rt.settle_all();
    rt.frame(1.0 / 60.0);
    let tag = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-marks-tag"))
        .expect("open arrow tag");
    assert!(
        tag.rect[0] >= 400.0,
        "rendered arrow tag should sit at arrow start (420), clear of tip (130): {:?}",
        tag.rect
    );
}

#[test]
fn side_by_side_layers_keep_unfinished_drafts_per_file() {
    fn view(app: &App, cx: &mut Cx<App>) -> El {
        look::wear(app, cx, |cx| {
            let k = cx.kit();
            let pane = |panel_key: &'static str, draft_key: &'static str| {
                el().key(panel_key).size(240.0, 200.0).child(
                    Layer::new("page-marks", &[], Placement::viewport([240.0, 200.0]))
                        .draft_key(draft_key)
                        .active(true)
                        .preview(active_preview(app, draft_key))
                        .build(&k),
                )
            };
            row()
                .size(480.0, 200.0)
                .child(pane("left-file", "page-marks-0:/work/a.html"))
                .child(pane("right-file", "page-marks-1:/work/b.html"))
        })
    }

    let app = App::new(&[crate::register]);
    let mut rt = Runtime::new(app, view, (480.0, 200.0), Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    let mut t = 0.0;
    let mut step = |rt: &mut Runtime<App>| {
        rt.frame(t);
        rt.settle_all();
        t += 1.0 / 60.0;
        rt.frame(t);
        t += 1.0 / 60.0;
    };
    step(&mut rt);

    rt.pointer_down(20.0, 20.0);
    step(&mut rt);
    rt.pointer_move(140.0, 110.0);
    step(&mut rt);

    assert!(is_drawing(&rt.state, "page-marks-0:/work/a.html"));
    assert!(!is_drawing(&rt.state, "page-marks-1:/work/b.html"));
    assert!(active_preview(&rt.state, "page-marks-0:/work/a.html").is_some());
    assert!(active_preview(&rt.state, "page-marks-1:/work/b.html").is_none());

    let drafts: Vec<_> = rt
        .elements()
        .into_iter()
        .filter(|el| el.key.as_deref() == Some("page-marks-draft"))
        .collect();
    assert_eq!(drafts.len(), 1, "unfinished draft must appear only on the left file");
    assert!(drafts[0].rect[0] + drafts[0].rect[2] <= 240.0);
}

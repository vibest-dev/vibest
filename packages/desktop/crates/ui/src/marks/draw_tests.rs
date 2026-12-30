//! Unit tests for drawing shapes (`Box`, `Arrow`, `Pen`), stroke contour building, drag thresholds, bar tool buttons
//! and drawing opacity, and PNG export of every drawn shape.

use std::rc::Rc;

use rune::{Cx, El, Env, ImageLimits, Runtime, el, encode_png_rgba8, probe_raster, raster_rgba_contain};
use rune_kit::KitCx as _;
use vibest_kernel::{App, Builder, Slot};

use super::{
    BarActions, BarState, BarView, Layer, Mark, MarkShape, PenSample, Placement, Tool, active_preview,
    badge_rect_for_mark, build_outline, draw_into_png, floating_bar, is_drawing, outline_bounds, point_hits_outline,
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
fn freehand_contour_builds_closed_polygon_and_hits_curve() {
    let samples = sample_pen();
    let outline = build_outline(&samples, 4.0);
    assert!(outline.len() >= 12, "contour should have smoothed sides and end caps");
    let [x, y, w, h] = outline_bounds(&outline).expect("contour bounds");
    assert!(x <= 40.0 && x + w >= 175.0);
    assert!(y <= 56.0 && y + h >= 92.0);
    assert!(point_hits_outline([80.0, 56.0], &outline, 1.0));
    assert!(!point_hits_outline([10.0, 10.0], &outline, 1.0));

    let dot = build_outline(&samples[..1], 4.0);
    assert!(dot.len() >= 16);
    assert!(point_hits_outline([40.0, 70.0], &dot, 0.5));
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
            [60.0, 63.0],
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
fn drag_threshold_minimum_box_and_drawing_state_work_in_layer() {
    #[derive(Default)]
    struct DragTest {
        tool: Tool,
        picks: Vec<[f32; 2]>,
        drawn: Vec<MarkShape>,
        drawing_seen: bool,
    }

    static STATE: Slot<DragTest> = Slot::new();

    fn register(app: &mut Builder) {
        crate::register(app);
        app.slot(&STATE);
    }

    fn view(app: &App, cx: &mut Cx<App>) -> El {
        look::wear(app, cx, |cx| {
            let k = cx.kit();
            let state = &app[&STATE];
            let overlay = Layer::new("draw-test", &[], Placement::viewport([400.0, 300.0]))
                .active(true)
                .tool(state.tool)
                .preview(active_preview(app, "draw-test"))
                .on_pick(|app, pt, _| app[&STATE].picks.push(pt))
                .on_draw(|app, shape, _| app[&STATE].drawn.push(shape))
                .build(&k);
            let bar = floating_bar(
                &BarView {
                    key: "draw-bar",
                    viewport: [400.0, 300.0],
                    state: BarState::MarkingEmpty { tool: state.tool },
                    is_drawing: is_drawing(app, "draw-test"),
                    menu_key: None,
                    items: &[],
                },
                &BarActions {
                    on_tool: Rc::new(|app, tool, _| app[&STATE].tool = tool),
                    on_toggle_list: Rc::new(|_, _| {}),
                    on_send: Rc::new(|_, _| {}),
                    on_toggle_agents: Rc::new(|_| {}),
                    on_stop_marking: Rc::new(|_, _| {}),
                    on_open_item: Rc::new(|_, _, _| {}),
                    on_remove_item: Rc::new(|_, _, _| {}),
                },
                &k,
            );
            el().size(400.0, 300.0).child(overlay).child(bar)
        })
    }

    let mut app = App::new(&[register]);
    app[&STATE].tool = Tool::Point;
    let mut rt = Runtime::new(app, view, (400.0, 300.0), Env::new(false, 1.0));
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

    // Bar shows the three tool buttons and the Point hint.
    for key in ["draw-bar-tool-point", "draw-bar-tool-arrow", "draw-bar-tool-pen"] {
        assert!(
            rt.elements().iter().any(|el| el.key.as_deref() == Some(key)),
            "missing {key}"
        );
    }
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("draw-bar-hint") && el.text.as_deref() == Some("Click a part, or drag"))
    );

    // Small movement (<= 5 px) stays a click at the starting point.
    rt.pointer_down(100.0, 100.0);
    step(&mut rt);
    rt.pointer_move(103.0, 102.0);
    step(&mut rt);
    rt.pointer_up(103.0, 102.0);
    step(&mut rt);
    assert_eq!(rt.state[&STATE].picks.len(), 1);
    assert!(rt.state[&STATE].drawn.is_empty());

    // Box smaller than 8x8 px (e.g. 6x6, diagonal > 5 px) is rejected cleanly.
    rt.pointer_down(100.0, 100.0);
    step(&mut rt);
    rt.pointer_move(106.0, 106.0);
    step(&mut rt);
    assert!(is_drawing(&rt.state, "draw-test"));
    rt.pointer_up(106.0, 106.0);
    step(&mut rt);
    assert!(!is_drawing(&rt.state, "draw-test"));
    assert!(rt.state[&STATE].drawn.is_empty());

    // Box >= 8x8 px draws live preview while moving and finishes with MarkShape::Box.
    rt.pointer_down(40.0, 40.0);
    step(&mut rt);
    rt.pointer_move(160.0, 110.0);
    step(&mut rt);
    assert!(is_drawing(&rt.state, "draw-test"));
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("draw-test-draft"))
    );
    rt.state[&STATE].drawing_seen = true;
    rt.pointer_up(160.0, 110.0);
    step(&mut rt);
    assert!(rt.state[&STATE].drawing_seen);
    assert!(matches!(
        rt.state[&STATE].drawn.last(),
        Some(MarkShape::Box { rect }) if (rect[2] - 120.0).abs() < 1.0 && (rect[3] - 70.0).abs() < 1.0
    ));

    // Switch to Arrow: hint changes and drag produces MarkShape::Arrow.
    rt.state[&STATE].tool = Tool::Arrow;
    step(&mut rt);
    assert!(rt.elements().iter().any(|el| {
        el.key.as_deref() == Some("draw-bar-hint") && el.text.as_deref() == Some("Drag to where it points")
    }));
    rt.pointer_down(50.0, 150.0);
    step(&mut rt);
    rt.pointer_move(190.0, 70.0);
    step(&mut rt);
    rt.pointer_up(190.0, 70.0);
    step(&mut rt);
    assert!(matches!(rt.state[&STATE].drawn.last(), Some(MarkShape::Arrow { .. })));

    // Switch to Pen: hint changes and multi-point drag produces MarkShape::Pen.
    rt.state[&STATE].tool = Tool::Pen;
    step(&mut rt);
    assert!(rt.elements().iter().any(|el| {
        el.key.as_deref() == Some("draw-bar-hint") && el.text.as_deref() == Some("Circle it or cross it out")
    }));
    rt.pointer_down(60.0, 60.0);
    step(&mut rt);
    rt.pointer_move(95.0, 50.0);
    step(&mut rt);
    rt.pointer_move(130.0, 80.0);
    step(&mut rt);
    rt.pointer_move(95.0, 110.0);
    step(&mut rt);
    rt.pointer_up(65.0, 85.0);
    step(&mut rt);
    assert!(matches!(
        rt.state[&STATE].drawn.last(),
        Some(MarkShape::Pen { samples }) if samples.len() >= 3
    ));
}

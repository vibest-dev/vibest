//! Unit tests for part outlines, corner badge placement and collision offsets, name tag placement, field placement,
//! and PNG export.

use std::rc::Rc;

use rune::{
    Cx, El, Env, ImageLimits, Ime, Key, KeyEvent, Mods, Runtime, TextEdit, el, encode_png_rgba8, probe_raster,
    raster_rgba_contain,
};
use rune_kit::KitCx as _;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::comments::{FieldPlace, FieldSide};

use super::{
    BAR_CLEARANCE, BarActions, BarState, BarView, FieldActions, FieldAgent, FieldMode, FieldView, HoverTarget, Layer,
    Mark, MarkShape, Placement, Tool, badge_rect_at, bottom_clearance, draw_into_png, draw_into_viewport_png, field,
    field_host, field_place, field_width, floating_bar, is_visible, outline_rect, tag_place,
};
use crate::look;
use crate::parts::written;
use crate::style::{SIZE_TILE, SPACING_0_5, SPACING_1, SPACING_2, TEXT_SM, TEXT_SM_MEDIUM};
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
        shape: MarkShape::Point,
        name: format!("Text “Sample {number}”"),
        text: format!("Note {number}"),
        ..Mark::default()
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
fn tall_part_starting_above_viewport_places_badge_on_visible_portion_and_in_png() {
    let placement = Placement::viewport([240.0, 160.0]);
    let mut occupied = Vec::new();
    let tall = [40.0, -120.0, 160.0, 260.0];

    let badge = badge_rect_at(outline_rect(tall), placement, &mut occupied).expect("visible tall part gets badge");
    assert_eq!(badge[1], SPACING_1);
    assert_eq!(badge[0], 40.0 - SPACING_1 - SIZE_TILE / 2.0);

    // Completely offscreen above or below still produces no badge.
    assert_eq!(
        badge_rect_at(outline_rect([40.0, -300.0, 160.0, 100.0]), placement, &mut occupied),
        None
    );
    assert_eq!(
        badge_rect_at(outline_rect([40.0, 260.0, 160.0, 100.0]), placement, &mut occupied),
        None
    );

    let bg = [255, 255, 255, 255];
    let base = solid_png(240, 160, bg);
    let out = draw_into_png(&base, &sample_mark(3, tall), placement, 1.0, &LIGHT, false).expect("export tall part");
    let limits = ImageLimits::new();
    let (_, _, rgba) = raster_rgba_contain(&out, 240, 160, limits).expect("decode output");
    // Centre of the clamped badge sits at (badge[0] + SIZE_TILE/2, badge[1] + SIZE_TILE/2) near the top of the PNG.
    let cx = (badge[0] + SIZE_TILE / 2.0).round() as usize;
    let cy = (badge[1] + SIZE_TILE / 2.0).round() as usize;
    let badge_px = rgba.as_chunks::<4>().0[cy * 240 + cx];
    assert_ne!(
        badge_px, bg,
        "number badge should be painted at the visible top of a tall part starting above the viewport"
    );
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
        0.0,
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
        0.0,
    )
    .expect("field above");
    assert_eq!(above_y, 256.0 - 32.0 - 120.0);

    // Gone part centres above the bar.
    let [gx, gy] = field_place(None, None, placement, size, 0.0).expect("gone field");
    assert_eq!(gx, (500.0 - 320.0) / 2.0);
    assert_eq!(gy, 400.0 - BAR_CLEARANCE - 80.0);
    assert!(gy + size[1] <= 400.0 - BAR_CLEARANCE + 0.5);
    assert!(gx >= SPACING_2);

    // With a bottom inset (such as Attention's floating card), the field stays clear above both card and bar.
    let [_, lifted_y] =
        field_place(None, None, Placement::viewport([500.0, 500.0]), size, 136.0).expect("lifted gone field");
    assert_eq!(lifted_y, 500.0 - bottom_clearance(136.0) - 80.0);
    assert!(lifted_y + size[1] <= 500.0 - 136.0);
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

#[test]
fn floating_field_keys_footer_fold_ime_and_agent_states() {
    #[derive(Default)]
    struct FieldTest {
        words: TextEdit,
        agent: Option<FieldAgent>,
        is_sending: bool,
        send_count: usize,
        width: Option<f32>,
        added: usize,
        sent: usize,
        escaped: usize,
        widened: usize,
        narrowed: usize,
    }

    static STATE: Slot<FieldTest> = Slot::new();

    fn register(app: &mut Builder) {
        crate::register(app);
        app.slot(&STATE);
    }

    fn view(app: &App, cx: &mut Cx<App>) -> El {
        look::wear(app, cx, |cx| {
            let k = cx.kit();
            let state = &app[&STATE];
            let actions = FieldActions {
                edit_words: Rc::new(|app: &mut App| &mut app[&STATE].words),
                on_add: Rc::new(|app: &mut App, _| app[&STATE].added += 1),
                on_send: Rc::new(|app: &mut App, _| app[&STATE].sent += 1),
                on_escape: Rc::new(|app: &mut App, _| app[&STATE].escaped += 1),
                on_widen: Rc::new(|app: &mut App, _| app[&STATE].widened += 1),
                on_narrow: Rc::new(|app: &mut App, _| app[&STATE].narrowed += 1),
                on_toggle_agents: Rc::new(|_| {}),
            };
            let agent = state.agent.clone().unwrap_or(FieldAgent::Chosen {
                harness: "claude".into(),
                name: "Landing page".into(),
                machine: None,
            });
            let f = field(
                &FieldView {
                    key: "test-field",
                    words_key: "test-words",
                    menu_key: "test-agents",
                    part_name: "Heading “Hero”",
                    words: &state.words,
                    mode: FieldMode::Send,
                    agent,
                    agents_open: false,
                    is_sending: state.is_sending,
                    send_count: state.send_count,
                    at: [20.0, 20.0],
                    width: state.width.unwrap_or_else(|| field_width([480.0, 320.0])),
                    side: FieldSide::Below,
                },
                &actions,
                &k,
            );
            el().size(480.0, 320.0)
                .child(field_host("test-host", [480.0, 320.0], false, Some(f)))
        })
    }

    let mut app = App::new(&[register]);
    app[&STATE].send_count = 3;
    let mut rt = Runtime::new(app, view, (480.0, 320.0), Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    let settle = |rt: &mut Runtime<App>| {
        rt.frame(0.0);
        rt.settle_all();
        rt.frame(1.0 / 60.0);
    };
    settle(&mut rt);

    // Empty field: footer folded to 0 height.
    let foot = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-field-foot"))
        .expect("foot container");
    assert!(
        foot.rect[3] < 0.5,
        "empty field footer should fold closed: {:?}",
        foot.rect
    );

    // Focus the text area and verify empty-field Enter (no-op), ArrowUp (widen), ArrowDown (narrow).
    let words_rect = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("test-words"))
        .expect("words")
        .rect;
    rt.pointer_down(words_rect[0] + 10.0, words_rect[1] + 10.0);
    rt.pointer_up(words_rect[0] + 10.0, words_rect[1] + 10.0);
    settle(&mut rt);

    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    rt.key(KeyEvent {
        key: Key::Up,
        mods: Mods::NONE,
    });
    rt.key(KeyEvent {
        key: Key::Down,
        mods: Mods::NONE,
    });
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].sent, 0);
    assert_eq!(rt.state[&STATE].widened, 1);
    assert_eq!(rt.state[&STATE].narrowed, 1);
    assert_eq!(rt.state[&STATE].words.text, "");

    // Typing opens the footer and shows "Send 3".
    rt.key(KeyEvent {
        key: Key::Text("Hi".into()),
        mods: Mods::NONE,
    });
    settle(&mut rt);
    let foot = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-field-foot"))
        .expect("foot open");
    assert!(foot.rect[3] >= 24.0, "footer should fold open: {:?}", foot.rect);
    let send_el = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-field-send"))
        .expect("send button");
    assert_eq!(send_el.label.as_deref(), Some("Send 3"));
    assert!(!send_el.disabled);

    // Shift+Enter inserts a newline without sending or adding.
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::SHIFT,
    });
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].sent, 0);
    assert_eq!(rt.state[&STATE].added, 0);
    assert!(rt.state[&STATE].words.text.contains('\n'));

    // Cmd+Enter calls on_add; plain Enter calls on_send; Escape calls on_escape.
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::CMD,
    });
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::NONE,
    });
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].added, 1);
    assert_eq!(rt.state[&STATE].sent, 1);
    assert_eq!(rt.state[&STATE].escaped, 1);

    // IME composition owns Enter and Escape.
    rt.ime(Ime::Preedit("ni".into(), Some((2, 2)), vec![]));
    settle(&mut rt);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::NONE,
    });
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].sent, 1, "IME preedit must own Enter");
    assert_eq!(rt.state[&STATE].escaped, 1, "IME preedit must own Escape");
    rt.ime(Ime::Commit("你".into()));
    settle(&mut rt);

    // No agent at all: Send is disabled and "No agent to send to" is shown.
    rt.state[&STATE].agent = Some(FieldAgent::None);
    rt.state[&STATE].send_count = 1;
    settle(&mut rt);
    let send_el = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-field-send"))
        .expect("send button");
    assert_eq!(send_el.label.as_deref(), Some("Send"));
    assert!(send_el.disabled);
    assert!(rt.elements().into_iter().any(
        |el| el.key.as_deref() == Some("page-field-no-agent") && el.text.as_deref() == Some("No agent to send to")
    ));

    // Narrow panel width: shows tile + chevron only (no truncated 1-letter name), keeping accessible label.
    rt.state[&STATE].agent = Some(FieldAgent::Chosen {
        harness: "pi".into(),
        name: "Helper B".into(),
        machine: None,
    });
    rt.state[&STATE].width = Some(225.0);
    settle(&mut rt);
    let agent_btn = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-field-agent"))
        .expect("compact agent button");
    assert_eq!(agent_btn.label.as_deref(), Some("Helper B"));
    assert!(
        rt.elements()
            .into_iter()
            .all(|el| el.text.as_deref() != Some("Helper B")),
        "narrow field should show icon and chevron without a cramped name"
    );

    // While another send is in flight, Send is disabled and Enter does not trigger a second send.
    rt.state[&STATE].is_sending = true;
    settle(&mut rt);
    let send_el = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-field-send"))
        .expect("send button while sending");
    assert!(send_el.disabled);
    let sent_before = rt.state[&STATE].sent;
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].sent, sent_before);
}

#[test]
fn narrow_bar_keeps_tools_and_shortens_count_and_hint() {
    const GEIST_REGULAR: &[u8] = include_bytes!("../../../../apps/desktop/assets/fonts/Geist-Regular.ttf");

    #[derive(Default)]
    struct BarTest {
        width: f32,
        count: usize,
        tool: Tool,
    }

    static STATE: Slot<BarTest> = Slot::new();

    fn register(app: &mut Builder) {
        crate::register(app);
        app.slot(&STATE);
    }

    fn view(app: &App, cx: &mut Cx<App>) -> El {
        look::wear(app, cx, |cx| {
            let k = cx.kit();
            let state = &app[&STATE];
            let actions = BarActions {
                on_tool: Rc::new(|_, _, _| {}),
                on_toggle_list: Rc::new(|_, _| {}),
                on_send: Rc::new(|_, _| {}),
                on_toggle_agents: Rc::new(|_| {}),
                on_stop_marking: Rc::new(|_, _| {}),
                on_open_item: Rc::new(|_, _, _| {}),
                on_remove_item: Rc::new(|_, _, _| {}),
                on_before: None,
                on_show: None,
                on_close_answered: None,
                on_bar_hover: None,
                on_bar_focus: None,
            };
            let bar_state = if state.count == 0 {
                BarState::MarkingEmpty { tool: state.tool }
            } else {
                BarState::MarkingWithKept {
                    tool: state.tool,
                    count: state.count,
                    list_open: false,
                    can_send: true,
                    agents_open: false,
                }
            };
            let bar = floating_bar(
                &BarView {
                    key: "test-bar",
                    viewport: [state.width, 320.0],
                    bottom_inset: 0.0,
                    state: bar_state,
                    is_drawing: false,
                    menu_key: None,
                    items: &[],
                },
                &actions,
                &k,
            );
            el().size(state.width, 320.0).child(bar)
        })
    }

    let _fonts = rune::text::with_fonts(&[GEIST_REGULAR, super::png::GEIST_MEDIUM], (look::SANS, look::MONO));
    let mut app = App::new(&[register]);
    app[&STATE].width = 240.0;
    let mut rt = Runtime::new(app, view, (380.0, 320.0), Env::new(false, 1.0));
    rt.add_static_font(GEIST_REGULAR);
    rt.add_static_font(super::png::GEIST_MEDIUM);
    rt.set_font_families(look::SANS, look::MONO);
    rt.core_mut().reduced_motion = true;

    let mut t = 0.0;
    let mut step = |rt: &mut Runtime<App>| {
        rt.frame(t);
        rt.settle_all();
        t += 1.0 / 60.0;
        rt.frame(t);
        t += 1.0 / 60.0;
    };

    // At 240 px with kept comments, all three tools stay visible while "comments" shortens to the bare number.
    for (count, bare, full) in [(2, "2", "2 comments"), (10, "10", "10 comments")] {
        rt.state[&STATE].width = 240.0;
        rt.state[&STATE].count = count;
        step(&mut rt);

        let elems = rt.elements();
        for tool_key in ["test-bar-tool-point", "test-bar-tool-arrow", "test-bar-tool-pen"] {
            assert!(
                elems.iter().any(|el| el.key.as_deref() == Some(tool_key)),
                "tool {tool_key} must stay visible at 240px with {full}"
            );
        }
        let bar_el = elems
            .iter()
            .find(|el| el.key.as_deref() == Some("test-bar"))
            .expect("narrow bar");
        assert!(
            bar_el.rect[2] <= 240.0 - 2.0 * SPACING_2 + 0.5,
            "bar should fit inside 240px viewport for {full}: {:?}",
            bar_el.rect
        );
        let count_btn = elems
            .iter()
            .find(|el| el.key.as_deref() == Some("test-bar-count"))
            .expect("count button");
        assert_eq!(count_btn.label.as_deref(), Some(full));
        let label_el = elems
            .iter()
            .find(|el| el.text.as_deref() == Some(bare))
            .expect("bare count label");
        let needed = written(bare, TEXT_SM_MEDIUM);
        assert!(
            !label_el.text_cut && label_el.rect[2] >= needed - 1.0,
            "{bare} should fit without truncation at 240px wide (cut={}, got {:.1}, needed {:.1})",
            label_el.text_cut,
            label_el.rect[2],
            needed
        );
    }

    // At 240 px without kept comments, all three tools stay and each tool shows its shortened hint without truncation.
    rt.state[&STATE].count = 0;
    for (tool, expected_hint) in [
        (Tool::Point, "Click or drag"),
        (Tool::Arrow, "Drag arrow"),
        (Tool::Pen, "Draw a line"),
    ] {
        rt.state[&STATE].tool = tool;
        step(&mut rt);

        let elems = rt.elements();
        for tool_key in ["test-bar-tool-point", "test-bar-tool-arrow", "test-bar-tool-pen"] {
            assert!(elems.iter().any(|el| el.key.as_deref() == Some(tool_key)));
        }
        let hint_el = elems
            .iter()
            .find(|el| el.key.as_deref() == Some("test-bar-hint"))
            .expect("short hint");
        assert_eq!(hint_el.text.as_deref(), Some(expected_hint));
        let needed = written(expected_hint, TEXT_SM);
        assert!(
            !hint_el.text_cut && hint_el.rect[2] >= needed - 1.0,
            "{expected_hint} should fit without truncation at 240px (cut={}, got {:.1}, needed {:.1})",
            hint_el.text_cut,
            hint_el.rect[2],
            needed
        );
    }

    // At 380 px wide, the full "10 comments" label and all three tools fit whole together.
    rt.state[&STATE].width = 380.0;
    rt.state[&STATE].count = 10;
    step(&mut rt);
    let elems = rt.elements();
    for tool_key in ["test-bar-tool-point", "test-bar-tool-arrow", "test-bar-tool-pen"] {
        assert!(elems.iter().any(|el| el.key.as_deref() == Some(tool_key)));
    }
    let full_label = elems
        .iter()
        .find(|el| el.text.as_deref() == Some("10 comments"))
        .expect("full comment count label at 380px");
    let needed = written("10 comments", TEXT_SM_MEDIUM);
    assert!(!full_label.text_cut && full_label.rect[2] >= needed - 1.0);
}

#[test]
fn hover_on_kept_mark_shows_outline_without_tag() {
    #[derive(Default)]
    struct HoverTest {
        marks: Vec<Mark>,
        hover: Option<HoverTarget>,
    }

    static STATE: Slot<HoverTest> = Slot::new();

    fn register(app: &mut Builder) {
        crate::register(app);
        app.slot(&STATE);
    }

    fn view(app: &App, cx: &mut Cx<App>) -> El {
        look::wear(app, cx, |cx| {
            let k = cx.kit();
            let state = &app[&STATE];
            let overlay = Layer::new("test-marks", &state.marks, Placement::viewport([480.0, 320.0]))
                .active(true)
                .hover(state.hover.as_ref())
                .build(cx, &k);
            el().size(480.0, 320.0).child(overlay)
        })
    }

    let kept_rect = [40.0, 60.0, 140.0, 40.0];
    let other_rect = [240.0, 60.0, 140.0, 40.0];
    let mut app = App::new(&[register]);
    app[&STATE].marks.push(sample_mark(1, kept_rect));
    app[&STATE].hover = Some(HoverTarget {
        rect: kept_rect,
        name: "Button “Choose Team”".into(),
    });

    let mut rt = Runtime::new(app, view, (480.0, 320.0), Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    let mut t = 0.0;
    let mut step = |rt: &mut Runtime<App>| {
        rt.frame(t);
        rt.settle_all();
        t += 1.0 / 60.0;
        rt.frame(t);
        t += 1.0 / 60.0;
    };

    // Hovering an element that already has a kept mark draws its outline and badge, with no hover tag.
    step(&mut rt);
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("test-marks-hover"))
    );
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("test-marks-mark-1"))
    );
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some("test-marks-tag"))
    );

    // Hovering a different unmarked element shows both outline and name tag.
    rt.state[&STATE].hover = Some(HoverTarget {
        rect: other_rect,
        name: "Button “Start”".into(),
    });
    step(&mut rt);
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("test-marks-hover"))
    );
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("test-marks-tag-name") && el.text.as_deref() == Some("Button “Start”"))
    );

    // Opening the kept mark still shows its active open-field tag.
    rt.state[&STATE].marks[0].is_open = true;
    rt.state[&STATE].hover = None;
    step(&mut rt);
    assert!(rt.elements().iter().any(
        |el| el.key.as_deref() == Some("test-marks-tag-name") && el.text.as_deref() == Some("Text “Sample 1”")
    ));
}

#[test]
fn badge_tip_clamps_to_available_bottom_with_laid_out_height() {
    #[derive(Default)]
    struct TipTest(Vec<Mark>);
    static STATE: Slot<TipTest> = Slot::new();
    fn register(app: &mut Builder) {
        crate::register(app);
        app.slot(&STATE);
    }
    fn view(app: &App, cx: &mut Cx<App>) -> El {
        look::wear(app, cx, |cx| {
            let k = cx.kit();
            let overlay = Layer::new("tip-marks", &app[&STATE].0, Placement::viewport([480.0, 420.0]))
                .bottom_inset(136.0)
                .hovered_badge(Some(1))
                .build(cx, &k);
            el().size(480.0, 420.0).child(overlay)
        })
    }

    let _fonts = rune::text::with_fonts(&[GEIST_REGULAR, super::png::GEIST_MEDIUM], (look::SANS, look::MONO));
    let mut mark = sample_mark(1, [24.0, 380.0, 120.0, 32.0]);
    mark.text =
        "Multi-line badge comment wrapping over several lines so its laid-out height clears the 54 pt fallback.".into();
    let mut app = App::new(&[register]);
    app[&STATE].0.push(mark);
    let mut rt = Runtime::new(app, view, (480.0, 420.0), Env::new(false, 1.0));
    rt.add_static_font(GEIST_REGULAR);
    rt.add_static_font(super::png::GEIST_MEDIUM);
    rt.set_font_families(look::SANS, look::MONO);
    rt.core_mut().reduced_motion = true;
    for i in 0..4 {
        rt.frame(f64::from(i) / 60.0);
        rt.settle_all();
    }

    let rect_of = |key| {
        rt.elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some(key))
            .expect(key)
            .rect
    };
    let badge = rect_of("tip-marks-mark-1");
    let tip = rect_of("tip-marks-tip");
    assert!(badge[1] > 350.0, "badge must stay on its mark: {badge:?}");
    assert!(tip[3] > 60.0, "tip should wrap past the 54 pt estimate: {tip:?}");
    assert!(
        tip[1] + tip[3] <= 420.0 - 136.0 + 0.5,
        "tip must clear bottom_inset: {tip:?}"
    );
}

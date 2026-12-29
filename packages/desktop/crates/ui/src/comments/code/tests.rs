use std::rc::Rc;

use rune::{Cx, Env, Key, KeyEvent, Mods, PhysicalInput, Runtime, el};
use rune_kit::code_editor::{CodeEditor, CodeLayoutHandle, GutterEvent, GutterPhase};
use rune_kit::line_selection::{Column, LineEvent};
use vibest_kernel::{Builder, Slot};
use vibest_state::comments::Comment;

use super::*;
use crate::style::TEXT_SM;

fn dummy_actions() -> CommentActions {
    CommentActions {
        edit_words: Rc::new(|_| unreachable!()),
        keep: Rc::new(|_| {}),
        cancel: Rc::new(|_| {}),
        cancel_escape: Rc::new(|_, _| {}),
        edit: Rc::new(|_, _, _| {}),
        remove: Rc::new(|_, _| {}),
        open: Rc::new(|_, _, _| {}),
        toggle_list: Rc::new(|_| {}),
        toggle_agents: Rc::new(|_| {}),
        send: Rc::new(|_| {}),
    }
}

#[test]
fn line_index_matches_line_count_gutter_lines_and_byte_ranges() {
    for sample in ["", "\n", "\n\n", "one", "one\n", "one\ntwo\nthree", "a\r\nb\r\n"] {
        let idx = LineIndex::new(sample);
        assert_eq!(idx.line_count(), sample.lines().count(), "sample={sample:?}");
        assert_eq!(
            idx.gutter_line_count(),
            sample.bytes().filter(|&b| b == b'\n').count() + 1,
            "sample={sample:?}"
        );
    }
    let text = "one\ntwo\nthree\n";
    let idx = LineIndex::new(text);
    assert_eq!(idx.line_count(), 3);
    assert_eq!(idx.gutter_line_count(), 4);
    assert_eq!(idx.line_start(0), 0);
    assert_eq!(idx.line_start(1), 4);
    assert_eq!(idx.line_start(2), 8);
    assert_eq!(idx.line_start(9), text.len());
    assert_eq!(&text[idx.byte_range(&(2..=2))], "two\n");
    assert_eq!(&text[idx.byte_range(&(2..=9))], "two\nthree\n");
    assert_eq!(idx.byte_range(&(9..=9)), text.len()..text.len());
    assert_eq!(idx.byte_to_line(0), 0);
    assert_eq!(idx.byte_to_line(4), 1);
    assert_eq!(idx.byte_to_line(10), 2);
}

#[test]
fn gutter_selection_drives_comment_range_and_plus_button_lines() {
    let mut selection = LineSelection::<u32>::default();
    assert_eq!(comment_range_for(&selection, 4, 7), Some(5..=5));
    assert_eq!(plus_lines(Some(4), &selection, 7), vec![4]);
    assert!(plus_lines(Some(7), &selection, 7).is_empty());

    // Drag from line 5 to line 6: suppressed while dragging, then exposes line 6 and comments on 5..=6.
    let _ = selection.step(
        LineEvent::Press {
            at: 5,
            column: Column::Numbers,
            shift: false,
        },
        |&n| Some(n),
    );
    let _ = selection.step(LineEvent::Move { at: 6 }, |_| None);
    assert!(plus_lines(Some(5), &selection, 7).is_empty());
    let _ = selection.step(LineEvent::Release, |_| None);

    assert_eq!(selected_line_range(&selection, 7), Some(5..=6));
    assert_eq!(comment_range_for(&selection, 4, 7), Some(5..=6));
    assert_eq!(comment_range_for(&selection, 5, 7), Some(5..=6));
    assert_eq!(comment_range_for(&selection, 1, 7), Some(2..=2));
    assert_eq!(plus_lines(Some(1), &selection, 7), vec![1, 5]);
    assert_eq!(plus_lines(Some(5), &selection, 7), vec![5]);
}

#[test]
fn code_rooms_place_cards_and_editors_and_omit_lines_hidden_in_collapsed_folds() {
    let text = "fn main() {\n    one();\n    two();\n}\n";
    let mut comment = Comment::on_text_lines("main.rs".into(), 2..=3, text).unwrap();
    comment.text = "Check both calls.".into();
    let mut review = Review {
        writing: Some(comment),
        ..Review::default()
    };
    review.keep_writing();
    review.writing = Some(Comment::on_text_lines("main.rs".into(), 1..=1, text).unwrap());

    let mut places = HashMap::new();
    for item in review.all() {
        if let Some(place) = item.place_in_text(text, None) {
            places.insert(item.id, place);
        }
    }
    let kit = Kit::neutral(false);
    let state = CommentBox::default();
    let heights = HashMap::new();
    let actions = dummy_actions();

    let (rooms, placed) = code_rooms(
        Some(&review),
        &places,
        &[],
        &state,
        &heights,
        None,
        TEXT_SM,
        &actions,
        |_, _, _, _| {},
        &kit,
    );
    assert!(placed);
    assert_eq!(rooms.len(), 2);
    assert_eq!(rooms[0].line, 2);
    assert_eq!(rooms[1].line, 0);

    // Collapsing lines 0..=2 hides line 2 (saved card) while keeping line 0 (fold header, editor).
    let collapsed = [FoldRange::collapsed(0, 2)];
    let (rooms, placed) = code_rooms(
        Some(&review),
        &places,
        &collapsed,
        &state,
        &heights,
        None,
        TEXT_SM,
        &actions,
        |_, _, _, _| {},
        &kit,
    );
    assert!(placed);
    assert_eq!(rooms.len(), 1);
    assert_eq!(rooms[0].line, 0);

    // Moving the editor onto hidden line 2 reports writing_placed = false so the bottom bar shows it.
    review.writing = Some(Comment::on_text_lines("main.rs".into(), 2..=2, text).unwrap());
    places.insert(0, Place::TextLines(2..=2));
    assert!(!is_writing_placed(&review, &places, &collapsed));
}

#[test]
fn scroll_and_line_conversions_count_visible_rooms_and_ignore_folded_ones() {
    let src = (1..=12).map(|n| format!("line {n}")).collect::<Vec<_>>().join("\n");
    let code = TextEdit::new(&src);
    let kit = Kit::neutral(false);
    let pad_y = 8.0;

    // Two cards on line 1 (1-based line 2) and one card on line 4 (1-based line 5).
    let mut review = Review::default();
    for (id, line) in [(1, 2), (2, 2), (3, 5)] {
        let mut comment = Comment::on_text_lines("a.log".into(), line..=line, &src).unwrap();
        comment.id = id;
        comment.text = format!("note {id}");
        review.comments.push(comment);
    }
    let mut places = HashMap::new();
    for comment in &review.comments {
        places.insert(comment.id, comment.place_in_text(&src, None).unwrap());
    }
    let heights = HashMap::from([((1, false), 60.0), ((2, false), 40.0), ((3, false), 90.0)]);
    let spans = visible_room_spans(Some(&review), &places, &[], &heights);
    assert_eq!(spans, vec![(1, 100.0), (4, 90.0)]);

    let handle = CodeLayoutHandle::new();
    drop(
        CodeEditor::new(&code)
            .padding(8.0, pad_y)
            .layout_handle(&handle)
            .build(&kit),
    );
    let snap = handle.snapshot().unwrap();
    let row7_y = snap.visible_line_for_source(7).unwrap().y;
    let line1 = snap.visible_line_for_source(1).unwrap();

    // Line 7 sits below both rooms (100 + 90 = 190 pt).
    let expected_y = pad_y + row7_y + 190.0;
    assert!((scroll_y_for_line(&snap, 7, 0.0, &spans) - expected_y).abs() < 0.5);
    assert!((scroll_y_for_line(&snap, 7, 120.0, &spans) - (expected_y - 120.0)).abs() < 0.5);
    // Round-trip back from visual scroll_y to 0-based source line.
    assert_eq!(line_at_scroll_y(&snap, expected_y + 1.0, &spans), 7);
    // Landing inside the 100 pt room under line 1 maps back to line 1.
    let inside_room_1 = pad_y + line1.y + line1.height + 50.0;
    assert_eq!(line_at_scroll_y(&snap, inside_room_1, &spans), 1);
    // Landing right after the 100 pt room hits line 2.
    let line_2_y = pad_y + line1.y + line1.height + 100.0 + 1.0;
    assert_eq!(line_at_scroll_y(&snap, line_2_y, &spans), 2);

    // Collapsing lines 0..=2 hides line 1's 100 pt room, leaving only line 4's 90 pt room.
    let collapsed = [FoldRange::collapsed(0, 2)];
    let folded_spans = visible_room_spans(Some(&review), &places, &collapsed, &heights);
    assert_eq!(folded_spans, vec![(4, 90.0)]);
    let folded_handle = CodeLayoutHandle::new();
    drop(
        CodeEditor::new(&code)
            .padding(8.0, pad_y)
            .folds(&collapsed)
            .layout_handle(&folded_handle)
            .build(&kit),
    );
    let folded_snap = folded_handle.snapshot().unwrap();
    let folded_row7_y = folded_snap.visible_line_for_source(7).unwrap().y;
    assert!(folded_row7_y < row7_y);
    let folded_y = pad_y + folded_row7_y + 90.0;
    assert!((scroll_y_for_line(&folded_snap, 7, 0.0, &folded_spans) - folded_y).abs() < 0.5);
    assert_eq!(line_at_scroll_y(&folded_snap, folded_y + 1.0, &folded_spans), 7);
}

#[test]
fn gutter_drag_and_plus_claim_keep_editor_focus_and_text_selection() {
    #[derive(Default)]
    struct TestState {
        code: TextEdit,
        lines: LineIndex,
        hovered: Option<usize>,
        selection: LineSelection<u32>,
        commented: Vec<RangeInclusive<usize>>,
    }
    static STATE: Slot<TestState> = Slot::new();

    fn register(app: &mut Builder) {
        app.slot(&STATE);
    }

    fn claim_gutter(part: &mut El) {
        if part.key_ref() == Some("gutter") {
            *part = std::mem::replace(part, el()).claims_drag_axis(false);
            return;
        }
        for child in &mut part.children {
            claim_gutter(child);
        }
    }

    fn view(app: &App, _: &mut Cx<App>) -> El {
        let k = Kit::neutral(false);
        let p = k.ext::<Palette>();
        let state = &app[&STATE];
        let count = state.lines.line_count();
        let mut ed = CodeEditor::new(&state.code)
            .width(Some(320.0))
            .rows(6)
            .read_only(true)
            .on_edit(|app: &mut App| &mut app[&STATE].code)
            .on_gutter_press(|app: &mut App, ev: GutterEvent, _| {
                let count = app[&STATE].lines.line_count();
                if count == 0 || (ev.phase == GutterPhase::Down && ev.line >= count) {
                    return true;
                }
                let clamped = GutterEvent {
                    line: ev.line.min(count - 1),
                    anchor_line: ev.anchor_line.min(count - 1),
                    ..ev
                };
                if ev.phase == GutterPhase::Up {
                    let unselect = clamped.line == clamped.anchor_line
                        && matches!(app[&STATE].selection, LineSelection::Unselecting { .. });
                    if unselect {
                        app[&STATE].selection = LineSelection::default();
                        let caret = app[&STATE].code.focus;
                        app[&STATE].code.set_caret(caret);
                    } else {
                        let synced = lines_of_edit_selection(&app[&STATE].code, &app[&STATE].lines);
                        let _ = app[&STATE].selection.step(LineEvent::Set(synced), |_| None);
                    }
                } else {
                    let _ = app[&STATE].selection.step(clamped.to_line_event(), |&n| Some(n));
                }
                false
            })
            .on_line_hover(|app: &mut App, line: Option<usize>, tx: &mut Tx| {
                let next = line.filter(|&line| line < app[&STATE].lines.line_count());
                if app[&STATE].hovered != next {
                    app[&STATE].hovered = next;
                } else {
                    tx.live_only();
                }
            })
            .on_key(|app: &mut App, event: &KeyEvent, _| {
                let count = app[&STATE].lines.line_count();
                let Some(range) = selected_line_range(&app[&STATE].selection, count) else {
                    return false;
                };
                match event.key {
                    Key::Enter => {
                        app[&STATE].commented.push(range);
                        app[&STATE].selection = LineSelection::default();
                        true
                    }
                    Key::Escape => {
                        app[&STATE].selection = LineSelection::default();
                        let pos = app[&STATE].code.focus;
                        app[&STATE].code.set_caret(pos);
                        true
                    }
                    _ => false,
                }
            });
        for line in plus_lines(state.hovered, &state.selection, count) {
            let button = plus_button(line, &k, &p, move |app: &mut App, _| {
                let count = app[&STATE].lines.line_count();
                if let Some(range) = comment_range_for(&app[&STATE].selection, line, count) {
                    app[&STATE].commented.push(range);
                }
            });
            ed = ed.line_button(line, button);
        }
        let mut built = ed.build(&k);
        claim_gutter(&mut built);
        built
    }

    let src = "one\ntwo\nthree\nfour\nfive\nsix\n";
    let mut app = App::new(&[register]);
    app[&STATE].code = TextEdit::new(src);
    app[&STATE].lines = LineIndex::new(src);

    let mut rt = Runtime::new(app, view, (360.0, 280.0), Env::new(true, 1.0));
    let settle = |rt: &mut Runtime<App>| {
        rt.frame(0.0);
        rt.settle_all();
        rt.frame(1.0 / 60.0);
    };
    settle(&mut rt);

    // Hover line 2 (0-based 1) so code-plus-2 mounts, then drag vertically from code-plus-2 onto line 3.
    let line_h = Kit::neutral(false).ty.mono.line_px();
    let gutter = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("gutter"))
        .unwrap()
        .rect;
    rt.pointer_move(gutter[0] + 10.0, gutter[1] + 8.0 + line_h * 1.5);
    settle(&mut rt);
    let plus2 = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("code-plus-2"))
        .unwrap()
        .rect;
    let start = (plus2[0] + plus2[2] * 0.5, plus2[1] + plus2[3] * 0.5);
    let end = (start.0, start.1 + line_h);
    rt.pointer_down(start.0, start.1);
    rt.frame(1.0 / 60.0);
    rt.pointer_move(end.0, end.1);
    rt.frame(1.0 / 60.0);
    rt.pointer_up(end.0, end.1);
    settle(&mut rt);

    assert!(rt.state[&STATE].commented.is_empty(), "drag must not fire plus click");
    assert!(
        rt.state[&STATE].code.focused,
        "gutter drag must focus editor for Cmd+C / Enter / Escape"
    );
    assert_eq!(rt.state[&STATE].code.selected(), "two\nthree\n");
    assert_eq!(selected_line_range(&rt.state[&STATE].selection, 6), Some(2..=3));

    // Dragging 5..=6 then Shift+clicking line 3 keeps editor and comment selection on the same 3..=5 range.
    rt.pointer_down(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 4.5);
    rt.frame(1.0 / 60.0);
    rt.pointer_move(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 5.5);
    rt.frame(1.0 / 60.0);
    rt.pointer_up(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 5.5);
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].code.selected(), "five\nsix\n");
    assert_eq!(selected_line_range(&rt.state[&STATE].selection, 6), Some(5..=6));

    rt.physical_input(PhysicalInput::Modifiers(Mods::SHIFT));
    rt.pointer_down(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 2.5);
    rt.frame(1.0 / 60.0);
    rt.pointer_up(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 2.5);
    rt.physical_input(PhysicalInput::Modifiers(Mods::NONE));
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].code.selected(), "three\nfour\nfive\n");
    assert_eq!(selected_line_range(&rt.state[&STATE].selection, 6), Some(3..=5));

    // Escape clears both line_selection and editor selection.
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::NONE,
    });
    settle(&mut rt);
    assert_eq!(selected_line_range(&rt.state[&STATE].selection, 6), None);
    assert_eq!(rt.state[&STATE].code.selected(), "");

    // Drag again and press Enter to comment on lines 2..=3 directly from the keyboard.
    rt.pointer_down(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 1.5);
    rt.frame(1.0 / 60.0);
    rt.pointer_move(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 2.5);
    rt.frame(1.0 / 60.0);
    rt.pointer_up(gutter[0] + 8.0, gutter[1] + 8.0 + line_h * 2.5);
    settle(&mut rt);
    assert_eq!(rt.state[&STATE].code.selected(), "two\nthree\n");

    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    settle(&mut rt);
    let expected = 2..=3;
    assert_eq!(rt.state[&STATE].commented, [expected]);
}

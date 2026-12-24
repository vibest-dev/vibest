//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/vt.rs), Apache-2.0.

use super::*;

#[test]
fn keyboard_selection_tracks_history_while_output_arrives() {
    let mut vt = engine(20, 4);
    for line in 0..12 {
        vt.write(format!("line {line:02}\r\n").as_bytes());
    }
    assert_eq!(vt.cursor_position(), Some(CellPosition { row: 12, col: 0 }));
    vt.select_at(None, "cell").unwrap();
    vt.adjust_selection("left").unwrap();
    assert_eq!(
        vt.selection_positions().unwrap(),
        SelectionPositions {
            start: CellPosition { row: 12, col: 0 },
            end: CellPosition { row: 11, col: 6 },
        }
    );
    vt.adjust_selection("up").unwrap();
    vt.write(b"more output\r\n");
    vt.adjust_selection("page_up").unwrap();
    let selected = vt.selection_positions().unwrap();
    assert_eq!(selected.start, CellPosition { row: 12, col: 0 });
    assert_eq!(selected.end, CellPosition { row: 6, col: 6 });
    assert!(u64::from(selected.end.row) >= vt.scrollbar().offset);
    assert!(u64::from(selected.end.row) < vt.scrollbar().offset + vt.scrollbar().len);
    assert_eq!(
        vt.selection_text().as_deref(),
        Some("6\nline 07\nline 08\nline 09\nline 10\nline 11\nm")
    );
    vt.adjust_selection("page_down").unwrap();
    vt.adjust_selection("down").unwrap();
    vt.adjust_selection("line_start").unwrap();
    assert_eq!(vt.selection_positions().unwrap().end, CellPosition { row: 11, col: 0 });
    vt.adjust_selection("line_end").unwrap();
    assert_eq!(vt.selection_positions().unwrap().end, CellPosition { row: 11, col: 19 });
    vt.adjust_selection("home").unwrap();
    assert_eq!(vt.selection_positions().unwrap().end, CellPosition { row: 0, col: 0 });
    vt.adjust_selection("end").unwrap();
    assert_eq!(vt.selection_positions().unwrap().end, CellPosition { row: 12, col: 19 });
    vt.clear_selection();
    assert_eq!(vt.selection_positions(), None);
    assert!(vt.adjust_selection("left").unwrap_err().contains("Nothing is selected"));
}

#[test]
fn shift_click_extends_the_selection_from_its_start() {
    let mut vt = engine(20, 3);
    vt.write(b"first line\r\nsecond line\r\nthird");
    assert!(!vt.extend_selection(3, 1), "nothing to extend without a selection");
    vt.select_at(Some(CellPosition { row: 0, col: 6 }), "cell").unwrap();
    assert!(vt.extend_selection(5, 1));
    assert_eq!(
        vt.selection_positions().unwrap(),
        SelectionPositions {
            start: CellPosition { row: 0, col: 6 },
            end: CellPosition { row: 1, col: 5 },
        }
    );
    assert_eq!(vt.selection_text().as_deref(), Some("line\nsecond"));
    // Clicking before the start reverses it; the start stays put.
    assert!(vt.extend_selection(0, 0));
    assert_eq!(vt.selection_text().as_deref(), Some("first l"));
    // Past the grid, the end clamps to the last cell.
    assert!(vt.extend_selection(99, 99));
    assert_eq!(vt.selection_positions().unwrap().end, CellPosition { row: 2, col: 19 });
}

#[test]
fn keyboard_selection_matches_mouse_words_lines_and_highlights() {
    let mut vt = engine(30, 3);
    vt.write("hello 日本語\r\nsecond line".as_bytes());
    let at = Some(CellPosition { row: 0, col: 1 });
    vt.select_at(at, "word").unwrap();
    assert_eq!(vt.selection_text().as_deref(), Some("hello"));
    let word = vt.selection_positions();
    for _ in 0..2 {
        vt.select(Select::Press, 1, 0, 14.0, 5.0, 10.0, 60.0);
        vt.select(Select::Release, 1, 0, 14.0, 5.0, 10.0, 60.0);
    }
    assert_eq!(vt.selection_positions(), word);
    vt.select_at(at, "line").unwrap();
    assert_eq!(vt.selection_text().as_deref(), Some("hello 日本語"));
    let line = vt.selection_positions();
    vt.select(Select::Press, 1, 0, 14.0, 5.0, 10.0, 60.0);
    vt.select(Select::Release, 1, 0, 14.0, 5.0, 10.0, 60.0);
    assert_eq!(vt.selection_positions(), line);
    vt.select_at(Some(CellPosition { row: 1, col: 0 }), "cell").unwrap();
    vt.adjust_selection("right").unwrap();
    assert_eq!(vt.selection_text().as_deref(), Some("se"));
    let frame = vt.frame();
    assert_eq!(frame.rows[1][0].painted_bg(), Some(theme().selection_bg));
    assert_eq!(frame.rows[1][1].painted_bg(), Some(theme().selection_bg));
    assert_ne!(frame.rows[1][2].painted_bg(), Some(theme().selection_bg));
    let selected = vt.selection_positions();
    assert!(vt.select_at(Some(CellPosition { row: 100, col: 0 }), "cell").is_err());
    assert!(vt.select_at(at, "invalid").is_err());
    assert!(vt.adjust_selection("word").is_err());
    assert_eq!(vt.selection_positions(), selected);
    vt.write(b"\x1b[?1049h\x1b[H");
    assert_eq!(vt.cursor_position().unwrap().row, 0);
    assert_eq!(vt.selection_positions(), None);
    vt.select_at(None, "cell").unwrap();
    vt.adjust_selection("home").unwrap();
    assert_eq!(vt.selection_positions().unwrap().end.row, 0);
}

#[test]
fn repeated_clicks_select_words_then_lines() {
    let mut vt = engine(30, 3);
    vt.write(b"hello world\r\nsecond line");
    for (x, expected) in [(12.0, None), (14.0, Some("hello")), (13.0, Some("hello world"))] {
        vt.select(Select::Press, 1, 0, x, 5.0, 10.0, 60.0);
        vt.select(Select::Release, 1, 0, x, 5.0, 10.0, 60.0);
        assert_eq!(vt.selection_text().as_deref(), expected);
    }
    // A nearby cell outside the pixel tolerance starts a new gesture.
    vt.select(Select::Press, 2, 0, 27.0, 5.0, 10.0, 60.0);
    vt.select(Select::Release, 2, 0, 27.0, 5.0, 10.0, 60.0);
    assert_eq!(vt.selection_text(), None);
}

#[test]
fn a_selection_shown_while_dragging_matches_the_rows_it_covers() {
    let mut vt = engine(20, 6);
    vt.write(b"aaaa\r\nbbbb\r\ncccc\r\ndddd\r\neeee\r\n");
    let highlighted = |f: &Frame| {
        f.rows
            .iter()
            .map(|r| r.iter().any(|c| c.painted_bg() == Some(theme().selection_bg)))
            .collect::<Vec<_>>()
    };
    vt.frame();
    vt.select(Select::Press, 0, 0, 1.0, 5.0, 10.0, 20.0);
    for row in 1..5 {
        vt.select(Select::Drag, 2, row, 25.0, row as f32 * 20.0 + 5.0, 10.0, 20.0);
        vt.frame();
    }
    vt.select(Select::Drag, 2, 1, 25.0, 25.0, 10.0, 20.0);
    assert_eq!(
        highlighted(&vt.frame()),
        [true, true, false, false, false, false],
        "back up to row 1"
    );
}

#[test]
fn a_drag_ends_under_the_pointer_with_fractional_cells() {
    // At zoom 1.3 a cell is 9.75 px wide: the selection must end where the
    // pointer is, not run ahead of it as x grows.
    let mut vt = engine(80, 2);
    let line: String = (0..80).map(|i| char::from(b'a' + (i % 26) as u8)).collect();
    vt.write(line.as_bytes());
    let cw = 9.75;
    let x = 39.0 * cw + 6.0; // past the middle of column 39
    vt.select(Select::Press, 0, 0, 1.0, 5.0, cw, 40.0);
    vt.select(Select::Drag, 39, 0, x, 5.0, cw, 40.0);
    vt.select(Select::Release, 39, 0, x, 5.0, cw, 40.0);
    assert_eq!(vt.selection_text().as_deref(), Some(&line[..40]));
}

#[test]
fn a_cell_joins_the_drag_only_past_its_middle_with_fractional_cells() {
    // Just before the middle of column 39 (9.75 px cells): 39 stays out. A
    // cell width rounded down to 9 puts the pointer past "the middle" and
    // the highlight flickers between cells as the pointer moves.
    let mut vt = engine(80, 2);
    let line: String = (0..80).map(|i| char::from(b'a' + (i % 26) as u8)).collect();
    vt.write(line.as_bytes());
    let cw = 9.75;
    let x = 39.0 * cw + 4.0;
    vt.select(Select::Press, 0, 0, 1.0, 5.0, cw, 40.0);
    vt.select(Select::Drag, 39, 0, x, 5.0, cw, 40.0);
    vt.select(Select::Release, 39, 0, x, 5.0, cw, 40.0);
    assert_eq!(vt.selection_text().as_deref(), Some(&line[..39]));
}

#[test]
fn select_all_covers_history_and_screen_from_any_viewport() {
    let mut vt = engine(12, 2);
    vt.write("old 日本語\r\nwrapped abcdefghijklmnop\r\nlast".as_bytes());
    for scroll in [0, -100, 1] {
        vt.scroll_viewport(scroll);
        vt.select_all();
        assert_eq!(
            vt.selection_text().as_deref(),
            Some("old 日本語\nwrapped abcdefghijklmnop\nlast")
        );
        vt.clear_selection();
        assert_eq!(vt.selection_text(), None);
    }
}

#[test]
fn select_all_uses_only_the_active_screen() {
    let mut vt = engine(20, 3);
    vt.select_all();
    assert_eq!(vt.selection_text(), None);
    vt.write(b"primary history\r\nprimary screen\x1b[?1049h\x1b[Halt only");
    vt.select_all();
    assert_eq!(vt.selection_text().as_deref(), Some("alt only"));
    vt.write(b"\x1b[?1049l");
    vt.select_all();
    assert_eq!(vt.selection_text().as_deref(), Some("primary history\nprimary screen"));
    vt.select(Select::Press, 0, 0, 2.0, 5.0, 10.0, 60.0);
    assert_eq!(vt.selection_text(), None, "a plain click clears select-all too");
}

#[test]
fn dragging_selects_and_copies_text() {
    let mut vt = engine(20, 3);
    vt.write(b"hello world\r\nsecond");
    vt.select(Select::Press, 0, 0, 2.0, 5.0, 10.0, 60.0);
    vt.select(Select::Drag, 4, 0, 46.0, 5.0, 10.0, 60.0);
    vt.select(Select::Release, 4, 0, 46.0, 5.0, 10.0, 60.0);
    assert_eq!(vt.selection_text().as_deref(), Some("hello"));
    vt.clear_selection();
    assert_eq!(vt.selection_text(), None);
}

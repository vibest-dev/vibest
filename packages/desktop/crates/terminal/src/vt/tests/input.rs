//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/vt.rs), Apache-2.0.

use super::*;

#[test]
fn keys_follow_the_program_modes() {
    let mut vt = engine(20, 3);
    assert_eq!(vt.encode_key(GHOSTTY_KEY_A, 0, 0, Some("a"), Some('a')), b"a");
    assert_eq!(
        vt.encode_key(GHOSTTY_KEY_C, GHOSTTY_MODS_CTRL as u16, 0, None, Some('c')),
        b"\x03"
    );
    assert_eq!(vt.encode_key(GHOSTTY_KEY_ARROW_UP, 0, 0, None, None), b"\x1b[A");
    vt.write(b"\x1b[?1h"); // application cursor keys
    assert_eq!(vt.encode_key(GHOSTTY_KEY_ARROW_UP, 0, 0, None, None), b"\x1bOA");
}

#[test]
fn mouse_reports_the_cell_under_the_pointer_with_fractional_cells() {
    // Programs that take the mouse (pi, vim) get the pointer's cell. At
    // zoom 1.3 a cell is 11.7 px; rounded to 11 the column ran ahead.
    let mut vt = engine(80, 2);
    vt.write(b"\x1b[?1000h\x1b[?1006h");
    let (cw, ch) = (11.7, 30.0);
    let x = 39.0 * cw + 5.0; // inside column 39 (1-based 40)
    let bytes = vt.encode_mouse(
        GHOSTTY_MOUSE_ACTION_PRESS,
        Some(GHOSTTY_MOUSE_BUTTON_LEFT),
        0,
        x,
        10.0,
        (80, 2, cw, ch),
        false,
    );
    assert_eq!(String::from_utf8_lossy(&bytes), "\x1b[<0;40;1M");
}

#[test]
fn mouse_hover_tracks_only_changed_cells_and_respects_button_mode() {
    let mut vt = engine(80, 2);
    let size = (80, 2, 10.0, 20.0);
    vt.write(b"\x1b[?1003h\x1b[?1006h");
    assert_eq!(
        vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, None, 0, 15.0, 5.0, size, false),
        b"\x1b[<35;2;1M"
    );
    assert!(
        vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, None, 0, 16.0, 5.0, size, false)
            .is_empty()
    );
    assert_eq!(
        vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, None, 0, 25.0, 5.0, size, false),
        b"\x1b[<35;3;1M"
    );
    vt.write(b"\x1b[?1002h");
    assert!(
        vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, None, 0, 35.0, 5.0, size, false)
            .is_empty()
    );
    assert_eq!(
        vt.encode_mouse(
            GHOSTTY_MOUSE_ACTION_MOTION,
            Some(GHOSTTY_MOUSE_BUTTON_LEFT),
            0,
            35.0,
            5.0,
            size,
            true
        ),
        b"\x1b[<32;4;1M"
    );
    vt.write(b"\x1b[?1003h\x1b[?1016h");
    assert_eq!(
        vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, None, 0, 15.0, 5.0, size, false),
        b"\x1b[<35;15;5M"
    );
    assert_eq!(
        vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, None, 0, 16.0, 5.0, size, false),
        b"\x1b[<35;16;5M"
    );
}

#[test]
fn mouse_clicks_do_not_report_same_cell_drags_in_any_cell_encoding() {
    let size = (80, 2, 11.7, 20.0);
    for tracking in [b"\x1b[?1002h".as_slice(), b"\x1b[?1003h"] {
        for format in [b"".as_slice(), b"\x1b[?1005h", b"\x1b[?1006h", b"\x1b[?1015h"] {
            let mut vt = engine(80, 2);
            vt.write(tracking);
            vt.write(format);
            let left = Some(GHOSTTY_MOUSE_BUTTON_LEFT);
            for _ in 0..2 {
                assert!(
                    !vt.encode_mouse(GHOSTTY_MOUSE_ACTION_PRESS, left, 0, 15.0, 5.0, size, true)
                        .is_empty()
                );
                assert!(
                    vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, left, 0, 15.0, 5.0, size, true)
                        .is_empty()
                );
                assert!(
                    vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, left, 0, 16.0, 6.0, size, true)
                        .is_empty()
                );
                assert!(
                    !vt.encode_mouse(GHOSTTY_MOUSE_ACTION_RELEASE, left, 0, 16.0, 6.0, size, false)
                        .is_empty()
                );
                assert!(
                    vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, None, 0, 16.0, 6.0, size, false)
                        .is_empty()
                );
            }
            assert!(
                !vt.encode_mouse(GHOSTTY_MOUSE_ACTION_PRESS, left, 0, 15.0, 5.0, size, true)
                    .is_empty()
            );
            assert!(
                !vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, left, 0, 25.0, 5.0, size, true)
                    .is_empty()
            );
            assert!(
                vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, left, 0, 26.0, 6.0, size, true)
                    .is_empty()
            );
            // Another button can report at the same cell; press/release are never filtered.
            let right = Some(GHOSTTY_MOUSE_BUTTON_RIGHT);
            assert!(
                !vt.encode_mouse(GHOSTTY_MOUSE_ACTION_PRESS, right, 0, 25.0, 5.0, size, true)
                    .is_empty()
            );
            assert!(
                vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, right, 0, 26.0, 6.0, size, true)
                    .is_empty()
            );
            assert!(
                !vt.encode_mouse(GHOSTTY_MOUSE_ACTION_MOTION, left, 0, 26.0, 6.0, size, true)
                    .is_empty()
            );
            assert!(
                !vt.encode_mouse(GHOSTTY_MOUSE_ACTION_RELEASE, right, 0, 26.0, 6.0, size, true)
                    .is_empty()
            );
        }
    }
}

#[test]
fn button_motion_needs_the_views_press_ownership_gate() {
    let mut vt = engine(80, 2);
    vt.write(b"\x1b[?1002h\x1b[?1006h");
    // Ghostty trusts the event's button even if this pane never saw a press.
    assert_eq!(
        vt.encode_mouse(
            GHOSTTY_MOUSE_ACTION_MOTION,
            Some(GHOSTTY_MOUSE_BUTTON_LEFT),
            0,
            35.0,
            5.0,
            (80, 2, 10.0, 20.0),
            false
        ),
        b"\x1b[<32;4;1M"
    );
}

//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/vt.rs), Apache-2.0.

use super::super::frame::{preserves_graphics_color, readable};
use super::*;

#[test]
fn viewport_row_matches_rendered_graphemes() {
    let mut vt = engine(12, 2);
    let long = format!("ב{}", "\u{301}".repeat(18));
    vt.write(format!("A\x1b[8mא\x1b[0m{long}界").as_bytes());
    let frame = vt.frame();
    let viewport = vt.viewport_row(0).unwrap();

    assert_eq!(frame.rows[0][2].text, long);
    let columns = |row: &[Cell]| row.iter().map(|c| (c.text.clone(), c.wide)).collect::<Vec<_>>();
    assert_eq!(columns(&frame.rows[0]), columns(&viewport));
}

#[test]
fn a_row_stays_the_same_arc_only_while_it_reads_the_same() {
    let text = |f: &Frame| {
        f.rows
            .iter()
            .map(|r| r.iter().map(|c| c.text.as_str()).collect::<String>())
            .collect::<Vec<_>>()
    };
    let mut vt = engine(10, 4);
    vt.write(b"a\r\nb\r\nc\r\nd");
    let first = vt.frame();
    vt.write(b"\r\ne");
    let scrolled = vt.frame();
    assert_eq!(text(&scrolled), ["b", "c", "d", "e"]);
    for y in 0..3 {
        assert!(
            Arc::ptr_eq(&scrolled.rows[y], &first.rows[y + 1]),
            "row {y} only moved up"
        );
    }

    vt.write(b"\x1b[1;1HB\x1b[4;2H");
    let edited = vt.frame();
    assert!(!Arc::ptr_eq(&edited.rows[0], &scrolled.rows[0]), "a row written over");
    assert!((1..4).all(|y| Arc::ptr_eq(&edited.rows[y], &scrolled.rows[y])));

    vt.select(Select::Press, 0, 1, 1.0, 25.0, 10.0, 20.0);
    vt.select(Select::Drag, 2, 1, 25.0, 25.0, 10.0, 20.0);
    let selected = vt.frame();
    assert!(!Arc::ptr_eq(&selected.rows[1], &edited.rows[1]), "a row selected");
    assert!(Arc::ptr_eq(&selected.rows[2], &edited.rows[2]));

    vt.set_theme(Theme {
        fg: Rgb(1, 2, 3),
        ..theme()
    });
    let recolored = vt.frame();
    assert!(!Arc::ptr_eq(&recolored.rows[2], &selected.rows[2]), "new colors");

    vt.resize(12, 4, 9, 18);
    let resized = vt.frame();
    assert!(
        resized
            .rows
            .iter()
            .zip(&recolored.rows)
            .all(|(a, b)| !Arc::ptr_eq(a, b)),
        "a new width"
    );
}

#[test]
fn scrollback_retains_five_thousand_styled_lines() {
    for cols in [80, 200] {
        let mut vt = engine(cols, 25);
        for line in 1..=5000 {
            vt.write(format!("\x1b[1;31m{line:04}\x1b[0m {}\r\n", "x".repeat(cols as usize - 6)).as_bytes());
        }
        vt.scroll_viewport(-10_000);
        for first in (1..=5000).step_by(25) {
            let frame = vt.frame();
            for (offset, row) in frame.rows.iter().enumerate() {
                let text: String = row.iter().map(|c| c.text.as_str()).collect();
                assert!(
                    text.starts_with(&format!("{:04} ", first + offset)),
                    "{cols} columns: {text:?}"
                );
            }
            vt.scroll_viewport(25);
        }
    }
}

#[test]
fn vs16_makes_an_emoji_two_cells_wide() {
    let mut vt = engine(10, 2);
    vt.write("\u{270d}\u{fe0f}!\x1bc\u{270d}\u{fe0f}!".as_bytes());
    let f = vt.frame();
    assert!(f.rows[0][0].wide, "also after a reset");
    assert_eq!(f.rows[0][0].text, "\u{270d}\u{fe0f}");
    assert_eq!(f.rows[0][2].text, "!");
}

#[test]
fn synchronized_output_releases_at_its_deadline() {
    let mut vt = engine(20, 3);
    vt.write(b"before");
    vt.write(b"\x1b[?2026h\r\x1b[Kafter");
    let text = |frame: Frame| frame.rows[0].iter().map(|c| c.text.as_str()).collect::<String>();
    assert!(text(vt.frame()).starts_with("before"));
    let since = Instant::now() - MAX_HOLD - Duration::from_millis(1);
    vt.shared.held_since = Some(since);
    assert_eq!(vt.render_hold_deadline(), Some(since + MAX_HOLD));
    assert!(text(vt.frame()).starts_with("after"));
    assert_eq!(vt.render_hold_deadline(), None);
}

#[test]
fn synchronized_output_captures_alternate_screen_after_entering() {
    let mut vt = engine(20, 3);
    assert!(!vt.frame().alt_screen);

    vt.write(b"\x1b[?1049h\x1b[41m\x1b[2J\x1b[?2026h");
    let frame = vt.frame();
    assert!(frame.alt_screen);
    assert_eq!(frame.rows[0][0].bg, Some(theme().palette16[1]));
    assert!(vt.render_hold_deadline().is_some());

    vt.write(b"\x1b[?1049l");
    assert!(!vt.alt_screen());
    assert!(vt.frame().alt_screen);
    vt.write(b"\x1b[?2026l");
    assert!(!vt.frame().alt_screen);
}

#[test]
fn synchronized_output_captures_primary_screen_after_leaving() {
    let mut vt = engine(20, 3);
    vt.write(b"shell\x1b[?1049h");
    assert!(vt.frame().alt_screen);

    vt.write(b"\x1b[?1049l\x1b[?2026h");
    let frame = vt.frame();
    assert!(!frame.alt_screen);
    assert_eq!(frame.rows[0][0].text, "s");
    assert!(vt.render_hold_deadline().is_some());

    vt.write(b"\x1b[?1049h");
    assert!(vt.alt_screen());
    assert!(!vt.frame().alt_screen);
    vt.write(b"\x1b[?2026l");
    assert!(vt.frame().alt_screen);
}

#[test]
fn styled_text_reaches_the_frame() {
    let mut vt = engine(20, 3);
    vt.write(b"hi \x1b[1;31mred\x1b[0m\r\n\xe4\xb8\xad!");
    let f = vt.frame();
    assert_eq!(f.rows.len(), 3);
    let first: String = f.rows[0].iter().map(|c| c.text.as_str()).collect();
    assert!(first.starts_with("hi red"), "{first:?}");
    assert!(f.rows[0][3].bold);
    assert_eq!(f.rows[0][3].fg, theme().palette16[1]);
    assert!(f.rows[1][0].wide);
    assert_eq!(f.rows[1][0].text, "中");
    assert_eq!(f.rows[1][1].text, "");
    assert_eq!(f.rows[1][2].text, "!");
    let c = f.cursor.unwrap();
    assert_eq!((c.x, c.y), (3, 1));
}

#[test]
fn a_frame_reads_again_only_the_rows_that_changed() {
    let mut vt = engine(20, 4);
    // The cursor ends on the last row: the row it leaves counts as changed.
    vt.write(b"one\r\ntwo\r\n\x1b[31mthree\x1b[0m\r\n");
    let before = vt.frame();
    vt.write(b"\x1b[2;1Hchanged");
    let after = vt.frame();
    let same = |y: usize| Arc::ptr_eq(&before.rows[y], &after.rows[y]);
    assert!(same(0) && same(2), "untouched rows aren't read again");
    assert!(!same(1));
    assert!(
        after.rows[1]
            .iter()
            .map(|c| c.text.as_str())
            .collect::<String>()
            .starts_with("changed")
    );
    // A palette change marks no row dirty: every row is read again, and
    // the one drawn in that color changes.
    vt.write(b"\x1b]4;1;rgb:12/34/56\x1b\\");
    let recolored = vt.frame();
    assert_eq!(
        recolored.rows[2][0].fg,
        Rgb(0x12, 0x34, 0x56),
        "a palette change reads every row"
    );
    assert!(!Arc::ptr_eq(&after.rows[2], &recolored.rows[2]));
    assert!(
        Arc::ptr_eq(&after.rows[0], &recolored.rows[0]),
        "a row that reads the same is kept"
    );
}

#[test]
fn resize_queues_a_report_only_when_the_program_requested_it() {
    let mut vt = engine(20, 4);
    vt.resize(30, 5, 9, 18);
    assert!(vt.take_replies().is_empty(), "a shell receives no resize input");
    vt.write(b"\x1b[?2048h");
    assert_eq!(
        vt.take_replies(),
        b"\x1b[48;5;30;90;270t",
        "enabling reports current geometry before pixel mouse input"
    );
    vt.resize(40, 6, 9, 18);
    assert_eq!(vt.take_replies(), b"\x1b[48;6;40;108;360t");
    assert!(vt.take_replies().is_empty(), "the report is sent only once");
    vt.write(b"\x1b[?2048l");
    vt.resize(50, 7, 9, 18);
    assert!(vt.take_replies().is_empty());
}

#[test]
fn text_that_would_vanish_turns_readable() {
    let (ink, white, dark_red) = (Rgb(0x25, 0x27, 0x2c), Rgb(0xff, 0xff, 0xff), Rgb(0x46, 0x1e, 0x20));
    assert_eq!(readable(ink, white, 1.6), ink);
    assert_ne!(readable(ink, dark_red, 1.6), ink);
    assert_eq!(readable(Rgb(0xfa, 0xfa, 0xfa), white, 1.6), Rgb(0x1b, 0x1b, 0x1e));
    // Dim text keeps its color.
    assert_eq!(readable(Rgb(0x7b, 0x7e, 0x87), white, 1.6), Rgb(0x7b, 0x7e, 0x87));
}

#[test]
fn program_colors_are_unchanged_by_default_and_contrast_reloads_live() {
    let mut vt = engine(8, 4);
    let original = theme();
    assert_eq!(original.minimum_contrast, 1.0);
    vt.write(b"\x1b[38;2;215;153;33;48;2;104;157;106m XX  \x1b[0m\r\n\x1b[38;5;178;48;5;72m XX  \x1b[0m\r\n\x1b[33;46m XX  \x1b[0m");
    let expected = [Rgb(215, 153, 33), Rgb(215, 175, 0), original.palette16[3]];
    let before = vt.frame();
    for (row, fg) in before.rows.iter().zip(expected) {
        assert_eq!(row[1].fg, fg);
    }
    vt.set_theme(Theme {
        minimum_contrast: 1.6,
        ..original.clone()
    });
    let adjusted = vt.frame();
    for (i, fg) in expected.iter().enumerate() {
        assert_ne!(adjusted.rows[i][1].fg, *fg);
        assert!(!Arc::ptr_eq(&before.rows[i], &adjusted.rows[i]));
    }
    vt.set_theme(original);
    let restored = vt.frame();
    for (i, fg) in expected.iter().enumerate() {
        assert_eq!(restored.rows[i][1].fg, *fg);
    }
}

#[test]
fn graphics_keep_low_contrast_colors_in_frames() {
    let mut vt = engine(8, 2);
    vt.set_theme(Theme {
        minimum_contrast: 1.6,
        ..theme()
    });
    let fg = Rgb(30, 31, 40);
    for code in (0x2500..=0x259f)
        .chain(0xe0b0..=0xe0d7)
        .chain(0x1fb00..=0x1fbff)
        .chain(0x1cc00..=0x1cebf)
        .chain([0x23fa])
    {
        let ch = char::from_u32(code).unwrap();
        vt.write(format!("\x1b[H\x1b[38;2;30;31;40;48;2;32;33;42m{ch}X").as_bytes());
        let frame = vt.frame();
        assert_eq!(frame.rows[0][0].fg, fg, "{code:x}");
        let text = frame.rows[0].iter().find(|c| c.text == "X").unwrap();
        assert_ne!(text.fg, fg, "ordinary text still gets contrast adjustment");
    }
    for code in [0x24ff, 0x25a0, 0xe0af, 0xe0d8, 0x1faff, 0x1fc00, 0x1cbff, 0x1cec0] {
        assert!(
            !preserves_graphics_color(&char::from_u32(code).unwrap().to_string()),
            "{code:x}"
        );
    }
}

#[test]
fn osc52_writes_are_decoded_and_bounded() {
    use base64::Engine;
    let mut vt = engine(80, 24);
    vt.write(b"\x1b]52;c;aGVs");
    assert_eq!(vt.take_clipboard(), [None, None]);
    vt.write(b"bG8=\x07");
    assert_eq!(vt.take_clipboard(), [Some("hello".into()), None]);
    vt.write(b"\x1b]52;c;8J+YgA==\x1b\\");
    assert_eq!(vt.take_clipboard(), [Some("😀".into()), None]);
    for selector in b"01234567" {
        vt.write(format!("\x1b]52;{};aGk=\x07", *selector as char).as_bytes());
        assert_eq!(vt.take_clipboard(), [Some("hi".into()), None]);
    }
    vt.write(b"\x1b]52;p;aGk=\x07");
    let expected = if cfg!(target_os = "linux") {
        Some("hi".into())
    } else {
        None
    };
    assert_eq!(vt.take_clipboard(), [None, expected]);
    for sequence in [
        b"\x1b]52;c;?\x07".as_slice(),
        b"\x1b]52;c;%%%\x07",
        b"\x1b]52;c;/w==\x07",
        b"\x1b]52;s;aGk=\x07",
    ] {
        vt.write(sequence);
        assert_eq!(vt.take_clipboard(), [None, None]);
        assert!(vt.take_replies().is_empty());
    }
    let limit = base64::engine::general_purpose::STANDARD.encode(vec![b'x'; MAX_CLIPBOARD_BYTES]);
    vt.write(format!("\x1b]52;c;{limit}\x07").as_bytes());
    assert_eq!(
        vt.take_clipboard()[0].as_ref().map(String::len),
        Some(MAX_CLIPBOARD_BYTES)
    );
    let huge = base64::engine::general_purpose::STANDARD.encode(vec![b'x'; MAX_CLIPBOARD_BYTES + 1]);
    vt.write(format!("\x1b]52;c;{huge}\x07").as_bytes());
    assert_eq!(vt.take_clipboard(), [None, None]);
    vt.write(b"\x1b]52;c;b2s=\x07");
    assert_eq!(vt.take_clipboard(), [Some("ok".into()), None]);
    vt.allow_clipboard_write(false);
    vt.write(b"\x1b]52;c;aGk=\x07");
    assert_eq!(vt.take_clipboard(), [None, None]);
    vt.allow_clipboard_write(true);
    vt.write(b"\x1b]52;c;YQ==\x07\x1b]52;c;Yg==\x07");
    assert_eq!(vt.take_clipboard(), [Some("b".into()), None]);
    vt.write(b"\x1b]52;c;YQ==\x07\x1b]52;c;\x07");
    assert_eq!(vt.take_clipboard(), [Some(String::new()), None]);
    vt.write(b"\x1b]52;p;\x1b\\");
    let expected = if cfg!(target_os = "linux") {
        Some(String::new())
    } else {
        None
    };
    assert_eq!(vt.take_clipboard(), [None, expected]);
}

#[test]
fn title_is_reported_once() {
    let mut vt = engine(20, 3);
    vt.write(b"\x1b]2;hello\x07");
    assert_eq!(vt.take_title().as_deref(), Some("hello"));
    assert_eq!(vt.take_title(), None);
}

#[test]
fn scroll_to_top_reaches_the_oldest_line_and_bottom_returns() {
    let mut vt = engine(20, 5);
    for line in 1..=50 {
        vt.write(format!("{line:04}\r\n").as_bytes());
    }
    let visible = |vt: &mut Vt| -> Vec<String> {
        vt.frame()
            .rows
            .iter()
            .map(|row| row.iter().map(|c| c.text.as_str()).collect::<String>())
            .collect()
    };
    vt.scroll_to_top();
    let top = visible(&mut vt);
    assert!(top[0].starts_with("0001"), "{top:?}");
    vt.scroll_to_bottom();
    let bottom = visible(&mut vt);
    assert!(bottom.iter().any(|row| row.starts_with("0050")), "{bottom:?}");
}

#[test]
fn cells_carry_the_underline_style_and_its_color() {
    let mut vt = engine(20, 6);
    // Every way to ask for each style, one cell each.
    let styles = [
        ("4", Some(Underline::Single)),
        ("4:1", Some(Underline::Single)),
        ("21", Some(Underline::Double)),
        ("4:2", Some(Underline::Double)),
        ("4:3", Some(Underline::Curly)),
        ("4:4", Some(Underline::Dotted)),
        ("4:5", Some(Underline::Dashed)),
        ("4:0", None),
    ];
    for (sgr, _) in styles {
        vt.write(format!("\x1b[{sgr}mx\x1b[0m").as_bytes());
    }
    let frame = vt.frame();
    for (x, (sgr, style)) in styles.into_iter().enumerate() {
        assert_eq!(frame.rows[0][x].underline, style, "SGR {sgr}");
        assert_eq!(frame.rows[0][x].underline_color, None, "SGR {sgr}");
    }
    assert_eq!(frame.rows[0][styles.len()].underline, None);

    // The color in both spellings, from the palette, taken back with 59,
    // and without an underline to draw it.
    vt.write(b"\r\n\x1b[38;2;1;2;3m");
    vt.write(b"\x1b[4:3m\x1b[58:2::255:0:0ma\x1b[58;2;0;255;0mb\x1b[58:5:196mc\x1b[58;5;1md\x1b[59me\x1b[24m\x1b[58:2::255:0:0mf\x1b[0m");
    let frame = vt.frame();
    let colors: Vec<_> = frame.rows[1][..6].iter().map(|c| c.underline_color).collect();
    assert_eq!(
        colors,
        [
            Some(Rgb(255, 0, 0)),
            Some(Rgb(0, 255, 0)),
            Some(Rgb(255, 0, 0)),
            Some(theme().palette16[1]),
            None,
            None
        ]
    );
    assert!(
        frame.rows[1][..5]
            .iter()
            .all(|c| c.underline == Some(Underline::Curly) && c.fg == Rgb(1, 2, 3))
    );
    assert_eq!(frame.rows[1][5].underline, None);

    // Reverse video swaps the text's colors, not the underline's.
    vt.write(b"\r\n\x1b[7;4;58:2::9:8:7mr\x1b[0m");
    let c = vt.frame().rows[2][0].clone();
    assert_eq!(
        (c.underline, c.underline_color),
        (Some(Underline::Single), Some(Rgb(9, 8, 7)))
    );
}

#[test]
fn underline_color_set_before_the_underline_appears_with_it() {
    let mut vt = engine(20, 2);
    // 58 first, no underline yet: the color waits on the style, not the order.
    vt.write(b"\x1b[58:5:196ma\x1b[4:2mb\x1b[24mc\x1b[4md\x1b[58:2::1:2:3me\x1b[0m");
    let frame = vt.frame();
    let cells: Vec<_> = frame.rows[0][..5]
        .iter()
        .map(|c| (c.underline, c.underline_color))
        .collect();
    let (red, own) = (Some(Rgb(255, 0, 0)), Some(Rgb(1, 2, 3)));
    assert_eq!(
        cells,
        [
            (None, None),
            (Some(Underline::Double), red),
            (None, None),
            (Some(Underline::Single), red),
            (Some(Underline::Single), own)
        ]
    );
}

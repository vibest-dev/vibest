//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/vt.rs), Apache-2.0.

use super::super::kitty::kitty_placeholder_diacritic_index;
use super::*;

#[test]
fn kitty_images_are_stored_placed_and_acknowledged() {
    let mut vt = engine(20, 5);
    vt.resize(20, 5, 8, 16);
    // A 1x1 red PNG, transmitted and displayed, asking for a reply.
    vt.write(b"\x1b_Ga=T,f=100,i=7,q=0;iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==\x1b\\");
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!((p[0].image, p[0].col, p[0].row), (7, 0, 0));
    assert_eq!(p[0].pixel_geometry(9.75, 20.5, 1.0), [0.0, 0.0, 1.0, 1.0]);
    let (w, h, rgba) = vt.image_rgba(7, p[0].source).unwrap();
    assert_eq!((w, h), (1, 1));
    assert_eq!(&rgba[..], &[255, 0, 0, 255]);
    let reply = String::from_utf8(vt.take_replies()).unwrap();
    assert!(reply.contains("i=7") && reply.contains("OK"), "{reply:?}");
}

#[test]
fn synchronized_output_keeps_drawn_kitty_placements_until_replacement() {
    let mut vt = engine(20, 5);
    vt.resize(20, 5, 8, 16);
    vt.write(b"\x1b_Ga=T,f=32,s=1,v=1,i=7,p=1,C=1;/wAA/w==\x1b\\");
    vt.frame();
    let before = vt.placements_for_paint().to_vec();
    assert_eq!(before.len(), 1);

    vt.write(b"\x1b[?2026h\x1b_Ga=d,d=i,i=7,p=1\x1b\\");
    vt.frame();
    assert!(vt.placements().is_empty());
    assert_eq!(vt.placements_for_paint(), before.as_slice());

    vt.write(b"\x1b_Ga=T,f=32,s=1,v=1,i=7,p=1,C=1;AP8A/w==\x1b\\");
    vt.frame();
    assert_eq!(vt.placements_for_paint(), before.as_slice());

    vt.write(b"\x1b[?2026l");
    assert!(vt.shows_change(), "releasing a graphics-only update needs a repaint");
    vt.frame();
    let after = vt.placements_for_paint();
    assert_eq!(after.len(), 1);
    assert_ne!(after[0].generation, before[0].generation);
}

#[test]
fn kitty_direct_placement_offsets_apply_in_device_pixels() {
    let mut vt = engine(20, 5);
    vt.resize(20, 5, 8, 16);
    vt.write(b"\x1b[2;3H\x1b_Ga=T,f=32,s=1,v=1,i=7,c=1,r=1,X=7,Y=5,C=1;/wAA/w==\x1b\\");
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(p[0].pixel_geometry(8.0, 16.0, 1.0), [23.0, 21.0, 1.0, 11.0]);
    assert_eq!(p[0].pixel_geometry(4.0, 8.0, 2.0), [11.5, 10.5, 0.5, 5.5]);

    vt.resize(20, 5, 4, 4);
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(p[0].pixel_geometry(4.0, 4.0, 1.0), [11.0, 7.0, 1.0, 1.0]);
}

#[test]
fn changing_cell_size_refreshes_kitty_geometry_on_the_same_grid() {
    let mut vt = engine(20, 5);
    vt.resize(20, 5, 8, 16);
    vt.write(b"\x1b[?2048h\x1b[2;3H\x1b_Ga=T,f=32,s=1,v=1,i=7,c=1,r=1,X=7,Y=5,C=1,q=2;/wAA/w==\x1b\\");
    assert_eq!(vt.take_replies(), b"\x1b[48;5;20;80;160t");
    let before = vt.placements();
    assert_eq!(before[0].pixel_geometry(8.0, 16.0, 1.0), [23.0, 21.0, 1.0, 11.0]);

    vt.set_cell_size(4, 4);

    assert_eq!((vt.cols, vt.rows), (20, 5));
    assert_eq!((vt.shared.size.cell_width, vt.shared.size.cell_height), (4, 4));
    assert_eq!(vt.placements()[0].pixel_geometry(4.0, 4.0, 1.0), [11.0, 7.0, 1.0, 1.0]);
    assert!(vt.take_replies().is_empty());
}

fn virtual_image(vt: &mut Vt, id: u32, placement: u32) {
    use base64::Engine;
    let pixels = base64::engine::general_purpose::STANDARD.encode([255u8, 0, 0].repeat(32));
    vt.write(format!("\x1b_Ga=T,U=1,f=24,i={id},p={placement},s=8,v=4,c=8,r=4,q=2;{pixels}\x1b\\").as_bytes());
}

fn placeholder(row: usize, col: usize, high: Option<usize>) -> String {
    let marks = [
        '\u{305}', '\u{30d}', '\u{30e}', '\u{310}', '\u{312}', '\u{33d}', '\u{33e}', '\u{33f}',
    ];
    format!(
        "\u{10eeee}{}{}{}",
        marks[row],
        marks[col],
        high.map(|i| marks[i].to_string()).unwrap_or_default()
    )
}

#[test]
fn kitty_placeholders_resolve_slices_and_scroll_with_their_cells() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 8);
    virtual_image(&mut vt, 7, 0);
    vt.write(b"\x1b[38;5;7m");
    for row in 0..4 {
        for col in 0..8 {
            vt.write(placeholder(row, col, None).as_bytes());
        }
        vt.write(b"\r\n");
    }
    let frame = vt.frame();
    assert!(frame.rows.iter().flat_map(|r| r.iter()).all(|c| c.text.is_empty()));
    // The row slices join into one sprite, so no seams show between rows.
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(
        (p[0].image, p[0].col, p[0].row, p[0].width, p[0].height),
        (7, 0, 0, 64, 32)
    );
    assert_eq!(p[0].source, [0, 0, 8, 4]);
    assert_eq!(p[0].pixel_geometry(9.75, 20.5, 2.0), [0.0, 0.0, 78.0, 82.0]);
    vt.write(b"\x1b[6;1H\n\n");
    vt.frame();
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!((p[0].row, p[0].height, p[0].source), (0, 16, [0, 2, 8, 2]));
}

#[test]
fn kitty_placeholders_support_partial_runs_and_omitted_diacritics() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 8);
    virtual_image(&mut vt, 7, 0);
    vt.write(b"\x1b[38;5;7m");
    vt.write(format!("{}\u{10eeee}  {}", placeholder(2, 3, None), placeholder(2, 7, None)).as_bytes());
    let p = vt.placements();
    assert_eq!(p.len(), 2, "{p:?}");
    assert_eq!((p[0].col, p[0].width, p[0].source), (0, 16, [3, 2, 2, 1]));
    assert_eq!((p[1].col, p[1].width, p[1].source), (4, 8, [7, 2, 1, 1]));
}

#[test]
fn kitty_placeholders_decode_ids_before_theme_and_contrast() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 8);
    virtual_image(&mut vt, 0x01020304, 0x050607);
    virtual_image(&mut vt, 263, 0);
    let mut theme = vt.theme.clone();
    theme.minimum_contrast = 21.0;
    theme.palette16[7] = Rgb(255, 0, 0);
    vt.set_theme(theme);
    vt.write(b"\x1b[38;2;2;3;4;58;2;5;6;7m");
    vt.write(placeholder(1, 2, Some(1)).as_bytes());
    vt.write(b"\x1b[59;38;2;0;1;7m");
    vt.write(placeholder(3, 4, None).as_bytes());
    vt.frame();
    let p = vt.placements();
    assert_eq!(p.len(), 2, "{p:?}");
    assert_eq!((p[0].image, p[0].source), (0x01020304, [2, 1, 1, 1]));
    assert_eq!((p[1].image, p[1].source), (263, [4, 3, 1, 1]));
}

#[test]
fn kitty_placeholders_without_images_never_draw_text_or_decorations() {
    let mut vt = engine(20, 6);
    vt.write("\x1b[4;9m\u{10eeee}\u{305}\u{30d}".as_bytes());
    let frame = vt.frame();
    let c = &frame.rows[0][0];
    assert!(c.text.is_empty() && c.underline.is_none() && !c.strike);
}

#[test]
fn kitty_placeholders_without_their_image_are_one_place_until_it_comes() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 8);
    vt.write(b"\x1b[38;5;7m");
    for row in 0..4 {
        vt.write(b"  ");
        for col in 0..8 {
            vt.write(placeholder(row, col, None).as_bytes());
        }
        vt.write(b"\r\n");
    }
    let place = |p: &Placement| (p.image, p.col, p.row, p.width, p.height);
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!((place(&p[0]), p[0].generation), ((7, 2, 0, 64, 32), None));

    virtual_image(&mut vt, 7, 0);
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(place(&p[0]), (7, 2, 0, 64, 32));
    assert!(p[0].generation.is_some());
}

#[test]
fn kitty_placeholder_cache_tracks_writes_resize_and_viewport() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 8);
    virtual_image(&mut vt, 7, 0);
    vt.write(b"\x1b[38;5;7m");
    vt.write(placeholder(0, 0, None).as_bytes());
    let first = vt.placements();
    assert_eq!(first, vt.placements());
    assert!(vt.placements_cache.borrow().is_some());
    vt.resize(20, 6, 16, 16);
    assert!(vt.placements_cache.borrow().is_none());
    assert_eq!(vt.placements()[0].width, 16);
    vt.write(b"\x1b[6;1H\n\n");
    assert!(vt.placements().is_empty());
    vt.scroll_viewport(-2);
    assert_eq!(vt.placements().len(), 1);
    vt.scroll_to_bottom();
    assert!(vt.placements().is_empty());
    vt.scroll_viewport(-2);
    assert_eq!(vt.placements().len(), 1);
    vt.write(b"\x1b_Ga=d,d=I,i=7,q=2\x1b\\");
    assert_eq!(vt.placements()[0].generation, None);
}

#[test]
fn kitty_placeholders_repeat_enlarged_source_pixels_without_holes() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 8);
    vt.write(b"\x1b_Ga=T,U=1,f=24,i=7,s=1,v=1,c=4,r=4,q=2;/wAA\x1b\\\x1b[38;5;7m");
    for row in 0..4 {
        for col in 0..4 {
            vt.write(placeholder(row, col, None).as_bytes());
        }
        vt.write(b"\r\n");
    }
    let placements = vt.placements();
    assert_eq!(placements.len(), 4);
    for p in placements {
        assert_eq!(p.source, [0, 0, 1, 1]);
        assert_eq!((p.width, p.height), (32, 8));
    }
}

#[test]
fn kitty_placeholders_use_the_fixed_layer_below_nonnegative_direct_images() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 8);
    virtual_image(&mut vt, 7, 1);
    vt.write(b"\x1b_Ga=p,U=1,i=7,p=1,c=8,r=4,z=10,q=2\x1b\\\x1b[38;5;7m");
    vt.write(placeholder(0, 0, None).as_bytes());
    vt.write(b"\x1b[H\x1b_Ga=T,f=24,i=8,s=1,v=1,z=1,q=2;/wAA\x1b\\");
    let placements = vt.placements();
    assert_eq!(placements.len(), 2);
    assert_eq!((placements[0].image, placements[0].z), (7, -1));
    assert_eq!((placements[1].image, placements[1].z), (8, 1));
}

#[test]
fn kitty_placeholder_diacritics_match_the_vendored_table() {
    assert_eq!(kitty_placeholder_diacritic_index(0x305), Some(0));
    assert_eq!(kitty_placeholder_diacritic_index(0x1d244), Some(296));
    assert_eq!(kitty_placeholder_diacritic_index(0x301), None);
}

#[test]
fn kitty_placeholders_center_images_without_stretching() {
    let mut vt = engine(20, 6);
    vt.resize(20, 6, 8, 20);
    virtual_image(&mut vt, 7, 0);
    vt.write(b"\x1b[38;5;7m");
    vt.write(placeholder(1, 0, None).as_bytes());
    vt.write(placeholder(1, 1, None).as_bytes());
    let p = vt.placements();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(p[0].source, [0, 0, 2, 2]);
    assert_eq!((p[0].width, p[0].height, p[0].offset), (16, 16, [0, 4]));
}

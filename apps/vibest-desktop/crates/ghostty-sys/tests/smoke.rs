use ghostty_sys::*;

#[test]
fn a_red_x_written_to_a_terminal_reads_back_from_its_cell() {
    unsafe {
        let mut terminal = std::ptr::null_mut();
        assert_eq!(
            ghostty_terminal_new(std::ptr::null(), &mut terminal, 10, 2),
            GHOSTTY_SUCCESS
        );
        let bytes = b"\x1b[31mx";
        ghostty_terminal_vt_write(terminal, bytes.as_ptr(), bytes.len());

        let first = GhosttyPoint {
            tag: GHOSTTY_POINT_TAG_VIEWPORT,
            ..Default::default()
        };
        let mut cell = GhosttyGridRef {
            size: size_of::<GhosttyGridRef>(),
            ..Default::default()
        };
        assert_eq!(ghostty_terminal_grid_ref(terminal, first, &mut cell), GHOSTTY_SUCCESS);
        let (mut text, mut len) = ([0; 4], 0);
        assert_eq!(
            ghostty_grid_ref_graphemes(&cell, text.as_mut_ptr(), text.len(), &mut len),
            GHOSTTY_SUCCESS
        );
        assert_eq!(text[..len], [u32::from('x')]);

        let mut style = GhosttyStyle {
            size: size_of::<GhosttyStyle>(),
            ..Default::default()
        };
        assert_eq!(ghostty_grid_ref_style(&cell, &mut style), GHOSTTY_SUCCESS);
        assert_eq!(style.fg_color.tag, GHOSTTY_STYLE_COLOR_PALETTE);
        assert_eq!(style.fg_color.value.palette, 1);
        ghostty_terminal_free(terminal);
    }
}

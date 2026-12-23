//! How the terminal looks: herdr-app's default settings, with the desktop's font and colours and the padding of vibest's
//! layout for herdr-app.

use std::sync::atomic::{AtomicBool, Ordering};

use gpui_kit::Hsla;

use crate::style::{self, MONO, RADIUS};
use crate::theme::{DARK, LIGHT, Palette, Rgba};

/// The inner radius of the pane's frame, which the terminal fills.
pub const CORNER: f32 = RADIUS - 1.;
pub const DEFAULT_FONT: &str = MONO;
pub const SYMBOLS_FONT: &str = "Symbols Nerd Font";
pub const SYMBOLS_FONT_FILE: &[u8] = include_bytes!("../../assets/fonts/SymbolsNerdFont-Regular.ttf");

pub struct Look {
    /// Left and right, then top and bottom.
    pub terminal_padding: [f32; 2],
    pub terminal_opacity: f32,
    pub terminal_scroll_speed: f32,
    pub terminal_line_height: f32,
    pub terminal_cell_width: f32,
    /// Whether right-to-left text shows in visual order.
    pub terminal_rtl: bool,
    pub font_weight: u16,
    pub font_weight_bold: u16,
    pub font_ligatures: bool,
    pub pane_scrollbars: bool,
    pub copy_on_select: bool,
    /// Whether programs may write the clipboard (OSC 52).
    pub clipboard_write: bool,
    pub minimum_contrast: f32,
}

static LOOK: Look = Look {
    terminal_padding: [4., 4.],
    terminal_opacity: 1.,
    terminal_scroll_speed: 1.,
    terminal_line_height: 1.,
    terminal_cell_width: 1.,
    terminal_rtl: false,
    font_weight: 500,
    font_weight_bold: 700,
    font_ligatures: false,
    pane_scrollbars: true,
    copy_on_select: true,
    clipboard_write: true,
    minimum_contrast: 1.,
};

static IN_DARK: AtomicBool = AtomicBool::new(false);

pub fn get() -> &'static Look {
    &LOOK
}

pub fn terminal_font() -> &'static str {
    MONO
}

pub fn font_size() -> f32 {
    14.
}

pub fn set_dark(dark: bool) {
    IN_DARK.store(dark, Ordering::Relaxed);
}

pub fn palette() -> &'static Palette {
    match IN_DARK.load(Ordering::Relaxed) {
        true => &DARK,
        false => &LIGHT,
    }
}

pub fn color(pick: fn(&Palette) -> Rgba) -> Hsla {
    style::color(pick(palette()))
}

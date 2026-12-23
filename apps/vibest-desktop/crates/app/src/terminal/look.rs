//! How the terminal looks and answers: herdr-app's settings, one value for every terminal of the window, which `set`
//! changes while they are shown. It comes from the person's settings; the padding is that of vibest's layout for herdr-app.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use gpui_kit::{App, Hsla, SharedString};

pub use crate::settings::OptionKey;
use crate::settings::Settings;
use crate::style::{self, MONO};
use crate::theme::{LIGHT, Palette, Rgba};

pub const DEFAULT_FONT: &str = MONO;
pub const SYMBOLS_FONT: &str = "Symbols Nerd Font";
pub const SYMBOLS_FONT_FILE: &[u8] = include_bytes!("../../assets/fonts/SymbolsNerdFont-Regular.ttf");

#[derive(Clone)]
pub struct Look {
    pub font: SharedString,
    pub font_size: f32,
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
    pub option_key: OptionKey,
}

impl From<&Settings> for Look {
    fn from(settings: &Settings) -> Self {
        Self {
            font: settings.terminal_font.clone().into(),
            font_size: (settings.terminal_font_size * settings.zoom) as f32,
            terminal_padding: [4., 4.],
            terminal_opacity: 1.,
            terminal_scroll_speed: settings.terminal_scroll_speed as f32,
            terminal_line_height: settings.terminal_line_height as f32,
            terminal_cell_width: settings.terminal_cell_width as f32,
            terminal_rtl: settings.terminal_right_to_left,
            font_weight: settings.terminal_font_weight,
            font_weight_bold: settings.terminal_font_weight_bold,
            font_ligatures: settings.terminal_ligatures,
            pane_scrollbars: settings.terminal_scrollbar,
            copy_on_select: settings.copy_on_select,
            clipboard_write: settings.clipboard_write,
            minimum_contrast: settings.terminal_minimum_contrast as f32,
            option_key: settings.option_key,
        }
    }
}

impl Default for Look {
    fn default() -> Self {
        Self::from(&Settings::default())
    }
}

thread_local! {
    static LOOK: RefCell<Rc<Look>> = RefCell::default();
    static PALETTE: Cell<&'static Palette> = const { Cell::new(&LIGHT) };
}

pub fn get() -> Rc<Look> {
    LOOK.with_borrow(Rc::clone)
}

/// Changes every terminal of the window, also those on screen.
pub fn set(look: Look, cx: &mut App) {
    LOOK.set(Rc::new(look));
    cx.refresh_windows();
}

pub fn terminal_font() -> SharedString {
    get().font.clone()
}

pub fn font_size() -> f32 {
    get().font_size
}

pub fn set_palette(palette: &'static Palette) {
    PALETTE.set(palette);
}

pub fn palette() -> &'static Palette {
    PALETTE.get()
}

pub fn color(pick: fn(&Palette) -> Rgba) -> Hsla {
    style::color(pick(palette()))
}

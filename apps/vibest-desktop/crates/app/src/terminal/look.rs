//! How the terminal looks and answers: herdr-app's settings, one value for every terminal of the window, which `set`
//! changes while they are shown. The defaults are herdr-app's, with the desktop's font and colours and the padding of
//! vibest's layout for herdr-app.

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};

use gpui_kit::{App, Hsla, SharedString};

use crate::style::{self, MONO, TERMINAL, TERMINAL_WEIGHT};
use crate::theme::{DARK, LIGHT, Palette, Rgba};

pub const DEFAULT_FONT: &str = MONO;
pub const SYMBOLS_FONT: &str = "Symbols Nerd Font";
pub const SYMBOLS_FONT_FILE: &[u8] = include_bytes!("../../assets/fonts/SymbolsNerdFont-Regular.ttf");

/// Which Option keys are Alt for the programs. The others make characters, as elsewhere on a Mac.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OptionKey {
    /// Both on a US keyboard, where Option makes characters that hardly anybody types, else none.
    Auto,
    On,
    Off,
    Left,
    Right,
}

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

impl Default for Look {
    fn default() -> Self {
        Self {
            font: MONO.into(),
            font_size: TERMINAL,
            terminal_padding: [4., 4.],
            terminal_opacity: 1.,
            terminal_scroll_speed: 1.,
            terminal_line_height: 1.,
            terminal_cell_width: 1.,
            terminal_rtl: false,
            font_weight: TERMINAL_WEIGHT.0 as u16,
            font_weight_bold: 700,
            font_ligatures: false,
            pane_scrollbars: true,
            copy_on_select: true,
            clipboard_write: true,
            minimum_contrast: 1.,
            option_key: OptionKey::On,
        }
    }
}

thread_local!(static LOOK: RefCell<Rc<Look>> = RefCell::default());

static IN_DARK: AtomicBool = AtomicBool::new(false);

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

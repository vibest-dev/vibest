//! herdr-app's terminal on stock GPUI. `view`, `vt`, `links`, `sprites` and `drag_paths` are its files; `look`, `keys`
//! and `metrics` are ours, in place of its settings, its key file and its GPUI fork.

use std::borrow::Cow;

use gpui_kit::App;
use gpui_kit::component::Theme;

use self::look::Look;
use crate::settings::{self, Settings};
use crate::style;

#[rustfmt::skip]
#[allow(clippy::all)]
pub mod drag_paths;
pub mod keys;
#[rustfmt::skip]
#[allow(clippy::all)]
pub mod links;
pub mod look;
mod metrics;
#[rustfmt::skip]
#[allow(clippy::all)]
pub mod sprites;
#[rustfmt::skip]
#[allow(clippy::all)]
pub mod view;
#[rustfmt::skip]
#[allow(clippy::all)]
pub mod vt;

pub use view::{TerminalEvent, TerminalView};

/// Loads the icon font, binds the terminal's keys, and lets it follow the window's colours and the person's settings.
pub fn init(cx: &mut App) {
    cx.text_system()
        .add_fonts(vec![Cow::Borrowed(look::SYMBOLS_FONT_FILE)])
        .expect("the bundled icon font loads");
    keys::bind(cx);
    look::set_palette(style::palette(cx));
    cx.observe_global::<Theme>(|cx| look::set_palette(style::palette(cx)))
        .detach();
    cx.observe_global::<Settings>(|cx| look::set(Look::from(settings::get(cx)), cx))
        .detach();
}

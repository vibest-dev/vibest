//! The engine's tests, by what they are about.

use super::*;

mod find;
mod input;
mod kitty;
mod links;
mod screen;
mod select;

/// Vibest's light theme.
pub(super) fn theme() -> Theme {
    Theme {
        fg: Rgb(0x1f, 0x23, 0x28),
        bg: Rgb(0xff, 0xff, 0xff),
        cursor: Rgb(0x26, 0x38, 0x4e),
        selection_bg: Rgb(0xd1, 0xd6, 0xdd),
        palette16: [
            0x000000,
            0xcd3131,
            0x107c10,
            0x949800,
            0x0451a5,
            0xbc05bc,
            0x0598bc,
            0x555555,
            0x666666,
            0xcd3131,
            0x14ce14,
            0xb5ba00,
            0x0451a5,
            0xbc05bc,
            0x0598bc,
            0xa5a5a5_u32,
        ]
        .map(|c| Rgb((c >> 16) as u8, (c >> 8) as u8, c as u8)),
        minimum_contrast: 1.0,
    }
}

pub(crate) fn engine(cols: u16, rows: u16) -> Vt {
    Vt::new(cols, rows, theme())
}

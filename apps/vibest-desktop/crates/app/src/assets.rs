//! The icons Kit's own components draw, the layout's icons (build.rs), and the fonts (assets/fonts). An app's icon is in
//! crate::icons.

use std::borrow::Cow;

use gpui_kit::assets::Assets;
use gpui_kit::{AssetSource, Result, SharedString};

include!(concat!(env!("OUT_DIR"), "/icons.rs"));

macro_rules! fonts {
    ($($file:literal),* $(,)?) => {
        /// Geist and Geist Mono (style::SANS, style::MONO), a file for each weight and slant.
        pub fn fonts() -> Vec<Cow<'static, [u8]>> {
            vec![$(Cow::Borrowed(include_bytes!(concat!("../assets/fonts/", $file, ".ttf")).as_slice())),*]
        }
    };
}

fonts!(
    "Geist-Regular",
    "Geist-Medium",
    "Geist-SemiBold",
    "Geist-Bold",
    "Geist-Italic",
    "GeistMono-Regular",
    "GeistMono-Medium",
    "GeistMono-Bold",
    "GeistMono-MediumItalic",
    "GeistMono-BoldItalic",
);

pub struct AppAssets;

impl AssetSource for AppAssets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        match icon(path) {
            Some(bytes) => Ok(Some(Cow::Borrowed(bytes))),
            None => Assets.load(path),
        }
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        Assets.list(path)
    }
}

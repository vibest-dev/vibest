//! Kit's component icons, the Lucide icons the views use beyond them, and the fonts (assets/fonts).

use std::borrow::Cow;

use gpui_kit::assets::{Assets, icon_assets};
use gpui_kit::{AssetSource, Result, SharedString};

icon_assets!(
    Extra,
    [
        Circle,
        CircleDashed,
        CircleDot,
        CircleDotDashed,
        Columns3,
        Layers,
        List,
        ListFilter
    ]
);

macro_rules! fonts {
    ($($file:literal),* $(,)?) => {
        /// Geist and Geist Mono (style::SANS, style::MONO), a file for each weight.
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
    "GeistMono-Regular",
    "GeistMono-Medium",
    "GeistMono-Bold",
    "GeistMono-MediumItalic",
    "GeistMono-BoldItalic",
);

pub struct AppAssets;

impl AssetSource for AppAssets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        match Extra.load(path)? {
            Some(bytes) => Ok(Some(bytes)),
            None => Assets.load(path),
        }
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut paths = Assets.list(path)?;
        paths.extend(Extra.list(path)?);
        paths.sort();
        paths.dedup();
        Ok(paths)
    }
}

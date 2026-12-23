//! The icons Kit's own components draw, the layout's icons (build.rs), the harness icons (assets/harness, the ones
//! herdr-app draws harness tiles with), and the fonts (assets/fonts).

use std::borrow::Cow;

use gpui_kit::assets::Assets;
use gpui_kit::{AssetSource, Result, SharedString};

include!(concat!(env!("OUT_DIR"), "/icons.rs"));

macro_rules! harness_icons {
    ($($name:literal),*) => {
        fn harness_icon(path: &str) -> Option<&'static [u8]> {
            match path {
                $(concat!("harness/", $name, ".svg") => Some(include_bytes!(concat!("../assets/harness/", $name, ".svg"))),)*
                _ => None,
            }
        }

        /// A harness's icon path; harnesses without one draw the agent icon.
        pub fn harness_icon_path(harness: &str) -> &'static str {
            match harness {
                "agy" => "harness/antigravity.svg",
                $($name => concat!("harness/", $name, ".svg"),)*
                _ => "harness/agent.svg",
            }
        }
    };
}

harness_icons!(
    "agent",
    "claude",
    "codex",
    "grok",
    "pi",
    "opencode",
    "antigravity",
    "gemini",
    "amp",
    "goose",
    "kimi",
    "copilot",
    "cursor",
    "kiro",
    "qoder",
    "crush",
    "shell"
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
        match harness_icon(path).or_else(|| icon(path)) {
            Some(bytes) => Ok(Some(Cow::Borrowed(bytes))),
            None => Assets.load(path),
        }
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        Assets.list(path)
    }
}

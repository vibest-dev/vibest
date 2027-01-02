//! From the present client, apps/vibest-desktop/crates/app/src/theme.rs at 1761c6f50; changed: Rune's colours, and a
//! theme is read when the app starts instead of when it is built.
//!
//! The colours of a theme. Vibest's own are in DESIGN.md at the root of the repository, from which `palette` and its two
//! files in assets/themes are generated. The others come from the other files there and from the person's own themes: no
//! colour is written by hand in this package.

use std::sync::LazyLock;

use rune::Color;
use rune_kit::{Kit, KitExt};
use serde_json::Value;

pub use crate::palette::Palette;

fn read(value: &Value) -> Result<Color, String> {
    let text = value.as_str().unwrap_or_default();
    rune::hex(text).ok_or_else(|| format!("{value} is not #rrggbb or #rrggbbaa"))
}

impl Palette {
    fn set(&mut self, name: &str, value: &Value) -> Result<(), String> {
        if name == "ansi" {
            let colors = value.as_array().filter(|colors| colors.len() == self.ansi.len());
            for (color, value) in self.ansi.iter_mut().zip(colors.ok_or("ansi takes 16 colours")?) {
                *color = read(value)?;
            }
            return Ok(());
        }
        let color = self.named(name);
        let color = color.ok_or_else(|| format!("{name} is not a colour of a theme"))?;
        *color = read(value)?;
        Ok(())
    }

    /// This palette under the colours of a theme file: the terminal's colours are at its top, the interface's in `colors`.
    pub fn with(&self, theme: &Value) -> Result<Self, String> {
        let mut all = self.clone();
        for (name, value) in theme.as_object().into_iter().flatten() {
            match name.as_str() {
                "colors" => {}
                "foreground" => all.set("terminal_foreground", value)?,
                name => all.set(name, value)?,
            }
        }
        for (name, value) in theme["colors"].as_object().into_iter().flatten() {
            all.set(name, value)?;
        }
        all.sidebar = all.sidebar.alpha(1.0);
        // In files from before, `selected` was the ground of a card. What is chosen could not be seen in it.
        if all.selected == all.background {
            all.selected = self.selected;
        }
        Ok(all)
    }
}

/// The themes that come with the client, beside Vibest's own two: a name and the text of its file.
pub const BUNDLED: [(&str, &str); 16] = [
    ("ink", include_str!("../assets/themes/ink.json")),
    ("moss", include_str!("../assets/themes/moss.json")),
    ("atom-one-dark", include_str!("../assets/themes/atom-one-dark.json")),
    ("atom-one-light", include_str!("../assets/themes/atom-one-light.json")),
    (
        "catppuccin-latte",
        include_str!("../assets/themes/catppuccin-latte.json"),
    ),
    (
        "catppuccin-mocha",
        include_str!("../assets/themes/catppuccin-mocha.json"),
    ),
    ("everforest-dark", include_str!("../assets/themes/everforest-dark.json")),
    (
        "everforest-light",
        include_str!("../assets/themes/everforest-light.json"),
    ),
    ("gruvbox-dark", include_str!("../assets/themes/gruvbox-dark.json")),
    ("gruvbox-light", include_str!("../assets/themes/gruvbox-light.json")),
    ("rose-pine", include_str!("../assets/themes/rose-pine.json")),
    ("rose-pine-dawn", include_str!("../assets/themes/rose-pine-dawn.json")),
    ("solarized-dark", include_str!("../assets/themes/solarized-dark.json")),
    ("solarized-light", include_str!("../assets/themes/solarized-light.json")),
    ("tokyo-night", include_str!("../assets/themes/tokyo-night.json")),
    (
        "tokyo-night-light",
        include_str!("../assets/themes/tokyo-night-light.json"),
    ),
];

pub static LIGHT: LazyLock<Palette> =
    LazyLock::new(|| vibest(include_str!("../assets/themes/vibest-light.json"), false));
pub static DARK: LazyLock<Palette> = LazyLock::new(|| vibest(include_str!("../assets/themes/vibest-dark.json"), true));

#[expect(clippy::expect_used, reason = "our own two files, which a test reads")]
fn vibest(text: &str, is_dark: bool) -> Palette {
    let theme = serde_json::from_str(text).expect("a theme file");
    Palette::of(Color::TRANSPARENT, is_dark)
        .with(&theme)
        .expect("the colours of a theme")
}

/// A view gets the palette with `k.ext::<Palette>()`. Outside the window's look it is Vibest's own.
impl KitExt for Palette {
    fn derive(kit: &Kit) -> Self {
        match kit.dark {
            true => DARK.clone(),
            false => LIGHT.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn vibests_themes_give_every_colour() {
        for (text, is_dark) in [
            (include_str!("../assets/themes/vibest-light.json"), false),
            (include_str!("../assets/themes/vibest-dark.json"), true),
        ] {
            let theme = serde_json::from_str(text).unwrap();
            let over = |color| Palette::of(color, is_dark).with(&theme).unwrap();
            assert_eq!(over(Color::WHITE), over(Color::BLACK));
        }
    }

    #[test]
    fn words_of_every_theme_can_be_read() {
        let own = [
            ("vibest-light", include_str!("../assets/themes/vibest-light.json")),
            ("vibest-dark", include_str!("../assets/themes/vibest-dark.json")),
        ];
        let contrast = |a: Color, b: Color| {
            let (a, b) = (a.luminance(), b.luminance());
            (a.max(b) + 0.05) / (a.min(b) + 0.05)
        };
        for (name, text) in own.iter().chain(&BUNDLED) {
            let theme: Value = serde_json::from_str(text).unwrap();
            let is_dark = read(&theme["background"]).unwrap().luminance() < 0.2;
            let mode = if is_dark { &DARK } else { &LIGHT };
            let p = mode.with(&theme).unwrap();
            let words = [
                ("foreground", p.foreground),
                ("muted", p.muted_foreground),
                ("accent", p.link),
                ("working", p.working),
                ("blocked", p.blocked),
                ("done", p.done),
                ("failure", p.destructive_foreground),
            ];
            for ground in [p.background, p.sidebar] {
                for (word, color) in words {
                    assert!(contrast(color, ground) >= 4.5, "{name}: {word}");
                }
            }
            assert!(contrast(p.terminal_foreground, p.background) >= 4.5, "{name}: terminal");
        }
    }

    #[test]
    fn a_persons_theme_changes_the_colours_it_names() {
        let theme = json!({ "foreground": "#112233", "colors": { "foreground": "#445566", "hover": "#1f23280f", "accent": "#aa3300" } });
        let mine = LIGHT.with(&theme).unwrap();
        assert_eq!(mine.terminal_foreground, Color::srgb(0x112233));
        assert_eq!(mine.foreground, Color::srgb(0x445566));
        assert_eq!(
            (mine.accent, mine.link),
            (Color::srgba(0x1f23280f), Color::srgb(0xaa3300))
        );
        assert_eq!(mine.background, LIGHT.background);
        for (_, text) in BUNDLED {
            LIGHT.with(&serde_json::from_str(text).unwrap()).unwrap();
        }
    }

    #[test]
    fn what_is_chosen_shows_in_a_theme_that_gives_it_the_colour_of_the_pane() {
        let theme = json!({ "background": "#fdf6e3", "colors": { "selected": "#fdf6e3" } });
        assert_eq!(LIGHT.with(&theme).unwrap().selected, LIGHT.selected);
    }

    #[test]
    fn a_theme_says_which_colour_it_has_wrong() {
        let wrong = |theme| LIGHT.with(&theme).unwrap_err();
        assert_eq!(
            wrong(json!({ "colors": { "muted": "grey" } })),
            "\"grey\" is not #rrggbb or #rrggbbaa"
        );
        assert_eq!(
            wrong(json!({ "colors": { "text": "#ffffff" } })),
            "text is not a colour of a theme"
        );
    }

    #[test]
    fn chrome_opacity_in_a_theme_or_override_gives_a_solid_sidebar() {
        let theme = json!({ "colors": { "chrome": "#12345680" } });
        let mine = DARK.with(&theme).unwrap();
        assert_eq!(mine.sidebar, Color::srgb(0x123456));
        let overridden = mine.with(&json!({ "colors": { "chrome": "#abcdef40" } })).unwrap();
        assert_eq!(overridden.sidebar, Color::srgb(0xabcdef));
    }
}

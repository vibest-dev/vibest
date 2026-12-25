//! From the present client, apps/vibest-desktop/crates/app/src/theme.rs at 1761c6f50; changed: Rune's colours, and a
//! theme is read when the app starts instead of when it is built.
//!
//! The colours of a theme. They come only from the files in assets/themes and from the person's own themes: no colour is
//! written by hand in this package.

use std::sync::LazyLock;

use rune::Color;
use rune_kit::{Kit, KitExt};
use serde_json::Value;

macro_rules! palette {
    ($($name:ident)+) => {
        /// The colours of a theme, by the names its file gives them. The file calls `terminal_foreground` `foreground`,
        /// at its top; the `foreground` here is the one in its `colors`.
        #[derive(Clone, Debug, PartialEq)]
        pub struct Palette {
            pub ansi: [Color; 16],
            $(pub $name: Color,)+
        }

        impl Palette {
            const fn of(color: Color) -> Self {
                Self { ansi: [color; 16], $($name: color,)+ }
            }

            fn set(&mut self, name: &str, value: &Value) -> Result<(), String> {
                match name {
                    "ansi" => {
                        let colors = value.as_array().filter(|colors| colors.len() == self.ansi.len());
                        for (color, value) in self.ansi.iter_mut().zip(colors.ok_or("ansi takes 16 colours")?) {
                            *color = read(value)?;
                        }
                    }
                    $(stringify!($name) => self.$name = read(value)?,)+
                    name => return Err(format!("{name} is not a colour of a theme")),
                }
                Ok(())
            }
        }
    };
}

palette! {
    background terminal_foreground selection cursor canvas chrome surface popover raised hover selected border input
    foreground muted dim accent accent_foreground solid solid_foreground working blocked done idle unknown issue_backlog
    issue_todo issue_in_progress issue_in_review issue_blocked issue_done issue_canceled
}

fn read(value: &Value) -> Result<Color, String> {
    let text = value.as_str().unwrap_or_default();
    rune::hex(text).ok_or_else(|| format!("{value} is not #rrggbb or #rrggbbaa"))
}

impl Palette {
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
        Ok(all)
    }
}

/// The themes that come with the client, beside Vibest's own two: a name and the text of its file.
pub const BUNDLED: [(&str, &str); 3] = [
    ("ink", include_str!("../assets/themes/ink.json")),
    ("moss", include_str!("../assets/themes/moss.json")),
    ("atom-one-dark", include_str!("../assets/themes/atom-one-dark.json")),
];

pub static LIGHT: LazyLock<Palette> = LazyLock::new(|| vibest(include_str!("../assets/themes/vibest-light.json")));
pub static DARK: LazyLock<Palette> = LazyLock::new(|| vibest(include_str!("../assets/themes/vibest-dark.json")));

#[expect(clippy::expect_used, reason = "our own two files, which a test reads")]
fn vibest(text: &str) -> Palette {
    let theme = serde_json::from_str(text).expect("a theme file");
    Palette::of(Color::TRANSPARENT)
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
        for text in [
            include_str!("../assets/themes/vibest-light.json"),
            include_str!("../assets/themes/vibest-dark.json"),
        ] {
            let theme = serde_json::from_str(text).unwrap();
            let over = |color| Palette::of(color).with(&theme).unwrap();
            assert_eq!(over(Color::WHITE), over(Color::BLACK));
        }
    }

    #[test]
    fn a_persons_theme_changes_the_colours_it_names() {
        let theme = json!({ "foreground": "#112233", "colors": { "foreground": "#445566", "hover": "#1f23280f" } });
        let mine = LIGHT.with(&theme).unwrap();
        assert_eq!(mine.terminal_foreground, Color::srgb(0x112233));
        assert_eq!(mine.foreground, Color::srgb(0x445566));
        assert_eq!(mine.hover, Color::srgba(0x1f23280f));
        assert_eq!(mine.background, LIGHT.background);
        for (_, text) in BUNDLED {
            LIGHT.with(&serde_json::from_str(text).unwrap()).unwrap();
        }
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
}

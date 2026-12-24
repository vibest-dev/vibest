//! What the person chose about the client, a Global that whoever draws with it observes. `files` reads and writes it.

pub mod files;

use std::collections::BTreeMap;
use std::sync::LazyLock;

use gpui_kit::{App, Global};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::style::{self, MONO, SANS};
use crate::theme;

/// The themes that come with the app.
pub const LIGHT: &str = "vibest-light";
pub const DARK: &str = "vibest-dark";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ColorMode {
    System,
    Light,
    Dark,
}

/// How a project is marked: by a dot in its colour, or by its favicon or its letters on that colour.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Marks {
    Color,
    Letter,
}

/// How the agents under an agent start in the list of Agents.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Helpers {
    Show,
    Folded,
}

/// Which Option keys are Alt for the programs in a terminal; the others type characters. Auto is On for a US keyboard.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OptionKey {
    Auto,
    On,
    Off,
    Left,
    Right,
}

/// The names of the themes in use.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ThemeName {
    Always(String),
    ByMode { light: String, dark: String },
}

impl ThemeName {
    pub fn light(&self) -> &str {
        match self {
            Self::Always(name) | Self::ByMode { light: name, .. } => name,
        }
    }

    pub fn dark(&self) -> &str {
        match self {
            Self::Always(name) | Self::ByMode { dark: name, .. } => name,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Settings {
    pub color_mode: ColorMode,
    pub theme: ThemeName,
    /// Single colours over the theme's, by name.
    pub colors: BTreeMap<String, String>,
    pub zoom: f64,
    pub interface_font: String,
    pub terminal_font: String,
    pub terminal_font_size: f64,
    pub terminal_font_weight: u16,
    pub terminal_font_weight_bold: u16,
    pub terminal_ligatures: bool,
    pub terminal_right_to_left: bool,
    pub terminal_minimum_contrast: f64,
    pub terminal_scrollbar: bool,
    pub copy_on_select: bool,
    pub clipboard_write: bool,
    pub terminal_line_height: f64,
    pub terminal_cell_width: f64,
    pub terminal_scroll_speed: f64,
    pub project_marks: Marks,
    pub helpers: Helpers,
    /// How much of the background lies over the panes without the keyboard.
    pub pane_fade: f64,
    pub option_key: OptionKey,
    pub sounds: bool,
    /// A sound of macOS by name, or a file; so is the next.
    pub sound_needs_you: String,
    pub sound_finished: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            color_mode: ColorMode::System,
            theme: ThemeName::ByMode {
                light: LIGHT.into(),
                dark: DARK.into(),
            },
            colors: BTreeMap::new(),
            zoom: 1.,
            interface_font: SANS.into(),
            terminal_font: MONO.into(),
            terminal_font_size: 14.,
            terminal_font_weight: 500,
            terminal_font_weight_bold: 700,
            terminal_ligatures: false,
            terminal_right_to_left: false,
            terminal_minimum_contrast: 1.,
            terminal_scrollbar: true,
            copy_on_select: true,
            clipboard_write: true,
            terminal_line_height: 1.,
            terminal_cell_width: 1.,
            terminal_scroll_speed: 1.,
            project_marks: Marks::Letter,
            helpers: Helpers::Show,
            pane_fade: 0.,
            option_key: OptionKey::On,
            sounds: true,
            sound_needs_you: "Ping".into(),
            sound_finished: "Glass".into(),
        }
    }
}

impl Global for Settings {}

/// The range and the step of a number, for its file and its control.
pub struct Range {
    pub min: f64,
    pub max: f64,
    pub step: f64,
}

const fn range(min: f64, max: f64, step: f64) -> Range {
    Range { min, max, step }
}

pub const ZOOM: Range = range(0.5, 3., 0.1);
pub const FONT_SIZE: Range = range(8., 32., 1.);
pub const FONT_WEIGHT: Range = range(100., 900., 100.);
pub const CONTRAST: Range = range(1., 21., 1.);
pub const LINE_HEIGHT: Range = range(0.8, 2., 0.1);
pub const CELL_WIDTH: Range = range(0.8, 2., 0.05);
pub const SCROLL_SPEED: Range = range(0.1, 5., 0.1);
pub const PANE_FADE: Range = range(0., 1., 0.05);

impl Settings {
    pub fn parse(text: &str) -> Result<Self, String> {
        let settings: Self = serde_json::from_str(text).map_err(|error| error.to_string())?;
        for (name, value, range) in [
            ("zoom", settings.zoom, ZOOM),
            ("terminalFontSize", settings.terminal_font_size, FONT_SIZE),
            ("terminalFontWeight", settings.terminal_font_weight.into(), FONT_WEIGHT),
            (
                "terminalFontWeightBold",
                settings.terminal_font_weight_bold.into(),
                FONT_WEIGHT,
            ),
            ("terminalMinimumContrast", settings.terminal_minimum_contrast, CONTRAST),
            ("terminalLineHeight", settings.terminal_line_height, LINE_HEIGHT),
            ("terminalCellWidth", settings.terminal_cell_width, CELL_WIDTH),
            ("terminalScrollSpeed", settings.terminal_scroll_speed, SCROLL_SPEED),
            ("paneFade", settings.pane_fade, PANE_FADE),
        ] {
            if !(range.min..=range.max).contains(&value) {
                return Err(format!(
                    "{name} is {value}; it goes from {} to {}",
                    range.min, range.max
                ));
            }
        }
        // Every palette has the same names.
        let colors = theme::LIGHT.with(&json!({ "colors": settings.colors }));
        colors.map_err(|error| format!("colors: {error}"))?;
        Ok(settings)
    }

    pub fn text(&self) -> String {
        let json = |settings: &Self| serde_json::to_value(settings).expect("settings are JSON");
        let (mut chosen, defaults) = (json(self), json(&Self::default()));
        if let Some(chosen) = chosen.as_object_mut() {
            chosen.retain(|name, value| *value != defaults[name.as_str()]);
        }
        format!("{chosen:#}\n")
    }
}

pub fn get(cx: &App) -> &Settings {
    static DEFAULT: LazyLock<Settings> = LazyLock::new(Settings::default);
    cx.try_global().unwrap_or(&DEFAULT)
}

pub fn change(cx: &mut App, edit: impl FnOnce(&mut Settings)) {
    edit(cx.default_global());
    files::show(cx);
    files::save(files::SETTINGS, get(cx).text(), cx);
}

/// Uses a theme in the mode that is shown, and leaves the other mode its own.
fn use_theme(name: String, cx: &mut App) {
    let is_dark = style::is_dark(cx);
    change(cx, |settings| {
        let (mut light, mut dark) = (settings.theme.light().to_string(), settings.theme.dark().to_string());
        *if is_dark { &mut dark } else { &mut light } = name;
        settings.theme = ThemeName::ByMode { light, dark };
    });
}

/// The next zoom in steps of a tenth; no steps lead back to 1.
fn next_zoom(zoom: f64, steps: i32) -> f64 {
    match steps {
        0 => 1.,
        steps => (((zoom * 10.).round() + f64::from(steps)) / 10.).clamp(ZOOM.min, ZOOM.max),
    }
}

pub fn zoom_by(steps: i32, cx: &mut App) {
    change(cx, |settings| settings.zoom = next_zoom(settings.zoom, steps));
}

/// The zoom of the first start: a main screen this wide is read from further away (herdr-app settings.rs first_zoom).
pub fn first_zoom(screen_width: f32) -> f64 {
    if screen_width >= 2400. { 1.2 } else { 1. }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_holds_what_differs() {
        assert_eq!(Settings::default().text(), "{}\n");
        let mut settings = Settings::default();
        settings.zoom = next_zoom(settings.zoom, 2);
        settings.color_mode = ColorMode::Dark;
        let text = settings.text();
        assert_eq!(text, "{\n  \"colorMode\": \"dark\",\n  \"zoom\": 1.2\n}\n");
        assert_eq!(Settings::parse(&text), Ok(settings));
        assert!(Settings::parse(r#"{ "zoom": 9 }"#).unwrap_err().contains("zoom is 9"));
        assert!(Settings::parse(r#"{ "zom": 1 }"#).is_err());
    }

    #[test]
    fn zoom_goes_in_tenths() {
        assert_eq!(next_zoom(1., 1), 1.1);
        assert_eq!(next_zoom(1.1, -1), 1.);
        assert_eq!(next_zoom(3., 1), 3.);
        assert_eq!(next_zoom(1.7, 0), 1.);
    }
}
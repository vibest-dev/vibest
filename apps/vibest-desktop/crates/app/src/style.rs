//! The herdr-app vibest palettes (crate::theme) as GPUI Kit's light and dark themes, so Kit components draw in the same
//! colours, whichever mode the system switches to; and the sizes the herdr-app vibest layout uses
//! (apps/vibest-herdr-app-layout/src/shared/tokens.ts, text-size.ts, metrics.ts).

use std::rc::Rc;

use gpui_kit::component::{Theme as Kit, ThemeConfig, ThemeMode};
use gpui_kit::{App, FontWeight, Hsla, Window, rgba};
use serde_json::json;

use crate::glass;
use crate::theme::{DARK, LIGHT, Palette, Rgba};

pub const TITLE: f32 = 18.;
pub const SECTION: f32 = 13.;
pub const BODY: f32 = 14.;
pub const META: f32 = 12.;

pub const RADIUS: f32 = 8.;
pub const RADIUS_SMALL: f32 = 4.;
/// A pane's gap to the window edge and to the pane beside it.
pub const EDGE: f32 = 6.;
pub const CARD_INSET_X: f32 = 12.;
pub const CARD_INSET_Y: f32 = 6.;
pub const CONTROL_INSET_X: f32 = 8.;
pub const SECTION_GAP: f32 = 8.;
pub const CARD_STACK_GAP: f32 = 4.;
pub const INLINE_GAP: f32 = 8.;
pub const INLINE_GAP_TIGHT: f32 = 4.;
pub const ROW_HEIGHT: f32 = 24.;
pub const TAB_HEIGHT: f32 = 28.;
pub const HEADING_HEIGHT: f32 = 28.;
pub const CARD_ROW_HEIGHT: f32 = 36.;
pub const HIT_BOX: f32 = 24.;
pub const CHROME_ICON: f32 = 16.;
pub const INLINE_ICON: f32 = 14.;
/// The interface's font and the terminal's; assets::fonts has their files.
pub const SANS: &str = "Geist";
pub const MONO: &str = "Geist Mono";
/// The terminal's text size and weight, herdr-app's defaults.
pub const TERMINAL: f32 = 14.;
pub const TERMINAL_WEIGHT: FontWeight = FontWeight::MEDIUM;
/// The file of MONO at TERMINAL_WEIGHT, for its line height and underline: CoreText does not find a bundled font by name.
pub const MONO_FILE: &[u8] = include_bytes!("../assets/fonts/GeistMono-Medium.ttf");

pub fn color(c: Rgba) -> Hsla {
    rgba(c.0).into()
}

/// A colour from the shared state's `#rrggbb` strings, such as a project mark.
pub fn hex(c: &str) -> Hsla {
    color(Rgba(
        u32::from_str_radix(c.trim_start_matches('#'), 16).unwrap_or(0) << 8 | 0xff,
    ))
}

/// The palette of the mode Kit draws in.
pub fn palette(cx: &App) -> &'static Palette {
    match Kit::global(cx).is_dark() {
        true => &DARK,
        false => &LIGHT,
    }
}

/// Kit's theme file for one mode: the fonts, and palette colours under Kit's keys. Primary buttons are solid ink on
/// paper, as herdr-app's action pills.
pub fn config(p: &Palette, mode: ThemeMode) -> ThemeConfig {
    let h = |c: Rgba| format!("#{:08x}", c.0);
    let colors = json!({
        "background": h(p.background),
        "foreground": h(p.foreground),
        "border": h(p.border),
        "input.border": h(p.input),
        "ring": h(p.accent),
        "muted.background": h(p.hover),
        "muted.foreground": h(p.muted),
        "accent.background": h(p.hover),
        "accent.foreground": h(p.foreground),
        "primary.background": h(p.solid),
        "primary.foreground": h(p.solid_foreground),
        "secondary.background": h(p.hover),
        "secondary.hover.background": h(p.selected),
        "secondary.active.background": h(p.selected),
        "secondary.foreground": h(p.foreground),
        "popover.background": h(p.popover),
        "popover.foreground": h(p.foreground),
        "sidebar.background": h(p.chrome),
        "sidebar.foreground": h(p.foreground),
        "sidebar.accent.background": h(p.selected),
        "sidebar.accent.foreground": h(p.foreground),
        "sidebar.border": h(p.border),
        "list.hover.background": h(p.hover),
        "list.active.background": h(p.selected),
        "title_bar.background": h(p.chrome),
        "title_bar.border": h(p.border),
        "window.border": h(p.border),
        "selection.background": h(p.selection),
        "danger.background": h(p.blocked),
        "success.background": h(p.done),
        "warning.background": h(p.blocked),
        "info.background": h(p.working),
    });
    serde_json::from_value(json!({
        "name": format!("vibest {}", if mode.is_dark() { "dark" } else { "light" }),
        "mode": mode,
        "font.family": SANS,
        "mono_font.family": MONO,
        "radius": RADIUS as usize,
        "radius.lg": RADIUS as usize,
        "colors": colors,
    }))
    .expect("a Kit theme config")
}

/// Installs the light and dark themes, loads the one for the window's appearance, and loads the other whenever the
/// system appearance changes.
pub fn apply(window: &mut Window, cx: &mut App) {
    Kit::update(cx, |kit| {
        kit.light_theme = Rc::new(config(&LIGHT, ThemeMode::Light));
        kit.dark_theme = Rc::new(config(&DARK, ThemeMode::Dark));
    });
    Kit::sync_system_appearance(Some(window), cx);
    window
        .observe_window_appearance(|window, cx| Kit::sync_system_appearance(Some(window), cx))
        .detach();
    glass::install(window, cx);
}

/// Switches between light and dark (the settings button).
pub fn toggle_mode(window: &mut Window, cx: &mut App) {
    let next = match Kit::global(cx).is_dark() {
        true => ThemeMode::Light,
        false => ThemeMode::Dark,
    };
    Kit::change(next, Some(window), cx);
}

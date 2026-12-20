//! Registers the web client's tokens (crate::theme, from packages/ui/tokens.json) as GPUI Kit's light and dark themes,
//! so Kit components draw in the coss look, and whichever mode the system switches to loads them.

use std::rc::Rc;

use gpui_kit::component::{Theme as Kit, ThemeConfig, ThemeMode};
use gpui_kit::{App, Hsla, Window, rgba};
use serde_json::json;

use crate::theme::{DARK, LIGHT, Rgba, Theme};

pub fn color(c: Rgba) -> Hsla {
    rgba(c.0).into()
}

/// A colour from the shared state's `#rrggbb` strings, such as a project mark.
pub fn hex(c: &str) -> Hsla {
    color(Rgba(
        u32::from_str_radix(c.trim_start_matches('#'), 16).unwrap_or(0) << 8 | 0xff,
    ))
}

/// The tokens of the mode Kit draws in.
pub fn tokens(cx: &App) -> &'static Theme {
    match Kit::global(cx).is_dark() {
        true => &DARK,
        false => &LIGHT,
    }
}

/// Kit's theme file for one mode: token colours under Kit's keys, radii from the tokens.
pub fn config(t: &Theme, mode: ThemeMode) -> ThemeConfig {
    let c = &t.colors;
    let h = |c: Rgba| format!("#{:08x}", c.0);
    let colors = json!({
        "background": h(c.background),
        "foreground": h(c.foreground),
        "border": h(c.border),
        "input.border": h(c.input),
        "ring": h(c.ring),
        "muted.background": h(c.muted),
        "muted.foreground": h(c.muted_foreground),
        "accent.background": h(c.accent),
        "accent.foreground": h(c.accent_foreground),
        "primary.background": h(c.primary),
        "primary.foreground": h(c.primary_foreground),
        "secondary.background": h(c.secondary),
        "secondary.hover.background": h(c.accent),
        "secondary.active.background": h(c.accent),
        "secondary.foreground": h(c.secondary_foreground),
        "popover.background": h(c.popover),
        "popover.foreground": h(c.popover_foreground),
        "sidebar.background": h(c.sidebar),
        "sidebar.foreground": h(c.sidebar_foreground),
        "sidebar.accent.background": h(c.sidebar_accent),
        "sidebar.accent.foreground": h(c.sidebar_accent_foreground),
        "sidebar.border": h(c.sidebar_border),
        "sidebar.primary.background": h(c.sidebar_primary),
        "sidebar.primary.foreground": h(c.sidebar_primary_foreground),
        "list.hover.background": h(c.accent),
        "list.active.background": h(c.sidebar_accent),
        "title_bar.background": h(c.sidebar),
        "title_bar.border": h(c.sidebar_border),
        "window.border": h(c.border),
        "danger.background": h(c.destructive),
        "success.background": h(c.success),
        "warning.background": h(c.warning),
        "info.background": h(c.info),
        "chart.1": h(c.chart_1),
        "chart.2": h(c.chart_2),
        "chart.3": h(c.chart_3),
        "chart.4": h(c.chart_4),
        "chart.5": h(c.chart_5),
    });
    serde_json::from_value(json!({
        "name": format!("vibest {}", if mode.is_dark() { "dark" } else { "light" }),
        "mode": mode,
        "radius": t.radius.lg as usize,
        "radius.lg": t.radius.xl as usize,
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
}

//! Frosted glass: a surface that floats over the window blurs what is behind it, and the window's chrome shows the
//! blurred desktop. With "Reduce transparency" on in System Settings both are solid.
//!
//! GPUI Kit paints its menus, popovers, selects, tooltips and notifications with the theme's popover colour, so the
//! glass is put on that colour and views do nothing for it. A dialog is painted with the page colour and needs
//! [`surface`]. Radius, border and shadow stay Kit's. The blur is drawn by vendor/gpui_platform_apple.

use gpui_kit::base::{Root, Theme as BaseTheme};
use gpui_kit::component::Theme as Kit;
use gpui_kit::{App, Hsla, Styled, Window, WindowBackgroundAppearance, transparent_black};
use objc2_app_kit::NSWorkspace;

use crate::style::{color, palette};

/// How far glass blurs what is behind it: the Gaussian's deviation, in points.
const BLUR: f32 = 24.;
/// How much of the colour behind it glass covers with its own: over pure white and over pure black, text in the
/// foreground colour keeps a contrast of 7:1 on it, and muted text 3:1 (tests/glass.rs).
pub const COVER: f32 = 0.82;

/// Gives a floating surface that Kit does not paint with the popover colour, such as a dialog, the same glass.
pub fn surface<E: Styled>(element: E, cx: &App) -> E {
    element.bg(Kit::global(cx).popover)
}

/// The window's own fill, around and between the panes.
pub fn chrome(cx: &App) -> Hsla {
    let chrome = color(palette(cx).chrome);
    match Kit::global(cx).popover.is_opaque() {
        true => chrome,
        false => chrome.alpha(COVER),
    }
}

/// Turns the window's surfaces to glass and keeps them so when the theme or "Reduce transparency" changes. Called
/// while the window is built, after its themes are installed.
pub fn install(window: &mut Window, cx: &mut App) {
    follow(window, cx);
    window.observe_global::<Kit>(cx, follow).detach();
    // The window has its root only once it is built.
    window.defer(cx, |window, cx| {
        let Some(Some(root)) = window.root::<Root>() else {
            return;
        };
        root.update(cx, |root, cx| {
            // Kit fills the whole window with the page colour, which would hide the desktop.
            root.style().background = Some(transparent_black().into());
            // The setting is changed in another application, so it is read again when this one comes back.
            cx.observe_window_activation(window, |_, window, cx| follow(window, cx))
                .detach();
            cx.notify();
        });
    });
}

fn follow(window: &mut Window, cx: &mut App) {
    let solid = NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency();
    apply(solid, window, cx);
}

/// Puts the glass on the theme, or with `solid` takes it off. A theme that is loaded again comes without it.
pub fn apply(solid: bool, window: &mut Window, cx: &mut App) {
    let plain = color(palette(cx).popover);
    let popover = match solid {
        true => plain,
        false => gpui_platform_apple::glass::tint(plain.alpha(COVER), BLUR),
    };
    if Kit::global(cx).popover != popover {
        Kit::update(cx, |kit| kit.popover = popover);
    }
    // Kit hands the popover colour on as Base's surface colour, which fills the tables in a page's text: those do not
    // float.
    if BaseTheme::global(cx).tokens.colors.surface != plain {
        BaseTheme::global_mut(cx).tokens.colors.surface = plain;
    }
    window.set_background_appearance(match solid {
        true => WindowBackgroundAppearance::Opaque,
        false => WindowBackgroundAppearance::Blurred,
    });
}

//! From the present client, apps/vibest-desktop/crates/app/src/style.rs and glass.rs at 1761c6f50; changed: the look is
//! a kit of Rune's in place of a theme of GPUI Kit, and it is put on around the page.
//!
//! How the interface looks: the person's colours, fonts and zoom on every control of Rune's kit, and glass under what
//! floats. With "Reduce transparency" on in System Settings what floats is solid.

use rune::{Color, ColorScheme, Cx, El, Spring, Tx};
use rune_kit::{
    BadgeMetrics, ButtonMetrics, BySize, CheckboxColors, FieldMetrics, FocusRingMetrics, IconButtonLook,
    IconButtonMetrics, KeybindMetrics, Kit, KitCx as _, KitTheme, MenuMetrics, PaletteFocus, PaletteSeed,
    PopoverMetrics, PopupBackdrop, PopupRowMetrics, RadioLook, StateColors, SwitchLook, TooltipAppearance,
    TooltipStyle,
};
use vibest_kernel::{App, Slot};

use crate::motion;
use crate::style::{
    BUTTON_ICON_XS_SIZE, CODE, CONTROL_INSET_X, MENU_ROW, RADIUS_MD, RADIUS_XS, SIZE_ICON, SIZE_ICON_SM, TEXT_SM,
    TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use crate::theme::{DARK, LIGHT, Palette};

/// The interface's font and the terminal's; apps/desktop has their files.
pub const SANS: &str = "Geist";
pub const MONO: &str = "Geist Mono";

/// How far glass blurs what is behind it: the Gaussian's deviation, in points.
const BLUR: f32 = 24.0;
/// How much of the colour behind it glass covers with its own: over pure white and over pure black, text in the
/// foreground colour keeps a contrast of 7:1 on it, and muted text 3:1.
const COVER: f32 = 0.82;
/// The same for the window's frame, which is large and always there: only a hint of what is behind the window shows.
pub const FRAME_COVER: f32 = 0.93;

/// How the interface looks, as the person set it.
#[derive(Clone)]
pub struct Look {
    pub mode: ColorScheme,
    pub zoom: f32,
    pub sans: String,
    pub mono: String,
    pub light: Palette,
    pub dark: Palette,
}

impl Default for Look {
    fn default() -> Self {
        Self {
            mode: ColorScheme::System,
            zoom: 1.0,
            sans: SANS.into(),
            mono: MONO.into(),
            light: LIGHT.clone(),
            dark: DARK.clone(),
        }
    }
}

pub(crate) static LOOK: Slot<Worn> = Slot::new();

/// The look, and the kits made from it.
pub(crate) struct Worn {
    look: Look,
    glass: KitTheme,
    solid: KitTheme,
}

impl Default for Worn {
    fn default() -> Self {
        Self::new(Look::default())
    }
}

impl Worn {
    fn new(look: Look) -> Self {
        let theme = |cover| {
            let (mode, light, dark) = (look.mode, look.light.clone(), look.dark.clone());
            // The mode of a window is for its frame alone: env.dark stays what the system has.
            KitTheme::new(move |env| {
                let is_dark = match mode {
                    ColorScheme::System => env.dark,
                    ColorScheme::Light => false,
                    ColorScheme::Dark => true,
                };
                kit(if is_dark { &dark } else { &light }, cover)
            })
        };
        Self {
            glass: theme(COVER),
            solid: theme(1.0),
            look,
        }
    }
}

pub fn look(app: &App) -> &Look {
    &app[&LOOK].look
}

/// Draws the interface with this look from now on.
pub fn set(app: &mut App, look: Look, tx: &mut Tx) {
    tx.set_color_scheme(look.mode);
    tx.set_font_families(look.sans.as_str(), look.mono.as_str());
    app[&LOOK] = Worn::new(look);
}

/// Draws the window's page and what lies over it in the look. In it `cx.kit()` is the kit, and `kit.ext::<Palette>()`
/// has the colours.
pub fn wear(app: &App, cx: &mut Cx<App>, page: impl FnOnce(&mut Cx<App>) -> El) -> El {
    let worn = &app[&LOOK];
    cx.zoom(worn.look.zoom);
    let theme = match cx.system_reduced_transparency() {
        true => &worn.solid,
        false => &worn.glass,
    };
    cx.with_kit(theme, |cx| {
        let k = cx.kit();
        let p = k.ext::<Palette>();
        let tip = TooltipStyle::from_kit(&k, TooltipAppearance::Compact)
            .fill(p.popover)
            .ink(p.foreground)
            .border(1.0, p.border)
            .radius(RADIUS_MD)
            .padding(CONTROL_INSET_X, 4.0)
            .font(TEXT_XS);
        cx.help_look(tip.help_look());
        page(cx)
    })
}

/// The kit for a list in which the pointer or the keys choose a row. That row has the fill of what is chosen; the kit
/// gives it the fill of what is under the pointer, which is faint here.
pub fn for_list(k: &Kit) -> Kit {
    let mut k = k.clone();
    k.c.hover = k.c.pressed;
    k
}

/// Rune's kit in the colours, sizes and times of the client. What floats covers this much of what is behind it.
fn kit(p: &Palette, cover: f32) -> Kit {
    let seed = PaletteSeed {
        bg: p.background,
        fg: p.foreground,
        accent: p.link,
    };
    let mut k = Kit::from_palette_focus(seed, PaletteFocus::Accent);
    colors(&mut k, p);

    k.radius.xs = RADIUS_XS;
    (k.radius.sm, k.radius.md, k.radius.lg, k.radius.xl) = (RADIUS_MD, RADIUS_MD, RADIUS_MD, RADIUS_MD);
    (k.ty.ui, k.ty.ui_medium, k.ty.ui_compact) = (TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM);
    (k.ty.body, k.ty.body_medium) = (TEXT_SM, TEXT_SM_MEDIUM);
    (k.ty.text_small, k.ty.text_small_medium) = (TEXT_SM, TEXT_SM_MEDIUM);
    (k.ty.small, k.ty.small_medium) = (TEXT_XS, TEXT_XS_MEDIUM);
    (k.ty.text_xsmall, k.ty.text_xsmall_medium) = (TEXT_XS, TEXT_XS_MEDIUM);
    k.ty.mono = CODE;
    let fade = motion::glide(motion::FAST);
    k.motion.hover = Some((fade, fade));
    k.motion.control = Spring::new(motion::BASE, 0.0);
    k.motion.overlay = Spring::new(motion::BASE, 0.0);
    k.motion.disclosure = Spring::new(motion::SLOW, 0.0);

    let button = |height, padding_x, icon| ButtonMetrics {
        height,
        padding_x,
        radius: RADIUS_MD,
        icon,
    };
    let square = |size, icon| IconButtonMetrics {
        size,
        radius: RADIUS_MD,
        icon,
    };
    let m = &mut k.metrics;
    m.button = Some(BySize {
        mini: button(20.0, 6.0, 12.0),
        small: button(24.0, CONTROL_INSET_X, SIZE_ICON_SM),
        regular: button(28.0, 10.0, SIZE_ICON),
        large: button(32.0, 12.0, SIZE_ICON),
        extra_large: button(36.0, 16.0, SIZE_ICON),
    });
    m.icon_button = Some(BySize {
        mini: square(16.0, 12.0),
        small: square(20.0, SIZE_ICON_SM),
        regular: square(BUTTON_ICON_XS_SIZE, SIZE_ICON),
        large: square(28.0, SIZE_ICON),
        extra_large: square(36.0, 20.0),
    });
    m.icon_button_look = Some(IconButtonLook {
        active_fill: Some(p.selected),
        active_hover: Some(p.accent),
        active_ink: Some(p.foreground),
    });
    m.focus_ring = Some(FocusRingMetrics::inset(2.0));
    m.field = Some(FieldMetrics {
        height: 28.0,
        large_height: 32.0,
        padding_x: CONTROL_INSET_X,
        radius: RADIUS_MD,
        focus_width: 1.0,
        focus_offset: -1.0,
    });
    m.popup_row = Some(PopupRowMetrics {
        height: MENU_ROW,
        radius: RADIUS_XS,
        selected_fill: None,
    });
    m.popup_backdrop = Some(match cover < 1.0 {
        true => PopupBackdrop::frosted(BLUR, cover),
        false => PopupBackdrop::NONE,
    });
    let outline = if k.dark { p.ring } else { p.border };
    let checkbox = CheckboxColors {
        fill: p.primary,
        border: p.primary,
        mark: p.primary_foreground,
        unchecked_fill: Some(p.background),
        unchecked_border: Some(outline),
        radius: RADIUS_XS,
        ..CheckboxColors::kit(&k)
    };
    let menu = MenuMetrics {
        padding: 5.0,
        standard_padding: 5.0,
        border_width: 1.0,
        border_color: Some(p.border),
        ..MenuMetrics::kit(&k)
    };
    let popover = PopoverMetrics {
        border_color: Some(p.border),
        ..PopoverMetrics::kit(&k)
    };
    let keybind = KeybindMetrics {
        height: 18.0,
        padding_x: 4.0,
        radius: RADIUS_XS,
        border_width: 1.0,
        border_color: p.border,
        label: TEXT_XS,
        fill: Some(p.background),
        text_color: Some(p.muted_foreground),
    };
    let badge = BadgeMetrics {
        height: 20.0,
        padding_x: 6.0,
        radius: RADIUS_XS,
        border_width: 0.0,
    };
    let switch = SwitchLook::flat(&k);
    let mut radio = RadioLook::flat(&k);
    if k.dark {
        radio.unchecked_border = checkbox.unchecked_border;
        radio.border_width = checkbox.border_width;
    }
    let m = &mut k.metrics;
    (m.checkbox, m.switch_look, m.radio_look) = (Some(checkbox), Some(switch), Some(radio));
    (m.menu, m.popover, m.keybind, m.badge) = (Some(menu), Some(popover), Some(keybind), Some(badge));
    k.extensions.insert(p.clone());
    k
}

fn colors(k: &mut Kit, p: &Palette) {
    let dark = k.dark;
    let c = &mut k.c;
    (c.page, c.bg_deep, c.bg_base, c.bg_button_neutral) = (p.sidebar, p.sidebar, p.background, p.background);
    (c.layer_01, c.layer_02, c.layer_03, c.layer_04) = (p.popover, p.raised, p.selected, p.ring);
    (c.surface_raised, c.surface_raised_base, c.surface_float) = (p.popover, p.popover, p.popover);
    (c.surface_hover, c.surface_raised_hover) = (p.accent, p.accent);
    (c.bg_contrast, c.bg_accent, c.bg_inverse, c.bg_icon_button_contrast) =
        (p.primary, p.primary, p.primary, p.primary);
    (c.text_base, c.text_strong, c.std_text) = (p.foreground, p.foreground, p.foreground);
    (c.text_muted, c.text_weak, c.text_faint) = (p.muted_foreground, p.muted_foreground, p.dim);
    (c.text_contrast, c.text_inverse, c.text_invert_strong) =
        (p.primary_foreground, p.primary_foreground, p.primary_foreground);
    (c.icon_base, c.std_icon_strong, c.icon_muted, c.std_icon) =
        (p.foreground, p.foreground, p.muted_foreground, p.muted_foreground);
    (c.icon_faint, c.icon_weaker) = (p.dim, p.dim);
    (c.icon_contrast, c.icon_inverse, c.std_icon_invert) =
        (p.primary_foreground, p.primary_foreground, p.primary_foreground);
    (c.submit_fg, c.submit_icon) = (p.primary_foreground, p.primary_foreground);
    (c.text_accent, c.icon_accent, c.border_focus) = (p.link, p.link, p.link);
    (c.border_base, c.border_muted, c.border_strong, c.std_border) = (p.input, p.border, p.dim, p.border);
    (c.hover, c.pressed) = (p.accent, p.selected);
    (c.knob, c.knob_on) = (p.background, p.primary_foreground);
    c.scrim = match dark {
        true => Color::WHITE.alpha(0.03),
        false => Color::BLACK.alpha(0.05),
    };
    let state = |tone: Color| StateColors {
        bg: tone.alpha(0.12),
        fg: tone,
        border: tone.alpha(0.35),
        icon: tone,
    };
    (c.danger, c.warning) = (state(p.blocked), state(p.blocked));
    (c.success, c.info) = (state(p.done), state(p.working));
    // As red as the counts of removed lines.
    k.roles.removed = Some(p.ansi[1]);
}

#[cfg(test)]
mod tests {
    use rune::{Color, hex};

    use super::*;

    /// The WCAG contrast ratio of a text on a colour that covers this much of `behind`, mixed as a browser mixes colours.
    fn contrast(text: Color, surface: Color, cover: f32, behind: Color) -> f32 {
        let part = |c: Color, at: usize| u8::from_str_radix(&c.hex()[at..at + 2], 16).unwrap();
        let mixed = [1, 3, 5].map(|at| {
            let (over, under) = (f32::from(part(surface, at)), f32::from(part(behind, at)));
            (over * cover + under * (1.0 - cover)).round() as u8
        });
        let [r, g, b] = mixed;
        let mixed = hex(&format!("#{r:02x}{g:02x}{b:02x}")).unwrap();
        let (a, b) = (text.luminance(), mixed.luminance());
        (a.max(b) + 0.05) / (a.min(b) + 0.05)
    }

    #[test]
    fn secondary_text_and_unchecked_controls_stand_out() {
        for p in [&*LIGHT, &*DARK] {
            let modified = crate::changed::status_color(vibest_state::changes::FileStatus::Modified, p);
            let grounds = [p.background, p.card, p.canvas].map(|ground| (ground, 1.0, ground));
            let chosen = grounds.map(|(ground, ..)| (p.selected, p.selected.a, ground));
            let faint = grounds.map(|on| (p.dim, on));
            let words = [p.muted_foreground, p.blocked, modified]
                .into_iter()
                .flat_map(|text| grounds.into_iter().chain(chosen).map(move |on| (text, on)));
            for (text, (surface, cover, behind)) in faint.into_iter().chain(words) {
                assert!(
                    contrast(text, surface, cover, behind) >= 4.5,
                    "{} on {}",
                    text.hex(),
                    surface.hex()
                );
            }
        }
        let kit = kit(&DARK, 1.0);
        let check = kit.metrics.checkbox.unwrap().unchecked_border.unwrap();
        let radio = kit.metrics.radio_look.unwrap().unchecked_border.unwrap();
        for stroke in [check, radio, kit.c.layer_04] {
            assert!(contrast(stroke, DARK.selected, DARK.selected.a, DARK.background) >= 3.0);
        }
    }

    #[test]
    fn text_on_glass_is_readable() {
        for p in [&*LIGHT, &*DARK] {
            for (surface, cover) in [(p.popover, COVER), (p.sidebar, FRAME_COVER)] {
                for behind in [Color::WHITE, Color::BLACK] {
                    let text = contrast(p.foreground, surface, cover, behind);
                    let muted = contrast(p.muted_foreground, surface, cover, behind);
                    assert!(text >= 7.0, "text on {} over {}: {text}", surface.hex(), behind.hex());
                    assert!(
                        muted >= 3.0,
                        "muted text on {} over {}: {muted}",
                        surface.hex(),
                        behind.hex()
                    );
                }
            }
        }
    }
}

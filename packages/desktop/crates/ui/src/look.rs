//! From the present client, apps/vibest-desktop/crates/app/src/style.rs and glass.rs at 1761c6f50; changed: the look is
//! a kit of Rune's in place of a theme of GPUI Kit, and it is put on around the page.
//!
//! How the interface looks: the person's colours, fonts and zoom on every control of Rune's kit.

use rune::{Color, ColorScheme, Cx, El, Icon, Shadow, Spring, Tx, el};
use rune_kit::{
    BadgeMetrics, ButtonMetrics, BySize, CheckboxColors, CheckboxMetrics, FieldMetrics, FocusRingMetrics,
    IconButtonLook, IconButtonMetrics, KeybindMetrics, Kit, KitCx as _, KitTheme, MenuMetrics, PaletteFocus,
    PaletteSeed, PopoverMetrics, PopupRowMetrics, RadioLook, SegmentedLook, SegmentedMetrics, StateColors, SwitchLook,
    SwitchMetrics, TextAreaMetrics, TooltipAppearance, TooltipStyle,
};
use vibest_kernel::{App, Slot};

use crate::icons;
use crate::motion;
use crate::parts::icon_place;
use crate::style::{
    BADGE_HEIGHT, BADGE_PADDING, BADGE_ROUNDED, BORDER_FOCUS, BORDER_LINE, BUTTON_HEIGHT, BUTTON_ICON,
    BUTTON_ICON_XS_ICON, BUTTON_ICON_XS_ROUNDED, BUTTON_ICON_XS_SIZE, BUTTON_PADDING, BUTTON_ROUNDED, BUTTON_SM_HEIGHT,
    BUTTON_SM_PADDING, BUTTON_SM_ROUNDED, BUTTON_XS_HEIGHT, BUTTON_XS_ICON, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED,
    CHECKBOX_ROUNDED, CHECKBOX_SIZE, INLINE_GAP, INPUT_HEIGHT, INPUT_PADDING, INPUT_ROUNDED, INPUT_TYPOGRAPHY,
    KBD_HEIGHT, KBD_PADDING, KBD_ROUNDED, KBD_TYPOGRAPHY, MENU_ITEM_HEIGHT, MENU_ITEM_PADDING, MENU_ITEM_ROUNDED,
    MENU_POPUP_PADDING, MENU_POPUP_ROUNDED, OPACITY_SCRIM, OPACITY_TINT_DARK, OPACITY_TINT_LIGHT, RADIO_SIZE,
    RADIUS_LG, RADIUS_SM, RADIUS_XL, RADIUS_XS, SEGMENTED_CONTROL_ITEM_HEIGHT, SEGMENTED_CONTROL_ITEM_PADDING,
    SEGMENTED_CONTROL_PADDING, SEGMENTED_CONTROL_ROUNDED, SIZE_ICON, SIZE_ICON_SM, SPACING_1, SPACING_2,
    SWITCH_PADDING, SWITCH_THUMB, TAB_CLOSE_ROUNDED, TAB_CLOSE_SIZE, TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM_MONO, TEXT_XS,
    TEXT_XS_MEDIUM, TOOLTIP_PADDING, TOOLTIP_ROUNDED, TOOLTIP_TYPOGRAPHY, shadow_control, shadow_float,
};
use crate::theme::{DARK, LIGHT, Palette};

/// The interface's font and the terminal's; apps/desktop has their files.
pub const SANS: &str = "Geist";
pub const MONO: &str = "JetBrains Mono";
/// Also in the app, for whoever chooses it.
pub const GEIST_MONO: &str = "Geist Mono";

/// The person's font for code and terminals, then the app's own, which shows where theirs is not installed.
pub fn or_mono(family: &str) -> String {
    format!("\"{family}\", {MONO}")
}

/// How much of what is behind the window its frame covers with its own colour. Only a hint shows: over pure white and over
/// pure black, text in the foreground colour keeps a contrast of 7:1 on it, and muted text 3:1.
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

/// The look, and the kit made from it.
pub(crate) struct Worn {
    look: Look,
    theme: KitTheme,
}

impl Default for Worn {
    fn default() -> Self {
        Self::new(Look::default())
    }
}

impl Worn {
    fn new(look: Look) -> Self {
        let (mode, light, dark) = (look.mode, look.light.clone(), look.dark.clone());
        // The mode of a window is for its frame alone: env.dark stays what the system has.
        let theme = KitTheme::new(move |env| {
            let is_dark = match mode {
                ColorScheme::System => env.dark,
                ColorScheme::Light => false,
                ColorScheme::Dark => true,
            };
            kit(if is_dark { &dark } else { &light })
        });
        Self { look, theme }
    }
}

pub fn look(app: &App) -> &Look {
    &app[&LOOK].look
}

/// Draws the interface with this look from now on.
pub fn set(app: &mut App, look: Look, tx: &mut Tx) {
    tx.set_color_scheme(look.mode);
    tx.set_font_families(look.sans.as_str(), or_mono(&look.mono).as_str());
    app[&LOOK] = Worn::new(look);
}

/// Draws the window's page and what lies over it in the look. In it `cx.kit()` is the kit, and `kit.ext::<Palette>()`
/// has the colours.
pub fn wear(app: &App, cx: &mut Cx<App>, page: impl FnOnce(&mut Cx<App>) -> El) -> El {
    let worn = &app[&LOOK];
    cx.zoom(worn.look.zoom);
    cx.with_kit(&worn.theme, |cx| {
        let k = cx.kit();
        let p = k.ext::<Palette>();
        let tip = TooltipStyle::from_kit(&k, TooltipAppearance::Compact)
            .fill(p.popover)
            .ink(p.foreground)
            .border(BORDER_LINE, p.border)
            .radius(TOOLTIP_ROUNDED)
            .padding(TOOLTIP_PADDING, SPACING_1)
            .font(TOOLTIP_TYPOGRAPHY);
        cx.help_look(tip.help_look());
        // Rows and tabs are not controls of the kit, whose ring is in its metrics.
        cx.focus_ring(BORDER_FOCUS, -BORDER_FOCUS, p.ring);
        page(cx)
    })
}

/// The kit for a menu. It draws what explains a row, a heading and a key as faint as the words of an empty field.
pub fn for_menu(k: &Kit) -> Kit {
    let mut k = k.clone();
    k.c.text_faint = k.c.text_muted;
    k
}

/// The kit for a list in which the pointer or the keys choose a row. That row has the fill of what is chosen; the kit
/// gives it the fill of what is under the pointer, which is faint in the dark. A light list is as white as what is
/// chosen, and keeps the other fill.
pub fn for_list(k: &Kit) -> Kit {
    let mut k = k.clone();
    if k.c.pressed != k.c.surface_float {
        k.c.hover = k.c.pressed;
    }
    // The kit gives a menu a line, and the list of a select none.
    k.ring = Some(|c| c.border_muted);
    k.elevation.floating.push(line(k.c.border_muted));
    k
}

/// Gives every row of the menus and lists of choices that are open the same room at both ends, and their words one line.
/// The kit has no setting for either: it has 12 before the words of a row and 6 after them, an icon moves only the words
/// of its own row, and the line between two groups runs from edge to edge.
pub fn even_menus(over: &mut [El]) {
    for part in over {
        if part.key_ref() == Some("rows") {
            let mut contents = vec![];
            even_rows(&mut part.children, &mut contents);
            if contents.iter().any(|content| has_icon(content)) {
                for content in contents {
                    let icon = if has_icon(content) {
                        content.children.remove(0)
                    } else {
                        el()
                    };
                    content.children.insert(0, icon_place(icon));
                }
            }
        } else {
            even_menus(&mut part.children);
        }
    }
}

/// Also collects what each row of a menu shows, its icon and its words.
fn even_rows<'a>(rows: &'a mut [El], contents: &mut Vec<&'a mut El>) {
    for row in rows {
        let role = row.role_name();
        if role == "separator" {
            row.set_ml(MENU_ITEM_PADDING);
            row.set_mr(MENU_ITEM_PADDING);
        } else if role == "option" || role.starts_with("menuitem") {
            row.set_px(MENU_ITEM_PADDING);
            contents.extend(row.children.iter_mut().find(|part| part.key_ref() == Some("content")));
        } else if row.key_ref().is_some_and(|key| key.starts_with("label")) {
            row.set_px(MENU_ITEM_PADDING);
        } else {
            even_rows(&mut row.children, contents);
        }
    }
}

fn has_icon(content: &El) -> bool {
    let first = content.children.first();
    first.is_some_and(|first| !matches!(first.key_ref(), Some("label" | "text")))
}

fn line(color: Color) -> Shadow {
    Shadow {
        spread: BORDER_LINE,
        color,
        inset: true,
        ..Shadow::default()
    }
}

/// Our icon for one that the kit does not let us choose: on a number field, under an enlarged picture and in a diff. By
/// name, since the kit keeps those of a diff to itself.
pub(crate) fn instead_of(icon: &Icon) -> Option<&'static Icon> {
    match icon.name {
        "kit-minus" => Some(&icons::MINUS),
        "kit-plus" | "kit-diff-plus" => Some(&icons::PLUS),
        "kit-diff-expand-up" => Some(&icons::CHEVRON_UP),
        "kit-diff-expand-down" => Some(&icons::CHEVRON_DOWN),
        "kit-diff-expand-all" => Some(&icons::UNFOLD),
        _ => None,
    }
}

/// Rune's kit in the colours, sizes and times of the client.
fn kit(p: &Palette) -> Kit {
    let seed = PaletteSeed {
        bg: p.background,
        fg: p.foreground,
        accent: p.link,
    };
    let mut k = Kit::from_palette_focus(seed, PaletteFocus::Accent);
    colors(&mut k, p);

    // The kit gives what floats the radius `md` or `lg`.
    (k.radius.xs, k.radius.sm) = (RADIUS_XS, RADIUS_SM);
    (k.radius.md, k.radius.lg, k.radius.xl) = (MENU_POPUP_ROUNDED, RADIUS_LG, RADIUS_XL);
    let e = &mut k.elevation;
    (e.floating, e.overlay, e.md) = (vec![shadow_float()], vec![shadow_float()], vec![shadow_float()]);
    // An outlined button and a field: their line, and a small shadow.
    e.button_neutral = vec![line(p.input), shadow_control()];
    (k.ty.ui, k.ty.ui_medium, k.ty.ui_compact) = (TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM);
    (k.ty.body, k.ty.body_medium) = (TEXT_SM, TEXT_SM_MEDIUM);
    (k.ty.text_small, k.ty.text_small_medium) = (TEXT_SM, TEXT_SM_MEDIUM);
    (k.ty.small, k.ty.small_medium) = (TEXT_XS, TEXT_XS_MEDIUM);
    (k.ty.text_xsmall, k.ty.text_xsmall_medium) = (TEXT_XS, TEXT_XS_MEDIUM);
    k.ty.mono = TEXT_SM_MONO;
    let fade = motion::glide(motion::FAST);
    k.motion.hover = Some((fade, fade));
    k.motion.control = Spring::new(motion::BASE, 0.0);
    k.motion.overlay = Spring::new(motion::BASE, 0.0);
    k.motion.disclosure = Spring::new(motion::SLOW, 0.0);
    // What the kit draws where our icons stand: in a menu, on a select, on a folder of a tree, beside a refusal and under
    // an enlarged picture.
    (k.glyph.check_small, k.glyph.caret_right) = (&icons::CHECK, &icons::CHEVRON_RIGHT);
    (k.glyph.chevron_down, k.glyph.chevron_up) = (&icons::CHEVRON_DOWN, &icons::CHEVRON_UP);
    (k.glyph.circle_x, k.glyph.close, k.glyph.dash) = (&icons::CIRCLE_X, &icons::X, &icons::MINUS);

    let button = |height, padding_x, radius, icon| ButtonMetrics {
        height,
        padding_x,
        radius,
        icon,
    };
    let square = |size, radius, icon| IconButtonMetrics { size, radius, icon };
    // The kit has a lower line for what is written in a field than for what stands in one.
    k.metrics.text_area = Some(TextAreaMetrics {
        style: INPUT_TYPOGRAPHY,
        padding: SPACING_2,
    });
    let thumb = SwitchMetrics {
        track_width: 2.0 * (SWITCH_THUMB - SWITCH_PADDING),
        track_height: SWITCH_THUMB + 2.0 * SWITCH_PADDING,
        knob_width: SWITCH_THUMB,
        knob_height: SWITCH_THUMB,
        inset: SWITCH_PADDING,
    };
    // DESIGN.md has three sizes for a button and three for an icon alone; those of the kit that are left are the one next
    // to them. The kit writes in its small letters on a button below `Regular`, so that is the lowest of ours.
    let small = button(BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED, BUTTON_XS_ICON);
    let large = button(BUTTON_HEIGHT, BUTTON_PADDING, BUTTON_ROUNDED, BUTTON_ICON);
    let small_icon = square(TAB_CLOSE_SIZE, TAB_CLOSE_ROUNDED, SIZE_ICON_SM);
    let large_icon = square(BUTTON_SM_HEIGHT, BUTTON_SM_ROUNDED, SIZE_ICON);
    let focus = FocusRingMetrics::inset(BORDER_FOCUS);
    let m = &mut k.metrics;
    m.button = Some(BySize {
        mini: small,
        small,
        regular: small,
        large: button(BUTTON_SM_HEIGHT, BUTTON_SM_PADDING, BUTTON_SM_ROUNDED, SIZE_ICON),
        extra_large: large,
    });
    m.icon_button = Some(BySize {
        mini: small_icon,
        small: small_icon,
        regular: square(BUTTON_ICON_XS_SIZE, BUTTON_ICON_XS_ROUNDED, BUTTON_ICON_XS_ICON),
        large: large_icon,
        extra_large: large_icon,
    });
    m.switch = Some(BySize {
        mini: thumb,
        small: thumb,
        regular: thumb,
        large: thumb,
        extra_large: thumb,
    });
    m.icon_button_look = Some(IconButtonLook {
        active_fill: Some(p.selected),
        active_hover: Some(p.accent),
        active_ink: Some(p.foreground),
    });
    m.focus_ring = Some(focus);
    m.field = Some(FieldMetrics {
        height: INPUT_HEIGHT,
        large_height: INPUT_HEIGHT,
        padding_x: INPUT_PADDING,
        radius: INPUT_ROUNDED,
        focus_width: focus.width,
        focus_offset: focus.offset,
    });
    m.popup_row = Some(PopupRowMetrics {
        height: MENU_ITEM_HEIGHT,
        radius: MENU_ITEM_ROUNDED,
        selected_fill: None,
    });
    m.segmented = Some(SegmentedMetrics {
        height: SEGMENTED_CONTROL_ITEM_HEIGHT + 2.0 * SEGMENTED_CONTROL_PADDING,
        padding_x: SEGMENTED_CONTROL_ITEM_PADDING,
        radius: SEGMENTED_CONTROL_ROUNDED,
        inset: SEGMENTED_CONTROL_PADDING,
        gap: SEGMENTED_CONTROL_PADDING,
    });
    let (item, item_edge) = match k.dark {
        true => (p.selected, 0.0),
        false => (p.background, BORDER_LINE),
    };
    let segmented = SegmentedLook {
        track_fill: p.accent,
        track_border_width: 0.0,
        indicator_fill: item,
        indicator_border_width: item_edge,
        indicator_border_color: shadow_control().color,
        ..SegmentedLook::kit(&k)
    };
    let checkbox_metrics = CheckboxMetrics {
        gap: INLINE_GAP,
        ..CheckboxMetrics::kit(&k)
    };
    let checkbox = CheckboxColors {
        fill: p.primary,
        border: p.primary,
        mark: p.primary_foreground,
        unchecked_fill: Some(p.background),
        unchecked_border: Some(p.ring),
        size: CHECKBOX_SIZE,
        radius: CHECKBOX_ROUNDED,
        border_width: BORDER_LINE,
    };
    let radio = RadioLook {
        size: RADIO_SIZE,
        unchecked_border: checkbox.unchecked_border,
        border_width: checkbox.border_width,
        ..RadioLook::flat(&k)
    };
    let menu = MenuMetrics {
        padding: MENU_POPUP_PADDING,
        standard_padding: MENU_POPUP_PADDING,
        separator_above: MENU_POPUP_PADDING,
        separator_below: MENU_POPUP_PADDING,
        border_width: BORDER_LINE,
        border_color: Some(p.border),
        ..MenuMetrics::kit(&k)
    };
    let popover = PopoverMetrics {
        border_width: BORDER_LINE,
        border_color: Some(p.border),
        ..PopoverMetrics::kit(&k)
    };
    let keybind = KeybindMetrics {
        height: KBD_HEIGHT,
        padding_x: KBD_PADDING,
        radius: KBD_ROUNDED,
        border_width: 0.0,
        border_color: p.border,
        label: KBD_TYPOGRAPHY,
        fill: Some(p.accent),
        text_color: Some(p.muted_foreground),
    };
    let badge = BadgeMetrics {
        height: BADGE_HEIGHT,
        padding_x: BADGE_PADDING,
        radius: BADGE_ROUNDED,
        border_width: 0.0,
    };
    let switch = SwitchLook::flat(&k);
    let m = &mut k.metrics;
    m.segmented_look = Some(segmented);
    (m.checkbox, m.checkbox_metrics) = (Some(checkbox), Some(checkbox_metrics));
    (m.switch_look, m.radio_look) = (Some(switch), Some(radio));
    (m.menu, m.popover, m.keybind, m.badge) = (Some(menu), Some(popover), Some(keybind), Some(badge));
    k.extensions.insert(p.clone());
    k
}

/// The grey inside a pane. In the light it is not that of the sidebar, which is darker.
pub fn quiet_ground(is_dark: bool, p: &Palette) -> Color {
    if is_dark { p.sidebar } else { p.canvas }
}

fn colors(k: &mut Kit, p: &Palette) {
    let tint = tint(k.dark);
    let quiet = quiet_ground(k.dark, p);
    let c = &mut k.c;
    (c.page, c.bg_deep, c.bg_base, c.bg_button_neutral) = (p.sidebar, quiet, p.background, p.card);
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
    (c.text_accent, c.icon_accent, c.border_focus) = (p.link, p.link, p.ring);
    (c.border_base, c.border_muted, c.border_strong, c.std_border) = (p.input, p.border, p.dim, p.border);
    (c.hover, c.pressed) = (p.accent, p.selected);
    (c.knob, c.knob_on) = (p.background, p.primary_foreground);
    c.scrim = Color::BLACK.alpha(OPACITY_SCRIM);
    let state = |tone: Color| StateColors {
        bg: tone.alpha(tint),
        fg: tone,
        border: tone.alpha(0.35),
        icon: tone,
    };
    (c.danger, c.warning) = (state(p.destructive_foreground), state(p.blocked));
    (c.success, c.info) = (state(p.done), state(p.working));
}

/// How much of a state's colour the ground of its words takes.
pub(crate) fn tint(is_dark: bool) -> f32 {
    if is_dark { OPACITY_TINT_DARK } else { OPACITY_TINT_LIGHT }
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
        for (p, ground) in [(&*LIGHT, LIGHT.background), (&*DARK, DARK.selected)] {
            let kit = kit(p);
            let check = kit.metrics.checkbox.unwrap().unchecked_border.unwrap();
            let radio = kit.metrics.radio_look.unwrap().unchecked_border.unwrap();
            for stroke in [check, radio, kit.c.layer_04, kit.c.border_focus] {
                assert!(contrast(stroke, ground, ground.a, p.background) >= 3.0);
            }
        }
    }

    #[test]
    fn text_on_the_frame_is_readable() {
        for p in [&*LIGHT, &*DARK] {
            for behind in [Color::WHITE, Color::BLACK] {
                let text = contrast(p.foreground, p.sidebar, FRAME_COVER, behind);
                let muted = contrast(p.muted_foreground, p.sidebar, FRAME_COVER, behind);
                assert!(text >= 7.0, "text over {}: {text}", behind.hex());
                assert!(muted >= 3.0, "muted text over {}: {muted}", behind.hex());
            }
        }
    }
}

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
use crate::see_through::{BLUR_USUAL, for_pane};
use crate::style::{
    BADGE_HEIGHT, BADGE_PADDING, BADGE_ROUNDED, BORDER_FOCUS, BORDER_LINE, BUTTON_HEIGHT, BUTTON_ICON,
    BUTTON_ICON_ICON, BUTTON_ICON_ROUNDED, BUTTON_ICON_SIZE, BUTTON_ICON_SM_ICON, BUTTON_ICON_SM_ROUNDED,
    BUTTON_ICON_SM_SIZE, BUTTON_ICON_XS_ICON, BUTTON_ICON_XS_ROUNDED, BUTTON_ICON_XS_SIZE, BUTTON_PADDING,
    BUTTON_ROUNDED, BUTTON_SM_HEIGHT, BUTTON_SM_PADDING, BUTTON_SM_ROUNDED, BUTTON_XS_HEIGHT, BUTTON_XS_ICON,
    BUTTON_XS_PADDING, BUTTON_XS_ROUNDED, CHECKBOX_ROUNDED, CHECKBOX_SIZE, INLINE_GAP, INPUT_HEIGHT, INPUT_PADDING,
    INPUT_ROUNDED, INPUT_TYPOGRAPHY, KBD_HEIGHT, KBD_PADDING, KBD_ROUNDED, KBD_TYPOGRAPHY, MENU_ITEM_HEIGHT,
    MENU_ITEM_PADDING, MENU_ITEM_ROUNDED, MENU_POPUP_PADDING, MENU_POPUP_ROUNDED, OPACITY_ALERT_BORDER, OPACITY_SCRIM,
    OPACITY_TINT_DARK, OPACITY_TINT_LIGHT, RADIO_SIZE, RADIUS_LG, RADIUS_SM, RADIUS_XL, RADIUS_XS,
    SEGMENTED_CONTROL_ITEM_HEIGHT, SEGMENTED_CONTROL_ITEM_PADDING, SEGMENTED_CONTROL_PADDING,
    SEGMENTED_CONTROL_ROUNDED, SIZE_ICON, SIZE_ICON_SM, SPACING_1, SPACING_2, SWITCH_PADDING, SWITCH_THUMB,
    TAB_CLOSE_ROUNDED, TAB_CLOSE_SIZE, TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM_MONO, TEXT_XS, TEXT_XS_MEDIUM, TOOLTIP_PADDING,
    TOOLTIP_ROUNDED, TOOLTIP_TYPOGRAPHY, shadow_control, shadow_float, shadow_tooltip,
};
use crate::theme::{DARK, LIGHT, Palette};

/// The interface's font and the terminal's; apps/desktop has their files.
pub const SANS: &str = "Geist";
pub const MONO: &str = "JetBrains Mono";
/// Also in the app, for whoever chooses it.
pub const GEIST_MONO: &str = "Geist Mono";
/// The weight of bold text in a terminal, lighter than usual on purpose: heavy letters are hard to read, Chinese most of all.
pub const TERMINAL_BOLD: u16 = 500;

/// The person's font for code and terminals, then the app's own, which shows where theirs is not installed.
pub fn or_mono(family: &str) -> String {
    format!("\"{family}\", {MONO}")
}

/// Whether this build can show what lies behind the sidebar (macOS, or the developer-tools stand-in elsewhere).
pub const fn sidebar_transparency_available() -> bool {
    cfg!(any(target_os = "macos", feature = "tooling"))
}

/// Whether this Mac can blur what lies behind the window by as much as the person says. Elsewhere the tooling build
/// stands in, as for the transparency.
pub fn blur_available() -> bool {
    #[cfg(target_os = "macos")]
    let found = rune_objc::lookup_class(c"CABackdropLayer").is_some() && rune_objc::lookup_class(c"CAFilter").is_some();
    #[cfg(not(target_os = "macos"))]
    let found = cfg!(feature = "tooling");
    found
}

/// Muted ink on the see-through sidebar: at `share` (0..=1), that share of the way toward `foreground`.
pub fn sidebar_muted(muted: Color, foreground: Color, share: f32) -> Color {
    if share <= 0.0 {
        muted
    } else {
        muted.mix(foreground, share)
    }
}

/// How the interface looks, as the person set it.
#[derive(Clone, PartialEq)]
pub struct Look {
    pub mode: ColorScheme,
    pub zoom: f32,
    pub sans: String,
    pub mono: String,
    pub light: Palette,
    pub dark: Palette,
    pub sidebar_transparency: u8,
    /// How far what lies behind the window is blurred, in points.
    pub blur: u8,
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
            sidebar_transparency: 0,
            blur: BLUR_USUAL,
        }
    }
}

pub(crate) static LOOK: Slot<Worn> = Slot::new();

/// The look, and the kit made from it.
pub(crate) struct Worn {
    look: Look,
    /// Temporary sidebar transparency while its slider is dragged; `None` outside a drag.
    sidebar_preview: Option<u8>,
    /// The same of the blur.
    blur_preview: Option<u8>,
    theme: KitTheme,
    sidebar_theme: KitTheme,
    pane_theme: KitTheme,
}

impl Default for Worn {
    fn default() -> Self {
        Self::new(Look::default())
    }
}

impl Worn {
    fn new(look: Look) -> Self {
        let theme = kit_theme(&look);
        let sidebar_theme = sidebar_kit_theme(&theme, look.sidebar_transparency);
        let pane_theme = pane_kit_theme(&theme, look.sidebar_transparency);
        Self {
            look,
            sidebar_preview: None,
            blur_preview: None,
            theme,
            sidebar_theme,
            pane_theme,
        }
    }

    fn shown_sidebar_transparency(&self) -> u8 {
        self.sidebar_preview.unwrap_or(self.look.sidebar_transparency)
    }
}

/// Builds a Rune kit theme from a resolved [`Look`].
pub fn kit_theme(look: &Look) -> KitTheme {
    let (mode, light, dark) = (look.mode, look.light.clone(), look.dark.clone());
    // The mode of a window is for its frame alone: env.dark stays what the system has.
    KitTheme::new(move |env| {
        let is_dark = match mode {
            ColorScheme::System => env.dark,
            ColorScheme::Light => false,
            ColorScheme::Dark => true,
        };
        kit(if is_dark { &dark } else { &light })
    })
}

fn sidebar_kit_theme(base: &KitTheme, percent: u8) -> KitTheme {
    if percent == 0 {
        return base.clone();
    }
    let base = base.clone();
    let share = f32::from(percent) / 100.0;
    KitTheme::new(move |env| for_sidebar(&base.kit(env), share))
}

fn pane_kit_theme(base: &KitTheme, percent: u8) -> KitTheme {
    if percent == 0 {
        return base.clone();
    }
    let base = base.clone();
    let share = f32::from(percent) / 100.0;
    KitTheme::new(move |env| for_pane(&base.kit(env), share))
}

/// The blur being shown, as [`sidebar_transparency`].
pub fn blur(app: &App) -> u8 {
    let worn = &app[&LOOK];
    worn.blur_preview.unwrap_or(worn.look.blur)
}

/// Temporary blur while its slider is dragged; `None` outside a drag.
pub fn blur_preview(app: &App) -> Option<u8> {
    app[&LOOK].blur_preview
}

/// Previews a blur while its slider is dragged, or drops the preview (`None`).
pub fn preview_blur(app: &mut App, points: Option<u8>) {
    if app[&LOOK].blur_preview != points {
        app[&LOOK].blur_preview = points;
    }
}

pub fn look(app: &App) -> &Look {
    &app[&LOOK].look
}

/// The sidebar transparency being shown: the running slider drag while one exists, otherwise the saved setting.
pub fn sidebar_transparency(app: &App) -> u8 {
    app[&LOOK].shown_sidebar_transparency()
}

/// Temporary sidebar transparency while its slider is dragged; `None` outside a drag.
pub fn sidebar_transparency_preview(app: &App) -> Option<u8> {
    app[&LOOK].sidebar_preview
}

/// Previews a sidebar transparency while its slider is dragged, or drops the preview (`None`).
pub fn preview_sidebar_transparency(app: &mut App, percent: Option<u8>) {
    let worn = &mut app[&LOOK];
    if worn.sidebar_preview == percent {
        return;
    }
    let before = worn.shown_sidebar_transparency();
    worn.sidebar_preview = percent;
    let after = worn.shown_sidebar_transparency();
    if before != after {
        worn.sidebar_theme = sidebar_kit_theme(&worn.theme, after);
        worn.pane_theme = pane_kit_theme(&worn.theme, after);
    }
}

/// Draws the interface with this look from now on.
pub fn set(app: &mut App, look: Look, tx: &mut Tx) {
    tx.set_color_scheme(look.mode);
    tx.set_font_families(look.sans.as_str(), or_mono(&look.mono).as_str());
    let prev = &app[&LOOK];
    let sidebar_preview = prev.sidebar_preview;
    let same_palette = prev.look.mode == look.mode && prev.look.light == look.light && prev.look.dark == look.dark;
    let prev_shown = prev.shown_sidebar_transparency();
    let next_shown = sidebar_preview.unwrap_or(look.sidebar_transparency);
    let same_sidebar = same_palette && prev_shown == next_shown;
    let theme = if same_palette {
        prev.theme.clone()
    } else {
        kit_theme(&look)
    };
    let (sidebar_theme, pane_theme) = if same_sidebar {
        (prev.sidebar_theme.clone(), prev.pane_theme.clone())
    } else {
        (
            sidebar_kit_theme(&theme, next_shown),
            pane_kit_theme(&theme, next_shown),
        )
    };
    let blur_preview = prev.blur_preview;
    app[&LOOK] = Worn {
        look,
        sidebar_preview,
        blur_preview,
        theme,
        sidebar_theme,
        pane_theme,
    };
}

/// Draws what stands on the see-through sidebar with its greys and state colours shifted toward `foreground`.
pub fn wear_sidebar(app: &App, cx: &mut Cx<App>, part: impl FnOnce(&mut Cx<App>) -> El) -> El {
    cx.with_kit(&app[&LOOK].sidebar_theme, part)
}

/// Draws a see-through conversation or panel.
pub fn wear_pane(app: &App, cx: &mut Cx<App>, part: impl FnOnce(&mut Cx<App>) -> El) -> El {
    cx.with_kit(&app[&LOOK].pane_theme, part)
}

/// Draws any surface (the main window or an overlay) in `theme`.
pub fn wear_theme<T: 'static>(theme: &KitTheme, cx: &mut Cx<T>, page: impl FnOnce(&mut Cx<T>) -> El) -> El {
    cx.with_kit(theme, |cx| {
        let k = cx.kit();
        let p = k.ext::<Palette>();
        let tip = TooltipStyle::from_kit(&k, TooltipAppearance::Compact)
            .fill(p.popover)
            .ink(p.foreground)
            .border(BORDER_LINE, p.border)
            .radius(TOOLTIP_ROUNDED)
            .padding(TOOLTIP_PADDING, SPACING_1)
            .font(TOOLTIP_TYPOGRAPHY)
            .shadows(shadow_tooltip());
        cx.help_look(tip.help_look());
        // Rows and tabs are not controls of the kit, whose ring is in its metrics.
        cx.focus_ring(BORDER_FOCUS, -BORDER_FOCUS, p.ring);
        page(cx)
    })
}

/// Draws the window's page and what lies over it in the look. In it `cx.kit()` is the kit, and `kit.ext::<Palette>()`
/// has the colours.
pub fn wear(app: &App, cx: &mut Cx<App>, page: impl FnOnce(&mut Cx<App>) -> El) -> El {
    let worn = &app[&LOOK];
    cx.zoom(worn.look.zoom);
    wear_theme(&worn.theme, cx, page)
}

/// The kit for a menu. It draws what explains a row, a heading and a key as faint as the words of an empty field.
pub fn for_menu(k: &Kit) -> Kit {
    let mut k = k.clone();
    k.c.text_faint = k.c.text_muted;
    k
}

/// The kit for a hover card, which takes the lighter shadow of a tooltip.
pub fn for_tooltip(k: &Kit) -> Kit {
    let mut k = k.clone();
    k.elevation.md = shadow_tooltip().to_vec();
    k
}

/// The kit for what stands on the see-through sidebar, moving its greys toward `foreground` by `share` and its four
/// state colours by half as much.
pub fn for_sidebar(k: &Kit, share: f32) -> Kit {
    if share <= 0.0 {
        return k.clone();
    }
    let state = share * 0.5;
    let mut p = k.ext::<Palette>().into_owned();
    p.muted_foreground = sidebar_muted(p.muted_foreground, p.foreground, share);
    p.dim = sidebar_muted(p.dim, p.foreground, share);
    p.working = sidebar_muted(p.working, p.foreground, state);
    p.blocked = sidebar_muted(p.blocked, p.foreground, state);
    p.done = sidebar_muted(p.done, p.foreground, state);
    p.destructive_foreground = sidebar_muted(p.destructive_foreground, p.foreground, state);
    let mut k = k.clone();
    (k.c.text_muted, k.c.text_weak, k.c.text_faint) = (p.muted_foreground, p.muted_foreground, p.dim);
    (k.c.icon_muted, k.c.std_icon) = (p.muted_foreground, p.muted_foreground);
    (k.c.icon_faint, k.c.icon_weaker) = (p.dim, p.dim);
    (k.c.info.fg, k.c.info.icon) = (p.working, p.working);
    k.c.warning.fg = p.blocked;
    k.c.success.fg = p.done;
    k.c.danger.fg = p.destructive_foreground;
    k.extensions.insert(p);
    k
}

/// The kit for a slider: a clear knob in both modes, leaving switches with their own.
pub fn for_slider(k: &Kit) -> Kit {
    let p = k.ext::<Palette>();
    let (knob, border_base) = if k.dark {
        (p.foreground, p.border)
    } else {
        (p.background, p.control_border)
    };
    let mut k = k.clone();
    k.c.knob = knob;
    k.c.border_base = border_base;
    k
}

/// The kit for a list in which the pointer or the keys choose a row. That row has the fill of what is chosen; the kit
/// gives it the fill of what is under the pointer, which is faint in the dark. A light list is as white as what is
/// chosen, and keeps the other fill.
pub fn for_list(k: &Kit) -> Kit {
    let mut k = k.clone();
    let selected = k.ext::<Palette>().selected;
    if selected != k.c.surface_float {
        k.c.hover = selected;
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
    (e.floating, e.overlay, e.md) = (
        shadow_float().to_vec(),
        shadow_float().to_vec(),
        shadow_float().to_vec(),
    );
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
    // DESIGN.md has three sizes for a button (`xs`, `sm`, default) and four for an icon alone (tab close, inline `xs`,
    // bar `sm`, default). `Regular` is `sm` so buttons and bar icon buttons take coss ui's desktop `sm` metrics by
    // default; `Small` gives `xs` for inline controls.
    let xs = button(BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED, BUTTON_XS_ICON);
    let sm = button(BUTTON_SM_HEIGHT, BUTTON_SM_PADDING, BUTTON_SM_ROUNDED, SIZE_ICON);
    let default_button = button(BUTTON_HEIGHT, BUTTON_PADDING, BUTTON_ROUNDED, BUTTON_ICON);
    let tab_close = square(TAB_CLOSE_SIZE, TAB_CLOSE_ROUNDED, SIZE_ICON_SM);
    let icon_xs = square(BUTTON_ICON_XS_SIZE, BUTTON_ICON_XS_ROUNDED, BUTTON_ICON_XS_ICON);
    let icon_sm = square(BUTTON_ICON_SM_SIZE, BUTTON_ICON_SM_ROUNDED, BUTTON_ICON_SM_ICON);
    let icon_default = square(BUTTON_ICON_SIZE, BUTTON_ICON_ROUNDED, BUTTON_ICON_ICON);
    let focus = FocusRingMetrics::inset(BORDER_FOCUS);
    let m = &mut k.metrics;
    m.button = Some(BySize {
        mini: xs,
        small: xs,
        regular: sm,
        large: sm,
        extra_large: default_button,
    });
    m.icon_button = Some(BySize {
        mini: tab_close,
        small: icon_xs,
        regular: icon_sm,
        large: icon_sm,
        extra_large: icon_default,
    });
    m.switch = Some(BySize {
        mini: thumb,
        small: thumb,
        regular: thumb,
        large: thumb,
        extra_large: thumb,
    });
    m.icon_button_look = Some(IconButtonLook {
        active_fill: Some(p.pressed),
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
        selected_fill: Some(p.selected),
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
        unchecked_border: Some(p.control_border),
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
    (c.layer_01, c.layer_02, c.layer_03, c.layer_04) = (p.popover, p.raised, p.selected, p.control_border);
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
    (c.hover, c.pressed) = (p.accent, p.pressed);
    (c.knob, c.knob_on) = (p.background, p.primary_foreground);
    c.scrim = Color::BLACK.alpha(OPACITY_SCRIM);
    let state = |fg: Color, icon: Color| StateColors {
        bg: fg.alpha(tint),
        fg,
        border: icon.alpha(OPACITY_ALERT_BORDER),
        icon,
    };
    (c.danger, c.warning) = (
        state(p.destructive_foreground, p.destructive),
        state(p.blocked, p.warning),
    );
    (c.success, c.info) = (state(p.done, p.success), state(p.working, p.working));
}

/// How much of a state's colour the ground of its words takes.
pub(crate) fn tint(is_dark: bool) -> f32 {
    if is_dark { OPACITY_TINT_DARK } else { OPACITY_TINT_LIGHT }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modified_files_and_unchecked_controls_use_the_checked_tokens() {
        for p in [&*LIGHT, &*DARK] {
            assert_eq!(
                crate::changed::status_color(vibest_state::changes::FileStatus::Modified, p),
                p.muted_foreground
            );
            let kit = kit(p);
            let check = kit.metrics.checkbox.unwrap().unchecked_border.unwrap();
            let radio = kit.metrics.radio_look.unwrap().unchecked_border.unwrap();
            assert_eq!([check, radio, kit.c.layer_04], [p.control_border; 3]);
            assert_eq!(kit.c.border_focus, p.ring);
            assert_eq!(kit.c.pressed, p.pressed);
            assert_eq!(kit.metrics.icon_button_look.unwrap().active_fill, Some(p.pressed));
            assert_eq!(kit.metrics.popup_row.unwrap().selected_fill, Some(p.selected));
            assert_eq!(for_list(&kit).c.hover, p.selected);
        }
    }

    #[test]
    fn sidebar_greys_and_state_colours_stay_put_at_zero_and_shift_at_thirty_five() {
        for p in [&*LIGHT, &*DARK] {
            assert_eq!(sidebar_muted(p.muted_foreground, p.foreground, 0.0), p.muted_foreground);
            let shifted = sidebar_muted(p.muted_foreground, p.foreground, 0.35);
            assert_eq!(shifted, p.muted_foreground.mix(p.foreground, 0.35));
            assert_ne!(shifted, p.muted_foreground);
            assert_ne!(shifted, p.foreground);

            let base = kit(p);
            let at_zero = for_sidebar(&base, 0.0);
            assert_eq!(*at_zero.ext::<Palette>(), *p);
            assert_eq!(
                [
                    at_zero.c.info.fg,
                    at_zero.c.info.icon,
                    at_zero.c.warning.fg,
                    at_zero.c.success.fg,
                    at_zero.c.danger.fg,
                ],
                [p.working, p.working, p.blocked, p.done, p.destructive_foreground]
            );

            let on_glass = for_sidebar(&base, 0.35);
            let shifted_palette = on_glass.ext::<Palette>();
            assert_eq!(shifted_palette.muted_foreground, shifted);
            assert_eq!(shifted_palette.dim, sidebar_muted(p.dim, p.foreground, 0.35));
            assert_eq!(shifted_palette.foreground, p.foreground);
            assert_eq!(shifted_palette.sidebar, p.sidebar);
            assert_eq!(on_glass.c.text_muted, shifted);
            assert_eq!(on_glass.c.icon_muted, shifted);

            let state_share = 0.175;
            let working = sidebar_muted(p.working, p.foreground, state_share);
            let blocked = sidebar_muted(p.blocked, p.foreground, state_share);
            let done = sidebar_muted(p.done, p.foreground, state_share);
            let error = sidebar_muted(p.destructive_foreground, p.foreground, state_share);
            assert_eq!(
                [
                    shifted_palette.working,
                    shifted_palette.blocked,
                    shifted_palette.done,
                    shifted_palette.destructive_foreground,
                ],
                [working, blocked, done, error]
            );
            assert_eq!(
                [
                    on_glass.c.info.fg,
                    on_glass.c.info.icon,
                    on_glass.c.warning.fg,
                    on_glass.c.success.fg,
                    on_glass.c.danger.fg,
                ],
                [working, working, blocked, done, error]
            );
            assert_ne!(working, p.working);
            assert_ne!(blocked, p.blocked);
            assert_ne!(done, p.done);
            assert_ne!(error, p.destructive_foreground);
            assert_eq!(*base.ext::<Palette>(), *p);
        }

        let main = kit_theme(&Look::default());
        assert_eq!(sidebar_kit_theme(&main, 0).id(), main.id());
        let shifted = sidebar_kit_theme(&main, 35);
        assert_ne!(shifted.id(), main.id());
        let dark_env = rune_kit::KitEnv::new(true);
        assert_eq!(
            shifted.kit(&dark_env).ext::<Palette>().muted_foreground,
            sidebar_muted(DARK.muted_foreground, DARK.foreground, 0.35)
        );
    }
}

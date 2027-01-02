//! Generated from DESIGN.md at the root of the repository; `pnpm --filter @vibest/ui design` writes it again.
//!
//! The sizes and text styles of the interface, in points. The zoom changes all of them.

use rune::{Color, Shadow, TextStyle};

pub const TEXT_XS: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);
pub const TEXT_XS_MEDIUM: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0);
pub const TEXT_SM: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const TEXT_SM_MEDIUM: TextStyle = TextStyle::new(14.0, 500.0).lh(20.0);
pub const TEXT_SM_MONO: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0).mono();
pub const TEXT_SM_PROSE: TextStyle = TextStyle::new(14.0, 400.0).lh(22.0);
pub const TEXT_BASE_SEMIBOLD: TextStyle = TextStyle::new(16.0, 600.0).lh(24.0);
pub const RADIUS_XS: f32 = 4.0;
pub const RADIUS_SM: f32 = 6.0;
pub const RADIUS_MD: f32 = 8.0;
pub const RADIUS_LG: f32 = 10.0;
pub const RADIUS_XL: f32 = 14.0;
pub const RADIUS_2XL: f32 = 16.0;
pub const SPACING_0_5: f32 = 2.0;
pub const SPACING_1: f32 = 4.0;
pub const SPACING_1_5: f32 = 6.0;
pub const SPACING_2: f32 = 8.0;
pub const SPACING_3: f32 = 12.0;
pub const SPACING_4: f32 = 16.0;
pub const SPACING_6: f32 = 24.0;
pub const SIZE_ICON: f32 = 16.0;
pub const SIZE_ICON_SM: f32 = 14.0;
pub const SIZE_ICON_XS: f32 = 12.0;
pub const SIZE_BAR: f32 = 40.0;
pub const SIZE_TOOLBAR: f32 = 36.0;
pub const SIZE_DOT: f32 = 6.0;
pub const SIZE_TILE_XS: f32 = 15.0;
pub const SIZE_TILE_SM: f32 = 20.0;
pub const SIZE_TILE: f32 = 22.0;
pub const SIZE_TILE_LG: f32 = 40.0;
pub const SIZE_POPOVER: f32 = 320.0;
pub const SIZE_LIST: f32 = 320.0;
pub const SIZE_READ: f32 = 760.0;
pub const BORDER_LINE: f32 = 1.0;
pub const BORDER_FOCUS: f32 = 2.0;
pub const BORDER_PANE: f32 = 0.7;
pub const OPACITY_DISABLED: f32 = 0.64;
pub const OPACITY_SCRIM: f32 = 0.32;
pub const OPACITY_DIALOG_FOOTER: f32 = 0.72;
pub const OPACITY_TINT_LIGHT: f32 = 0.08;
pub const OPACITY_TINT_DARK: f32 = 0.16;
pub const OPACITY_ALERT_BORDER: f32 = 0.32;
pub const OPACITY_ALERT_FILL: f32 = 0.04;
pub const OPACITY_ALERT_DEFAULT_DARK: f32 = 0.32;
pub const OPACITY_BUBBLE_OWN: f32 = 0.12;
pub const OPACITY_BUBBLE_INCOMING: f32 = 0.04;
pub const OPACITY_JUMP_POPOVER: f32 = 0.9;
pub const OPACITY_SIDEBAR_ACTIVE_DARK: f32 = 0.12;
pub const OPACITY_SIDEBAR_HOVER_LIGHT: f32 = 0.67;
pub const OPACITY_SIDEBAR_GROUP_LIGHT: f32 = 0.045;
pub const PANE_GAP: f32 = SPACING_1_5;
pub const PANE_HANDLE: f32 = SPACING_2;
pub const PANE_ROUNDED: f32 = 12.0;
pub const BUTTON_XS_HEIGHT: f32 = 24.0;
pub const BUTTON_XS_ROUNDED: f32 = RADIUS_MD;
pub const BUTTON_XS_PADDING: f32 = SPACING_2;
pub const BUTTON_XS_ICON: f32 = SIZE_ICON_SM;
pub const BUTTON_SM_HEIGHT: f32 = 28.0;
pub const BUTTON_SM_ROUNDED: f32 = RADIUS_LG;
pub const BUTTON_SM_PADDING: f32 = 10.0;
pub const BUTTON_SM_TYPOGRAPHY: TextStyle = TEXT_SM_MEDIUM;
pub const BUTTON_HEIGHT: f32 = 32.0;
pub const BUTTON_ROUNDED: f32 = RADIUS_LG;
pub const BUTTON_PADDING: f32 = SPACING_3;
pub const BUTTON_ICON: f32 = SIZE_ICON;
pub const BUTTON_TYPOGRAPHY: TextStyle = TEXT_SM_MEDIUM;
pub const BUTTON_ICON_XS_SIZE: f32 = 24.0;
pub const BUTTON_ICON_XS_ROUNDED: f32 = RADIUS_MD;
pub const BUTTON_ICON_XS_ICON: f32 = SIZE_ICON_SM;
pub const BUTTON_ICON_SM_SIZE: f32 = 28.0;
pub const BUTTON_ICON_SM_ROUNDED: f32 = RADIUS_LG;
pub const BUTTON_ICON_SM_ICON: f32 = SIZE_ICON;
pub const BUTTON_ICON_SIZE: f32 = 32.0;
pub const BUTTON_ICON_ROUNDED: f32 = RADIUS_LG;
pub const BUTTON_ICON_ICON: f32 = SIZE_ICON;
pub const TAB_HEIGHT: f32 = 28.0;
pub const TAB_MIN_WIDTH: f32 = 128.0;
pub const TAB_MAX_WIDTH: f32 = 200.0;
pub const TAB_ROUNDED: f32 = RADIUS_MD;
pub const TAB_PADDING: f32 = SPACING_2;
pub const TAB_TYPOGRAPHY: TextStyle = TEXT_SM_MEDIUM;
pub const TAB_CLOSE_SIZE: f32 = 20.0;
pub const TAB_CLOSE_ROUNDED: f32 = RADIUS_XS;
pub const SEGMENTED_CONTROL_ROUNDED: f32 = RADIUS_LG;
pub const SEGMENTED_CONTROL_PADDING: f32 = SPACING_0_5;
pub const SEGMENTED_CONTROL_ITEM_HEIGHT: f32 = 26.0;
pub const SEGMENTED_CONTROL_ITEM_ROUNDED: f32 = RADIUS_MD;
pub const SEGMENTED_CONTROL_ITEM_PADDING: f32 = SPACING_2;
pub const SEGMENTED_CONTROL_ITEM_TYPOGRAPHY: TextStyle = TEXT_SM_MEDIUM;
pub const SEGMENTED_CONTROL_FORM_ITEM_HEIGHT: f32 = 30.0;
pub const SEGMENTED_CONTROL_FORM_ITEM_PADDING: f32 = 10.0;
pub const LIST_ROW_HEIGHT: f32 = 28.0;
pub const LIST_ROW_TWO_LINES: f32 = 52.0;
pub const LIST_ROW_ROUNDED: f32 = RADIUS_MD;
pub const LIST_ROW_PADDING: f32 = SPACING_2;
pub const LIST_ROW_TYPOGRAPHY: TextStyle = TEXT_SM;
pub const SIDEBAR_MENU_BUTTON_HEIGHT: f32 = 32.0;
pub const SIDEBAR_MENU_BUTTON_ROUNDED: f32 = RADIUS_LG;
pub const SIDEBAR_MENU_BUTTON_PADDING: f32 = SPACING_2;
pub const SIDEBAR_MENU_BUTTON_TYPOGRAPHY: TextStyle = TEXT_SM;
pub const SIDEBAR_MENU_SUB_BUTTON_HEIGHT: f32 = 28.0;
pub const SIDEBAR_MENU_SUB_BUTTON_ROUNDED: f32 = RADIUS_LG;
pub const SIDEBAR_MENU_SUB_BUTTON_PADDING: f32 = SPACING_2;
pub const MENU_POPUP_ROUNDED: f32 = RADIUS_LG;
pub const MENU_POPUP_PADDING: f32 = SPACING_1;
pub const MENU_ITEM_HEIGHT: f32 = 28.0;
pub const MENU_ITEM_ROUNDED: f32 = RADIUS_SM;
pub const MENU_ITEM_PADDING: f32 = SPACING_2;
pub const MENU_ITEM_TYPOGRAPHY: TextStyle = TEXT_SM;
pub const DIALOG_POPUP_WIDTH: f32 = 512.0;
pub const DIALOG_POPUP_SMALL_WIDTH: f32 = 384.0;
pub const DIALOG_POPUP_TOP: f32 = 70.0;
pub const DIALOG_POPUP_ROUNDED: f32 = RADIUS_2XL;
pub const DIALOG_POPUP_PADDING: f32 = SPACING_6;
pub const DIALOG_POPUP_TITLE: TextStyle = TEXT_BASE_SEMIBOLD;
pub const DIALOG_FOOTER_PADDING_X: f32 = SPACING_6;
pub const DIALOG_FOOTER_PADDING_Y: f32 = SPACING_4;
pub const DIALOG_FOOTER_GAP: f32 = SPACING_2;
pub const COMMAND_POPUP_WIDTH: f32 = 576.0;
pub const COMMAND_POPUP_ROUNDED: f32 = RADIUS_2XL;
pub const INPUT_HEIGHT: f32 = 32.0;
pub const INPUT_ROUNDED: f32 = RADIUS_LG;
pub const INPUT_PADDING: f32 = SPACING_3;
pub const INPUT_TYPOGRAPHY: TextStyle = TEXT_SM;
pub const COMPOSER_HEIGHT: f32 = 44.0;
pub const COMPOSER_ROUNDED: f32 = RADIUS_XL;
pub const COMPOSER_PADDING: f32 = SPACING_2;
pub const CHECKBOX_SIZE: f32 = 16.0;
pub const CHECKBOX_ROUNDED: f32 = RADIUS_XS;
pub const RADIO_SIZE: f32 = 16.0;
pub const SWITCH_THUMB: f32 = 16.0;
pub const SWITCH_PADDING: f32 = 1.0;
pub const CARD_ROUNDED: f32 = RADIUS_2XL;
pub const CARD_PADDING: f32 = SPACING_6;
pub const PANEL_CARD_ROUNDED: f32 = RADIUS_LG;
pub const PANEL_CARD_PADDING: f32 = SPACING_2;
pub const CHAT_BUBBLE_ROUNDED: f32 = RADIUS_2XL;
pub const CHAT_BUBBLE_TAIL: f32 = RADIUS_MD;
pub const CHAT_BUBBLE_PADDING_X: f32 = 14.0;
pub const CHAT_BUBBLE_PADDING_Y: f32 = 10.0;
pub const ALERT_ROUNDED: f32 = RADIUS_XL;
pub const ALERT_PADDING_X: f32 = 14.0;
pub const ALERT_PADDING_Y: f32 = SPACING_3;
pub const BADGE_HEIGHT: f32 = 18.0;
pub const BADGE_ROUNDED: f32 = RADIUS_SM;
pub const BADGE_PADDING: f32 = SPACING_1;
pub const BADGE_ICON: f32 = SIZE_ICON_XS;
pub const BADGE_TYPOGRAPHY: TextStyle = TEXT_XS_MEDIUM;
pub const KBD_HEIGHT: f32 = 20.0;
pub const KBD_ROUNDED: f32 = RADIUS_XS;
pub const KBD_PADDING: f32 = SPACING_1;
pub const KBD_TYPOGRAPHY: TextStyle = TEXT_XS_MEDIUM;
pub const TOAST_WIDTH: f32 = 360.0;
pub const TOAST_ROUNDED: f32 = RADIUS_LG;
pub const TOAST_PADDING: f32 = SPACING_3;
pub const TOOLTIP_ROUNDED: f32 = RADIUS_MD;
pub const TOOLTIP_PADDING: f32 = SPACING_2;
pub const TOOLTIP_TYPOGRAPHY: TextStyle = TEXT_XS;

pub fn shadow_pane() -> Shadow {
    Shadow {
        x: 0.0,
        y: 2.0,
        blur: 12.0,
        color: Color::srgba(0x00000016),
        ..Shadow::default()
    }
}

pub fn shadow_control() -> Shadow {
    Shadow {
        x: 0.0,
        y: 1.0,
        blur: 2.0,
        color: Color::srgba(0x0000000d),
        ..Shadow::default()
    }
}

pub fn shadow_row() -> Shadow {
    Shadow {
        x: 0.0,
        y: 1.0,
        blur: 4.0,
        color: Color::srgba(0x0000002e),
        ..Shadow::default()
    }
}

pub fn shadow_float() -> [Shadow; 2] {
    [
        Shadow {
            x: 0.0,
            y: 10.0,
            blur: 15.0,
            spread: -3.0,
            color: Color::srgba(0x0000000d),
            ..Shadow::default()
        },
        Shadow {
            x: 0.0,
            y: 4.0,
            blur: 6.0,
            spread: -4.0,
            color: Color::srgba(0x0000000d),
            ..Shadow::default()
        },
    ]
}

pub fn shadow_tooltip() -> [Shadow; 2] {
    [
        Shadow {
            x: 0.0,
            y: 4.0,
            blur: 6.0,
            spread: -1.0,
            color: Color::srgba(0x0000000d),
            ..Shadow::default()
        },
        Shadow {
            x: 0.0,
            y: 2.0,
            blur: 4.0,
            spread: -2.0,
            color: Color::srgba(0x0000000d),
            ..Shadow::default()
        },
    ]
}

import type { Color, div } from "gpui-kit"

import { CARD_BORDER } from "./metrics.ts"
import type { Theme } from "./theme-colors.ts"

type Box = ReturnType<typeof div>

export const RADIUS = 8
export const RADIUS_SMALL = 4
export const MENU_ITEM_RADIUS = 6
export const CARD_RADIUS = 10
export const PANE_RADIUS = 12
export const ALERT_RADIUS = 14
export const PAGE_CARD_RADIUS = 16
export const CLEAR = "#00000000"

export const PANEL_INSET = 8
export const CARD_INSET_X = 8
export const CARD_INSET_Y = 6
export const CONTROL_INSET_X = 8
export const SIZE_READ = 760
export const BUTTON_SM_PAD_X = 10
export const TAG_INSET_X = 4
export const ALERT_PAD_X = 14
export const ALERT_PAD_Y = 12
export const PAGE_CARD_PAD = 24

export const SECTION_GAP = 8
export const CARD_STACK_GAP = 4
export const CARD_PART_GAP = 4
export const INLINE_GAP = 8
export const INLINE_GAP_TIGHT = 4

export const ROW_HEIGHT = 24
export const BUTTON_SM_HEIGHT = 28
export const BUTTON_HEIGHT = 32
export const BUTTON_ICON_XS = 24
export const BUTTON_ICON_SM = 28
export const BUTTON_ICON_LG = 32
export const TAB_HEIGHT = 28
export const TAB_CLOSE_SIZE = 20
export const MENU_ROW_H = 28
export const MENU_PAD = 4
export const HEADING_HEIGHT = 28
export const TOOLBAR_HEIGHT = 36
export const CARD_ROW_HEIGHT = 36
export const TAG_HEIGHT = 18
export const SEGMENTED_ITEM_H = 26
export const SEGMENTED_FORM_ITEM_H = 30
export const SEGMENTED_FORM_PAD_X = 10

export const DIALOG_WIDTH = 512
export const DIALOG_SMALL_WIDTH = 384
export const COMMAND_DIALOG_WIDTH = 576
export const DIALOG_PAD = 24
export const DIALOG_HEADER_PAD_B = 12
export const DIALOG_PANEL_PAD_T = 4
export const DIALOG_FOOTER_PAD_X = DIALOG_PAD
export const DIALOG_FOOTER_PAD_Y = 16
export const DIALOG_FOOTER_GAP = INLINE_GAP
export const DIALOG_FOOTER_RADIUS = RADIUS - 1
export const DISABLED_OPACITY = 0.64

export const PANE_GAP = 6
export const PANE_DIVIDER = 2

export const PANE_CARD = {
  radius: PANE_RADIUS,
  border: { width: CARD_BORDER, color: "input" },
  shadow: "sm",
} as const

export const PANE_SPLIT = {
  gap: PANE_GAP - PANE_DIVIDER,
  divider: { width: PANE_DIVIDER, color: CLEAR, hover: "muted" },
} as const

export const panelDivider = (t: Theme, el: Box, edge: "bottom" | "left" = "bottom"): Box =>
  (edge === "left" ? el.border_l(1) : el.border_b(1)).border_color(t.border)

export const hoverFill = (t: Theme): Color => (t.border.length === 7 ? `${t.border}80` : t.border)

export const raisedSurface = (t: Theme, el: Box): Box =>
  el.rounded(CARD_RADIUS).border(1).border_color(t.border).bg(t.surface)

export const cardTab = (t: Theme, el: Box, on: boolean): Box =>
  el
    .rounded(RADIUS)
    .when(on, (s) => s.bg(t.selected).text_color(t.foreground))
    .when(!on, (s) => s.text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)))

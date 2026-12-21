import type { Color, div } from "gpui-kit"

import { CARD_BORDER } from "./metrics.ts"
import type { Theme } from "./theme-colors.ts"

type Box = ReturnType<typeof div>

export const RADIUS = 8
export const RADIUS_SMALL = 4
export const CLEAR = "#00000000"

export const PANEL_INSET = 6
export const CARD_INSET_X = 12
export const CARD_INSET_Y = 6
export const CONTROL_INSET_X = 8
export const TAG_INSET_X = 6

export const SECTION_GAP = 8
export const CARD_STACK_GAP = 4
export const CARD_PART_GAP = 4
export const INLINE_GAP = 8
export const INLINE_GAP_TIGHT = 4

export const ROW_HEIGHT = 24
export const TAB_HEIGHT = 28
export const MENU_ROW_H = 30
export const MENU_PAD = 5
export const HEADING_HEIGHT = 28
export const CARD_ROW_HEIGHT = 36
export const TAG_HEIGHT = 20
export const COLUMN_WIDTH = 220

export const PANE_CARD = { radius: RADIUS, border: { width: CARD_BORDER, color: "border" } } as const
export const PANE_SPLIT = { gap: CARD_STACK_GAP, divider: { width: 2, color: CLEAR, hover: "muted" } } as const

export const panelDivider = (t: Theme, el: Box, edge: "bottom" | "left" = "bottom"): Box =>
  (edge === "left" ? el.border_l(1) : el.border_b(1)).border_color(t.border)

export const hoverFill = (t: Theme): Color => `${t.border}80`

export const raisedSurface = (t: Theme, el: Box): Box =>
  el.rounded(RADIUS).border(1).border_color(t.border).bg(t.selected)

export const cardTab = (t: Theme, el: Box, on: boolean): Box =>
  el
    .rounded(RADIUS)
    .when(on, (s) => s.bg(t.selected).border(1).border_color(t.border).text_color(t.foreground))
    .when(!on, (s) => s.text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)))

export const quietSurface = (t: Theme, el: Box): Box =>
  el
    .rounded(RADIUS)
    .border(1)
    .border_color(CLEAR)
    .bg(t.hover)
    .hover((s) => s.bg(hoverFill(t)).border_color(t.border))

import type { div } from "gpui-kit"

import { isLight, type Theme } from "./theme-colors.ts"

type Box = ReturnType<typeof div>

export const SIDEBAR_ROW = 36
export const SIDEBAR_RADIUS = 10
export const SIDEBAR_INSET = 0
export const SIDEBAR_PAD = 9
export const SIDEBAR_GAP = 4
export const SIDEBAR_HEADER = 24
export const SIDEBAR_CARD_RADIUS = 12

export const sidebarRow = (t: Theme, el: Box, on: boolean, hover = t.hover): Box =>
  el
    .rounded(SIDEBAR_RADIUS)
    .when(on, (s) => s.bg(t.selected).when(isLight(t), (lit) => lit.shadow_sm()))
    .when(!on, (s) => s.hover((h) => h.bg(hover)))

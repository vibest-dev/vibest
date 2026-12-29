import type { Color, div } from "gpui-kit"

import { isLight, type Theme } from "./theme-colors.ts"

type Box = ReturnType<typeof div>

export const SIDEBAR_ROW = 36
export const SIDEBAR_RADIUS = 10
export const SIDEBAR_INSET = 0
export const SIDEBAR_PAD = 9
export const SIDEBAR_GAP = 4
export const SIDEBAR_HEADER = 24
export const SIDEBAR_CARD_RADIUS = 12

export const sidebarHover = (t: Theme): Color => (isLight(t) ? `${t.background}ab` : t.hover)

export const sidebarSelectedFill = (t: Theme): Color => (isLight(t) ? t.background : "#ffffff1f")

export const sidebarSelectedInk = (t: Theme): Color => (isLight(t) ? "#000000" : t.foreground)

export const sidebarRow = (t: Theme, el: Box, on: boolean, hover = sidebarHover(t)): Box =>
  el
    .rounded(SIDEBAR_RADIUS)
    .when(on, (s) => s.bg(sidebarSelectedFill(t)).when(isLight(t), (lit) => lit.shadow_sm()))
    .when(!on, (s) => s.hover((h) => h.bg(hover)))

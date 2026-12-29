import type { Color, div } from "gpui-kit"

import type { Theme } from "./theme-colors.ts"

type Box = ReturnType<typeof div>

const isLightBackground = (t: Theme): boolean => Number.parseInt(t.background.slice(1, 3), 16) > 127

export const SIDEBAR_ROW = 32
export const SIDEBAR_SUB_ROW = 28
export const SIDEBAR_RADIUS = 10
export const SIDEBAR_INSET = 0
export const SIDEBAR_PAD = 8
export const SIDEBAR_GAP = 4
export const SIDEBAR_HEADER = SIDEBAR_ROW
export const SIDEBAR_CARD_RADIUS = 12

export const sidebarHover = (t: Theme): Color => (isLightBackground(t) ? `${t.background}ab` : t.hover)

export const sidebarGroupFill = (t: Theme): Color => (isLightBackground(t) ? "#0000000b" : t.hover)

export const sidebarSelectedFill = (t: Theme): Color => (isLightBackground(t) ? t.background : "#ffffff1f")

export const sidebarSelectedInk = (t: Theme): Color => (isLightBackground(t) ? "#000000" : t.foreground)

export const sidebarRow = (t: Theme, el: Box, on: boolean, hover = sidebarHover(t)): Box =>
  el
    .rounded(SIDEBAR_RADIUS)
    .when(on, (s) => s.bg(sidebarSelectedFill(t)).when(isLightBackground(t), (lit) => lit.shadow_sm()))
    .when(!on, (s) => s.hover((h) => h.bg(hover)))

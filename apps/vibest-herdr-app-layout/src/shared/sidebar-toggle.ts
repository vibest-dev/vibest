import type { Element } from "gpui-kit"
import { run } from "herdr"

import { iconButton } from "./icon-button.ts"
import { lightsShown } from "./live-layout.ts"
import { BAR_TOP, CARD_BORDER, EDGE, LIGHTS_INSET } from "./metrics.ts"
import type { Theme } from "./theme-colors.ts"

export const BAR_HEIGHT = 40
export const BAR_PAD = BAR_TOP - EDGE - CARD_BORDER

const SHOW_SIDEBAR_ICON = "panel-left"

export const barInset = (sidebarHidden: boolean): number =>
  lightsShown() && sidebarHidden ? LIGHTS_INSET - CARD_BORDER : 0

export const showSidebarButton = (t: Theme, id: string): Element =>
  iconButton(t, id, SHOW_SIDEBAR_ICON, "Show sidebar", () => run("layout.toggle", { id: "sidebar" }))

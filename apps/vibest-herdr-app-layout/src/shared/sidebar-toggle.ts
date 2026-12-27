import type { div, Element } from "gpui-kit"
import { run } from "herdr"

import { iconButton } from "./icon-button.ts"
import { isFloatingCopy } from "./key-copy.ts"
import { lightsShown } from "./live-layout.ts"
import { BAR_TOP, CARD_BORDER, EDGE, LIGHTS_INSET } from "./metrics.ts"
import type { Theme } from "./theme-colors.ts"

export const BAR_HEIGHT = 34
export const BAR_PAD = BAR_TOP - EDGE - CARD_BORDER
export const FLOAT_GAP = 4

type Box = ReturnType<typeof div>

const SHOW_SIDEBAR_ICON = "mods/vibest-topbar/panel-left-open.svg"

export const barInset = (sidebarHidden: boolean): number =>
  lightsShown() && sidebarHidden ? LIGHTS_INSET - CARD_BORDER : 0

export const showSidebarButton = (t: Theme, id: string): Element =>
  iconButton(t, id, SHOW_SIDEBAR_ICON, "Show sidebar", () => run("layout.toggle", { id: "sidebar" }))

export const sidebarPart = (t: Theme, el: Box): Box =>
  isFloatingCopy()
    ? el.id("sidebar-part").on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    : el.bg(t.chrome)

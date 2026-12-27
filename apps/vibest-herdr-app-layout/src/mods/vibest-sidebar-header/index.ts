import { h_flex } from "gpui-base"
import { type Element, View } from "gpui-kit"
import { run } from "herdr"

import { iconButton } from "../../shared/icon-button.ts"
import { isFloatingCopy } from "../../shared/key-copy.ts"
import { lightsShown } from "../../shared/live-layout.ts"
import { BAR_TOP, CARD_BORDER, EDGE, INSET, LIGHTS_INSET } from "../../shared/metrics.ts"
import { FLOAT_GAP, showSidebarButton, sidebarPart } from "../../shared/sidebar-toggle.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"

const FLOAT_INSET = FLOAT_GAP + CARD_BORDER

const hideSidebarButton = (t: Theme): Element =>
  iconButton(t, "toggle-sidebar", "mods/vibest-sidebar-header/panel-left-close.svg", "Hide sidebar", () =>
    run("layout.toggle", { id: "sidebar" }),
  )

const header = (t: Theme): Element => {
  const floating = isFloatingCopy()
  const inset = lightsShown() ? LIGHTS_INSET : INSET

  return sidebarPart(t, h_flex().size_full())
    .pl(floating ? EDGE + inset - FLOAT_INSET : inset)
    .pr(16)
    .pt(floating ? BAR_TOP - 2 * FLOAT_INSET : BAR_TOP)
    .items_center()
    .child(floating ? showSidebarButton(t, "toggle-sidebar") : hideSidebarButton(t))
}

export default class SidebarHeader extends View {
  render(): Element {
    return header(themeColors())
  }
}

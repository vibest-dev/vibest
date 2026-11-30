import { type Element, View } from "gpui-kit"
import { checking, panes, run, spaces, window } from "herdr"

import { findNode } from "../../shared/layout-tree.ts"
import { applyLayout, lightsShown, liveLayout, liveMetrics } from "../../shared/live-metrics.ts"
import { CONTENT, LEFT_GUTTER, LIGHTS_INSET } from "../../shared/metrics.ts"
import { inVibest, startRequest } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { RIGHT_PANEL, topbarState } from "./topbar-state.ts"
import { topbarView } from "./view.ts"

export default class Topbar extends View {
  panelFollowed: boolean | null = null

  followPanel(vibest: boolean): void {
    if (vibest === this.panelFollowed) return

    this.panelFollowed = vibest
    run(vibest ? "layout.show" : "layout.hide", { id: RIGHT_PANEL })
  }

  render(): Element {
    const tree = liveLayout()
    const m = liveMetrics()

    const vibest = inVibest()

    if (!checking()) {
      applyLayout()
      this.followPanel(vibest)
    }

    const start = startRequest()
    const shown = topbarState(tree, spaces(), panes())
    const state = start ? { ...shown, breadcrumb: { project: start.label, thread: "", branch: null } } : shown
    const gutter = findNode(tree, LEFT_GUTTER)
    const gutterWidth = gutter && !gutter.hidden ? CONTENT : 0

    return topbarView(themeColors(), state, {
      inset: lightsShown() && state.sidebarHidden ? LIGHTS_INSET - gutterWidth : 0,
      buttons: Boolean(window()?.buttons),
      pad: m.pad,
      panels: vibest,
    })
  }
}

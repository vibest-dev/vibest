import { type AsyncContext, div, type Element, type MouseMoveEvent } from "gpui-kit"
import { closeOverlay, openOverlay, settings } from "herdr"

import { findNode, type LayoutNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { endClickedMenu, endMenu, menuOpen } from "../../shared/menu-overlay.ts"
import { FLOAT_GAP } from "../../shared/sidebar-toggle.ts"
import { RADIUS } from "../../shared/tokens.ts"
import { EdgeTiming } from "./edge-timing.ts"

export class EdgeSidebar {
  private x: number | null = null
  private bottom = 0
  private overlay: string | null = null
  private readonly timing: EdgeTiming

  constructor(cx: AsyncContext) {
    endMenu()
    this.timing = new EdgeTiming(
      (ms, run) => void cx.timer.after(ms, run),
      (open) => (open ? this.show() : this.hide()),
    )
  }

  watch(): Element {
    const sidebar = findNode(liveLayout(), "sidebar")

    if (!sidebar?.hidden) {
      this.x = null
      this.timing.shut()

      return div()
    }

    this.look(sidebar)

    return div()
      .on_window_mouse_move((event) => this.follow(event, sidebar))
      .on_window_mouse_up("left", () => endClickedMenu())
  }

  private follow({ position, bounds, pressed_button }: MouseMoveEvent, sidebar: LayoutNode): void {
    if (pressed_button) return

    const zoom = Number(settings().zoom ?? 1)

    this.x = position.x / zoom
    this.bottom = bounds.y / zoom
    this.look(sidebar)
  }

  private look(sidebar: LayoutNode): void {
    this.timing.look({ x: this.x, end: FLOAT_GAP + (sidebar.size?.px ?? 0), menuOpen: menuOpen() })
  }

  private show(): void {
    const sidebar = findNode(liveLayout(), "sidebar")

    this.overlay = openOverlay({
      kind: "window",
      layout: { ...sidebar, hidden: false, radius: RADIUS },
      at: { x: FLOAT_GAP, y: FLOAT_GAP },
      width: sidebar?.size?.px,
      height: this.bottom - 2 * FLOAT_GAP,
    })
  }

  private hide(): void {
    if (this.overlay !== null) closeOverlay(this.overlay)

    this.overlay = null
  }
}

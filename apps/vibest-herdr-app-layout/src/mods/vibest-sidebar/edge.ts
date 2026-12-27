import { type AsyncContext, div, type Element, type Point } from "gpui-kit"
import { closeOverlay, openOverlay, setShared, settings, shared } from "herdr"

import { findNode, type LayoutNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { endClickedMenu, endMenu, menuOpen } from "../../shared/menu-overlay.ts"
import { FLOAT_GAP } from "../../shared/sidebar-toggle.ts"
import { RADIUS } from "../../shared/tokens.ts"
import { SIGNAL } from "../../shared/view-state-slots.ts"
import { EdgeTiming, type PointerStep } from "./edge-timing.ts"

const zoom = (): number => Number(settings().zoom ?? 1)

export const holdSidebar = (over: boolean): void => {
  if (Boolean(shared(SIGNAL.sidebarCard)) !== over) setShared(SIGNAL.sidebarCard, over || null)
}

export class EdgeSidebar {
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
      this.timing.shut()

      return div()
    }

    this.look(sidebar)

    return div()
      .on_window_mouse_move(({ position, pressed_button }) =>
        this.follow(position, pressed_button ? "drag" : "move", sidebar),
      )
      .on_window_mouse_up("left", ({ position }) => {
        endClickedMenu()
        this.follow(position, "release", sidebar)
      })
  }

  private follow({ x }: Point, step: PointerStep, sidebar: LayoutNode): void {
    this.timing.point(x / zoom(), step)
    this.look(sidebar)
  }

  private look(sidebar: LayoutNode): void {
    this.timing.look({
      end: FLOAT_GAP + (sidebar.size?.px ?? 0),
      held: menuOpen() || Boolean(shared(SIGNAL.sidebarCard)),
    })
  }

  private show(): void {
    const sidebar = findNode(liveLayout(), "sidebar")

    holdSidebar(false)
    this.overlay = openOverlay({
      kind: "window",
      layout: { ...sidebar, hidden: false, radius: RADIUS },
      at: { x: FLOAT_GAP, y: FLOAT_GAP },
      width: sidebar?.size?.px,
      height: window.viewport_size().height / zoom() - 2 * FLOAT_GAP,
    })
  }

  private hide(): void {
    if (this.overlay !== null) closeOverlay(this.overlay)

    this.overlay = null
  }
}

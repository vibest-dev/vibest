import { isAgentStatus, SHOWS_MARK, STATUS_TONE } from "@vibest/state/vibest-model"
import { h_flex, type ScrollHandle, Tabs } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"
import { run } from "herdr"

import { button, tabItem } from "../../shared/controls.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { RIGHT_PANEL } from "../../shared/layout-tree.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { badged } from "../../shared/mark-tile.ts"
import { EDGE } from "../../shared/metrics.ts"
import { showSidebarButton } from "../../shared/sidebar-toggle.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { cardTab, RADIUS_SMALL, TAB_HEIGHT } from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import type { TopbarState, TopbarTab } from "./topbar-state.ts"

export interface TopbarWindow {
  readonly inset: number
  readonly buttons: boolean
  readonly pad: number
}

export interface TopbarUi {
  readonly hovered: string | null
  readonly scroll: ScrollHandle
  reveal(cx: Context): void
  scrolled(): void
  hover(key: string): (on: boolean, cx: Context) => void
  select(tab: TopbarTab, cx: Context): void
  close(tab: TopbarTab, cx: Context): void
  menu(tab: TopbarTab, cx: Context): void
  add(cx: Context): void
}

const CLOSE_BOX = 18
const CLOSE_ICON = 12
const TAB_WIDTH = 152
const DOT = 8
const HARNESS_TILE = 18
const DRAG_MIN_W = 24

const panelButton = (t: Theme, on: boolean): Element =>
  iconButton(
    t,
    "panel-right",
    "panel-right",
    on ? "Hide panel" : "Show panel",
    () => run(on ? "layout.hide" : "layout.show", { id: RIGHT_PANEL }),
    {
      on,
    },
  )

const statusColor = (t: Theme, status: string | null): Color | null =>
  status !== null && isAgentStatus(status) && SHOWS_MARK[status] ? t[STATUS_TONE[status]] : null

const closeButton = (t: Theme, tab: TopbarTab, onClose: (cx: Context) => void): Element =>
  button(`ws-tab-x-${tab.key}`, "Close tab", tab.controlName)
    .size(CLOSE_BOX)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(RADIUS_SMALL)
    .text_color(t.dim)
    .hover((s) => s.bg(`${t.foreground}14`).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onClose(cx)
    })
    .child(svg(icon("x")).size(CLOSE_ICON))

const trailingSlot = (
  t: Theme,
  tab: TopbarTab,
  active: boolean,
  hovered: boolean,
  closable: boolean,
  machine: string | null,
  ui: TopbarUi,
): Element => {
  if (closable && hovered) return closeButton(t, tab, (cx) => ui.close(tab, cx))

  if (machine !== null)
    return div()
      .size(CLOSE_BOX)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .text_color(active ? t.muted : t.dim)
      .child(svg(machine).size(INLINE_ICON))

  if (closable && active) return closeButton(t, tab, (cx) => ui.close(tab, cx))

  return div().size(CLOSE_BOX).flex_none()
}

const tabElement = (t: Theme, tab: TopbarTab, ui: TopbarUi): Element => {
  const active = tab.kind === "start" || tab.active
  const hovered = ui.hovered === tab.key
  const closable = tab.kind === "session" ? tab.closable : true
  const badge = tab.kind === "start" ? null : statusColor(t, tab.status)

  const harness = tab.kind === "session" ? tab.harness : null
  const tabIcon = tab.kind === "session" && tab.label !== null ? machineIcon(tab.environmentId) : null
  const down = tab.kind === "session" ? tab.down : null

  return tabItem(`ws-tab-${tab.key}`, tab.controlName, active)
    .w(TAB_WIDTH)
    .flex_none()
    .h(TAB_HEIGHT)
    .pl(8)
    .pr(4)
    .gap(6)
    .items_center()
    .map((el) => cardTab(t, el, active))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation()
      ui.menu(tab, cx)
    })
    .on_click((_e, cx) => ui.select(tab, cx))
    .on_hover(ui.hover(tab.key))
    .when(harness !== null, (el) =>
      el.child(badged(HARNESS_TILE, toolTile(harness!.icon, HARNESS_TILE), badge, active ? t.selected : t.background)),
    )
    .when(harness === null && badge !== null, (el) => el.child(div().size(DOT).flex_none().rounded_full().bg(badge!)))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .when(down !== null, (el) => el.text_color(t.dim))
        .child(tab.title),
    )
    .child(trailingSlot(t, tab, active, hovered, closable, tabIcon, ui))
    .when(down !== null, (el) => el.opacity(0.6))
    .map((el) =>
      h_flex()
        .id(`ws-tab-wrap-${tab.key}`)
        .flex_none()
        .tooltip(down === null ? tab.controlName : `${tab.controlName}: ${down}`)
        .child(el),
    )
}

export const topbarView = (t: Theme, state: TopbarState, win: TopbarWindow, ui: TopbarUi): Element =>
  h_flex()
    .size_full()
    .min_w(0)
    .pl(win.inset > 0 ? win.inset : EDGE)
    .pr(EDGE)
    .pt(win.pad)
    .gap(4)
    .items_center()
    .bg(t.background)
    .text_size(BODY)
    .when(state.sidebarHidden, (el) => el.child(showSidebarButton(t, "toggle-sidebar")))
    .when(state.tabs.length > 0, (el) =>
      el.child(
        h_flex()
          .id("project-tabs")
          .flex_initial()
          .min_w(0)
          .h(TAB_HEIGHT)
          .gap(4)
          .items_center()
          .overflow_x_scroll()
          .track_scroll(ui.scroll)
          .on_size_change((_size, cx) => ui.reveal(cx))
          .on_scroll_wheel(() => ui.scrolled())
          .children(state.tabs.map((tab) => tabElement(t, tab, ui)))
          .map((el) => Tabs.new("project-tab-list").h_flex().flex_initial().min_w(0).child(el)),
      ),
    )
    .when(state.canAdd, (el) => el.child(iconButton(t, "topbar-new-tab", "plus", "New session", (cx) => ui.add(cx))))
    .child(div().flex_1().min_w(DRAG_MIN_W).h_full())
    .child(
      h_flex()
        .flex_none()
        .gap(4)
        .items_center()
        .when(state.shownPanel === null, (el) => el.child(panelButton(t, false)))
        .when(win.buttons, (el) =>
          el
            .child(iconButton(t, "minimize", "minus", "Minimize window", () => run("window.minimize")))
            .child(iconButton(t, "maximize", "square", "Maximize window", () => run("window.maximize")))
            .child(iconButton(t, "close-window", "x", "Close window", () => run("window.close"))),
        ),
    )

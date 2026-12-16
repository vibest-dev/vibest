import { h_flex, type ScrollHandle, Tabs } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"
import { run } from "herdr"

import { sessionName } from "../../shared/control-name.ts"
import { button, tabItem } from "../../shared/controls.ts"
import { CHROME_ICON, HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { RIGHT_PANEL } from "../../shared/layout-tree.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { EDGE } from "../../shared/metrics.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { cardTab, RADIUS_SMALL } from "../../shared/tokens.ts"
import { isAgentStatus, SHOWS_MARK, STATUS_TONE } from "../../shared/vibest-model.ts"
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
  hover(key: string): (on: boolean, cx: Context) => void
  select(tab: TopbarTab, cx: Context): void
  close(tab: TopbarTab, cx: Context): void
  menu(tab: TopbarTab, cx: Context): void
  add(cx: Context): void
}

const TAB_HEIGHT = 28
const TAB_WIDTH = 152
const DOT = 8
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

const statusDot = (t: Theme, status: string | null): Element | null => {
  const tone = status !== null && isAgentStatus(status) && SHOWS_MARK[status] ? STATUS_TONE[status] : null

  if (tone === null) return null

  return div().size(DOT).flex_none().rounded_full().bg(t[tone])
}

export const tabName = (tab: TopbarTab): string => (tab.kind === "session" ? sessionName(tab, tab.label) : tab.title)

const closeButton = (t: Theme, tab: TopbarTab, onClose: (cx: Context) => void): Element =>
  button(`ws-tab-x-${tab.key}`, "Close tab", tabName(tab))
    .size(HIT_BOX)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(RADIUS_SMALL)
    .text_color(t.dim)
    .hover((s) => s.bg(t.border).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onClose(cx)
    })
    .child(svg(icon("x")).size(CHROME_ICON))

const trailingSlot = (
  t: Theme,
  tab: TopbarTab,
  active: boolean,
  hovered: boolean,
  closable: boolean,
  dot: Element | null,
  ui: TopbarUi,
): Element => {
  if (closable && hovered) return closeButton(t, tab, (cx) => ui.close(tab, cx))

  if (dot !== null) return h_flex().size(HIT_BOX).flex_none().items_center().justify_center().child(dot)

  if (closable && active) return closeButton(t, tab, (cx) => ui.close(tab, cx))

  return div().size(HIT_BOX).flex_none()
}

const tabTooltip = (tab: TopbarTab): string => {
  if (tab.kind === "session" && tab.label !== null) {
    return `${tab.title} (${tab.label})`
  }

  return tab.title
}

const tabElement = (t: Theme, tab: TopbarTab, ui: TopbarUi): Element => {
  const active = tab.kind === "start" || tab.active
  const hovered = ui.hovered === tab.key
  const closable = tab.kind === "session" ? tab.closable : true
  const dot = tab.kind === "start" ? null : statusDot(t, tab.status)

  const tabIcon = tab.kind === "session" && tab.label !== null ? machineIcon(tab.environmentId) : null

  return tabItem(`ws-tab-${tab.key}`, tabName(tab), active)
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
    .when(tabIcon !== null, (el) =>
      el.child(
        svg(tabIcon)
          .size(INLINE_ICON)
          .flex_none()
          .text_color(active ? t.muted : t.dim),
      ),
    )
    .child(div().flex_1().min_w(0).truncate().child(tab.title))
    .child(trailingSlot(t, tab, active, hovered, closable, dot, ui))
    .map((el) => h_flex().id(`ws-tab-wrap-${tab.key}`).flex_none().tooltip(tabTooltip(tab)).child(el))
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
    .when(state.sidebarHidden, (el) =>
      el.child(
        iconButton(t, "toggle-sidebar", "mods/vibest-topbar/panel-left-open.svg", "Show sidebar", () =>
          run("layout.toggle", { id: "sidebar" }),
        ),
      ),
    )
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

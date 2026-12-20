import { h_flex, type ScrollHandle, Tabs } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"
import { run } from "herdr"

import { button, tabItem } from "../../shared/controls.ts"
import { icon, iconButton } from "../../shared/icon-button.ts"
import { EDGE } from "../../shared/metrics.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { cardTab, RADIUS_SMALL } from "../../shared/tokens.ts"
import type { SpaceTab, SpaceTabsState } from "./space-tabs-state.ts"

export interface SpaceTabsWindow {
  readonly inset: number
  readonly buttons: boolean
  readonly pad: number
  readonly sidebarHidden: boolean
}

export interface SpaceTabsUi {
  readonly hovered: string | null
  readonly scroll: ScrollHandle
  reveal(cx: Context): void
  hover(key: string): (on: boolean, cx: Context) => void
  select(tab: SpaceTab): void
  close(tab: SpaceTab): void
  menu(tab: SpaceTab): void
  add(): void
}

const CLOSE_BOX = 18
const CLOSE_ICON = 12
const TAB_HEIGHT = 28
const TAB_WIDTH = 152
const DOT = 8
const DRAG_MIN_W = 24

const closeButton = (t: Theme, tab: SpaceTab, onClose: () => void): Element =>
  button(`space-tab-x-${tab.key}`, "Close tab", tab.controlName)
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
      onClose()
    })
    .child(svg(icon("x")).size(CLOSE_ICON))

const trailingSlot = (t: Theme, tab: SpaceTab, hovered: boolean, ui: SpaceTabsUi): Element => {
  if (hovered) return closeButton(t, tab, () => ui.close(tab))

  if (tab.status === "working" || tab.status === "blocked" || tab.status === "done") {
    return h_flex()
      .size(CLOSE_BOX)
      .flex_none()
      .items_center()
      .justify_center()
      .child(
        div()
          .size(DOT)
          .flex_none()
          .rounded_full()
          .bg(t[tab.status] ?? t.foreground),
      )
  }

  if (tab.active) return closeButton(t, tab, () => ui.close(tab))

  return div().size(CLOSE_BOX).flex_none()
}

const tabElement = (t: Theme, tab: SpaceTab, ui: SpaceTabsUi): Element =>
  tabItem(`space-tab-${tab.key}`, tab.controlName, tab.active)
    .w(TAB_WIDTH)
    .flex_none()
    .h(TAB_HEIGHT)
    .pl(8)
    .pr(4)
    .gap(6)
    .items_center()
    .map((el) => cardTab(t, el, tab.active))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation()
      ui.menu(tab)
    })
    .on_click(() => ui.select(tab))
    .on_hover(ui.hover(tab.key))
    .child(div().flex_1().min_w(0).truncate().child(tab.title))
    .child(trailingSlot(t, tab, ui.hovered === tab.key, ui))
    .map((el) => h_flex().id(`space-tab-wrap-${tab.key}`).flex_none().tooltip(tab.title).child(el))

export const spaceTabsView = (t: Theme, state: SpaceTabsState, win: SpaceTabsWindow, ui: SpaceTabsUi): Element =>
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
    .when(win.sidebarHidden, (el) =>
      el.child(
        iconButton(t, "space-toggle-sidebar", "mods/vibest-space-tabs/panel-left-open.svg", "Show sidebar", () =>
          run("layout.toggle", { id: "sidebar" }),
        ),
      ),
    )
    .when(state.tabs.length > 0, (el) =>
      el.child(
        h_flex()
          .id("space-tabs")
          .flex_initial()
          .min_w(0)
          .h(TAB_HEIGHT)
          .gap(4)
          .items_center()
          .overflow_x_scroll()
          .track_scroll(ui.scroll)
          .on_size_change((_size, cx) => ui.reveal(cx))
          .children(state.tabs.map((tab) => tabElement(t, tab, ui)))
          .map((el) => Tabs.new("space-tab-list").h_flex().flex_initial().min_w(0).child(el)),
      ),
    )
    .when(state.spaceId !== null, (el) =>
      el.child(iconButton(t, "space-new-tab", "plus", "New space tab", () => ui.add())),
    )
    .child(div().flex_1().min_w(DRAG_MIN_W).h_full())
    .when(win.buttons, (el) =>
      el
        .child(iconButton(t, "space-minimize", "minus", "Minimize window", () => run("window.minimize")))
        .child(iconButton(t, "space-maximize", "square", "Maximize window", () => run("window.maximize")))
        .child(iconButton(t, "space-close-window", "x", "Close window", () => run("window.close"))),
    )

import { h_flex, type ScrollHandle } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"
import { run } from "herdr"

import { icon, iconButton, SMALL_ICON } from "../../shared/icon-button.ts"
import { TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { RADIUS, RADIUS_SMALL, quietSurface, raisedSurface } from "../../shared/tokens.ts"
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

const TAB_HEIGHT = 28
const TAB_WIDTH = 152
const BUTTON = 28
const DOT = 8
const CLOSE_SIZE = 16
const DRAG_MIN_W = 24

const closeButton = (t: Theme, id: string, onClose: () => void): Element =>
  div()
    .id(id)
    .size(CLOSE_SIZE)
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
      onClose()
    })
    .child(svg(icon("x")).size(SMALL_ICON))

const trailingSlot = (t: Theme, tab: SpaceTab, index: number, hovered: boolean, ui: SpaceTabsUi): Element => {
  if (hovered) return closeButton(t, `space-tab-x-${index}`, () => ui.close(tab))

  if (tab.status === "working" || tab.status === "blocked" || tab.status === "done") {
    return h_flex()
      .size(CLOSE_SIZE)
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

  if (tab.active) return closeButton(t, `space-tab-x-${index}`, () => ui.close(tab))

  return div().size(CLOSE_SIZE).flex_none()
}

const tabElement = (t: Theme, tab: SpaceTab, index: number, ui: SpaceTabsUi): Element =>
  h_flex()
    .id(`space-tab-${index}`)
    .w(TAB_WIDTH)
    .flex_none()
    .h(TAB_HEIGHT)
    .pl(8)
    .pr(4)
    .gap(6)
    .items_center()
    .when(tab.active, (el) => raisedSurface(t, el).text_color(t.foreground))
    .when(!tab.active, (el) =>
      quietSurface(t, el)
        .text_color(t.muted)
        .hover((s) => s.text_color(t.foreground)),
    )
    .cursor_pointer()
    .tooltip(tab.title)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation()
      ui.menu(tab)
    })
    .on_click(() => ui.select(tab))
    .on_hover(ui.hover(tab.key))
    .child(div().flex_1().min_w(0).truncate().child(tab.title))
    .child(trailingSlot(t, tab, index, ui.hovered === tab.key, ui))

const addButton = (t: Theme, onAdd: () => void): Element =>
  h_flex()
    .id("space-new-tab")
    .size(TAB_HEIGHT)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onAdd()
    })
    .child(svg(icon("plus")).size(16))

export const spaceTabsView = (t: Theme, state: SpaceTabsState, win: SpaceTabsWindow, ui: SpaceTabsUi): Element =>
  h_flex()
    .size_full()
    .min_w(0)
    .pl(win.inset)
    .pr(4)
    .pt(win.pad)
    .gap(4)
    .items_center()
    .bg(t.chrome)
    .text_size(TEXT())
    .when(win.sidebarHidden, (el) =>
      el.child(
        iconButton(
          t,
          "space-toggle-sidebar",
          "mods/vibest-space-tabs/panel-left-open.svg",
          () => run("layout.toggle", { id: "sidebar" }),
          { size: BUTTON },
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
          .children(state.tabs.map((tab, i) => tabElement(t, tab, i, ui))),
      ),
    )
    .when(state.spaceId !== null, (el) => el.child(addButton(t, () => ui.add())))
    .child(div().flex_1().min_w(DRAG_MIN_W).h_full())
    .when(win.buttons, (el) =>
      el
        .child(iconButton(t, "space-minimize", "minus", () => run("window.minimize"), { size: BUTTON }))
        .child(iconButton(t, "space-maximize", "square", () => run("window.maximize"), { size: BUTTON }))
        .child(iconButton(t, "space-close-window", "x", () => run("window.close"), { size: BUTTON })),
    )

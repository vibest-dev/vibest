import { h_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"
import { run } from "herdr"

import { icon, iconButton } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { HEADER_X } from "../../shared/metrics.ts"
import type { ProjectMark } from "../../shared/project-mark.ts"
import { TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import { RIGHT_PANEL, type TopbarState, type TopbarTab } from "./topbar-state.ts"

export interface TopbarWindow {
  readonly inset: number
  readonly buttons: boolean
  readonly pad: number
  readonly panels: boolean
}

export interface TopbarUi {
  readonly hovered: string | null
  hover(key: string): (on: boolean, cx: Context) => void
  select(tab: TopbarTab, cx: Context): void
  close(tab: TopbarTab, cx: Context): void
}

const CLEAR = "#00000000"
const TAB_HEIGHT = 24
const TAB_MIN_W = 64
const TAB_MAX_W = 168
const MARK = 14
const REMOTE_ICON = 12
const DOT = 6
const CLOSE_SIZE = 16
const CLOSE_ICON = 12
const DRAG_MIN_W = 24

const panelButton = (t: Theme, shown: string | null, child: string, name: string): Element => {
  const on = shown === child

  return iconButton(
    t,
    `panel-${child}`,
    name,
    () => {
      if (on) return run("layout.hide", { id: RIGHT_PANEL })
      run("layout.select", { stack: RIGHT_PANEL, child })
      run("layout.show", { id: RIGHT_PANEL })
    },
    { on },
  )
}

const projectBadge = (mark: ProjectMark, favicon: string | null): Element => {
  if (favicon !== null) return image(favicon).size(MARK).flex_none().rounded(4)

  return h_flex()
    .size(MARK)
    .flex_none()
    .rounded(4)
    .bg(mark.fill)
    .items_center()
    .justify_center()
    .text_size(8)
    .font_bold()
    .text_color(mark.color)
    .child(mark.text)
}

const statusDot = (t: Theme, status: string | null): Element | null => {
  if (status !== "working" && status !== "blocked" && status !== "done") return null

  const color = t[status] ?? t.foreground
  const dot = div().size(DOT).flex_none().rounded_full().bg(color)

  return status === "working" ? dot.loop("opacity", { from: 0.45, to: 1, period: 2000 }) : dot
}

const closeButton = (t: Theme, id: string, onClose: (cx: Context) => void): Element =>
  div()
    .id(id)
    .size(CLOSE_SIZE)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(4)
    .text_color(t.dim)
    .hover((s) => s.bg(t.border).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onClose(cx)
    })
    .child(svg(icon("x")).size(CLOSE_ICON))

const tabTooltip = (tab: TopbarTab): string => {
  if (tab.kind === "start") return tab.projectLabel ? `${tab.projectLabel} / ${tab.title}` : tab.title

  if (tab.kind === "tab") return tab.title

  const base = tab.projectLabel ? `${tab.projectLabel} / ${tab.title}` : tab.title

  return tab.machine !== LOCAL ? `${base} (${tab.machine})` : base
}

const trailingSlot = (
  t: Theme,
  tab: TopbarTab,
  index: number,
  active: boolean,
  hovered: boolean,
  dot: Element | null,
  ui: TopbarUi,
): Element => {
  if (hovered) return closeButton(t, `ws-tab-x-${index}`, (cx) => ui.close(tab, cx))

  if (dot !== null) return h_flex().size(CLOSE_SIZE).flex_none().items_center().justify_center().child(dot)

  if (active) return closeButton(t, `ws-tab-x-${index}`, (cx) => ui.close(tab, cx))

  return div().size(CLOSE_SIZE).flex_none()
}

const tabElement = (t: Theme, tab: TopbarTab, index: number, ui: TopbarUi): Element => {
  const active = tab.kind === "start" || tab.active
  const hovered = ui.hovered === tab.key
  const dot = tab.kind === "start" ? null : statusDot(t, tab.status)

  const lead =
    tab.kind === "tab"
      ? svg(icon("terminal"))
          .size(MARK)
          .flex_none()
          .text_color(active ? t.muted : t.dim)
      : projectBadge(tab.mark, tab.favicon)

  const remoteMachine = tab.kind === "session" && tab.machine !== LOCAL ? tab.machine : null

  return h_flex()
    .id(`ws-tab-${index}`)
    .flex_initial()
    .min_w(TAB_MIN_W)
    .max_w(TAB_MAX_W)
    .h(TAB_HEIGHT)
    .pl(6)
    .pr(4)
    .gap(6)
    .items_center()
    .rounded(6)
    .border(1)
    .border_color(active ? t.border : CLEAR)
    .when(active, (el) => el.bg(t.selected).text_color(t.foreground))
    .when(!active, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .cursor_pointer()
    .tooltip(tabTooltip(tab))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => ui.select(tab, cx))
    .on_hover(ui.hover(tab.key))
    .child(lead)
    .when(remoteMachine !== null, (el) =>
      el.child(
        svg(machineIcon(remoteMachine))
          .size(REMOTE_ICON)
          .flex_none()
          .text_color(active ? t.muted : t.dim),
      ),
    )
    .child(div().flex_1().min_w(0).truncate().child(tab.title))
    .child(trailingSlot(t, tab, index, active, hovered, dot, ui))
}

export const topbarView = (t: Theme, state: TopbarState, win: TopbarWindow, ui: TopbarUi): Element =>
  h_flex()
    .size_full()
    .min_w(0)
    .pl(win.inset || HEADER_X)
    .pr(HEADER_X - 4)
    .pt(win.pad)
    .gap(4)
    .items_center()
    .bg(t.chrome)
    .text_size(TEXT())
    .when(state.sidebarHidden, (el) =>
      el.child(
        iconButton(t, "toggle-sidebar", "mods/vibest-topbar/panel-left-open.svg", () =>
          run("layout.toggle", { id: "sidebar" }),
        ),
      ),
    )
    .when(state.tabs.length > 0, (el) =>
      el.child(
        h_flex()
          .id("working-set-tabs")
          .flex_initial()
          .min_w(0)
          .h(TAB_HEIGHT)
          .gap(4)
          .items_center()
          .overflow_x_scroll()
          .children(state.tabs.map((tab, i) => tabElement(t, tab, i, ui))),
      ),
    )
    .child(div().flex_1().min_w(DRAG_MIN_W).h_full())
    .child(
      h_flex()
        .flex_none()
        .gap(4)
        .items_center()
        .when(win.panels, (el) =>
          el
            .child(panelButton(t, state.shownPanel, "files", "files"))
            .child(panelButton(t, state.shownPanel, "changes", "git-compare"))
            .child(panelButton(t, state.shownPanel, "agents", "monitor")),
        )
        .when(win.buttons, (el) =>
          el
            .child(iconButton(t, "minimize", "minus", () => run("window.minimize")))
            .child(iconButton(t, "maximize", "square", () => run("window.maximize")))
            .child(iconButton(t, "close-window", "x", () => run("window.close"))),
        ),
    )

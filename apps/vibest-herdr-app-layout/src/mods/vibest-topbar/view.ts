import { h_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"
import { run } from "herdr"

import { button } from "../../shared/controls.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { RIGHT_PANEL } from "../../shared/layout-tree.ts"
import { EDGE } from "../../shared/metrics.ts"
import { showSidebarButton } from "../../shared/sidebar-toggle.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { INLINE_GAP } from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import type { TopbarState, TopbarTitle } from "./topbar-state.ts"

export interface TopbarWindow {
  readonly inset: number
  readonly buttons: boolean
  readonly pad: number
}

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

const titleElement = (t: Theme, title: TopbarTitle, onClose: (cx: Context) => void): Element =>
  h_flex()
    .id("project-title")
    .flex_initial()
    .min_w(0)
    .px(8)
    .gap(INLINE_GAP)
    .items_center()
    .tooltip(title.controlName)
    .when(title.harness !== null, (el) => el.child(toolTile(title.harness!.icon, HARNESS_TILE)))
    .child(
      button("project-title-text", title.controlName)
        .role("label")
        .tab_stop(false)
        .min_w(0)
        .font_medium()
        .text_color(t.foreground)
        .child(div().min_w(0).truncate().child(title.text)),
    )
    .when(title.machine !== null, (el) => el.child(div().flex_none().text_color(t.muted).child(title.machine!)))
    .when(title.closable, (el) =>
      el.child(iconButton(t, "project-title-close", "x", `Close ${title.controlName}`, onClose)),
    )

export const topbarView = (
  t: Theme,
  state: TopbarState,
  win: TopbarWindow,
  closeStart: (cx: Context) => void,
): Element =>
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
    .when(state.title !== null, (el) => el.child(titleElement(t, state.title!, closeStart)))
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

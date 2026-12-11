import { h_flex } from "gpui-base"
import { type Color, type Context, div, type Element, image, svg } from "gpui-kit"
import { type PaneInfo, run } from "herdr"

import { feedShown, toggleFeed } from "./feed-view.ts"
import { icon } from "./icon-button.ts"
import { CONTENT, HEADER_X } from "./metrics.ts"
import { paneName, shortFolder } from "./pane-name.ts"
import { clearPanelFocus } from "./panel-focus.ts"
import { tabSessionKey } from "./project-space.ts"
import { isProjectTab } from "./project-space.ts"
import { statusText } from "./session-ui.ts"
import { SMALL, TEXT } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { RADIUS, RADIUS_SMALL } from "./tokens.ts"

const programIcon = (p: PaneInfo, color: Color): Element | null => {
  if (!p.program?.icon) return null

  return p.program.tint
    ? svg(p.program.icon).size(16).flex_none().text_color(color)
    : image(p.program.icon).w(16).h(16).flex_none()
}

const BUTTON_PAD = 4

const button = (t: Theme, id: string, name: string, command: string, args: Record<string, string>): Element =>
  div()
    .id(id)
    .p(BUTTON_PAD)
    .rounded(RADIUS)
    .text_color(t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_click((_e, cx) => {
      cx.stop_propagation()
      run(command, args)
    })
    .child(svg(`mods/pane/${name}.svg`).size(16))

const headerToggle = (t: Theme, id: string, name: string, on: boolean, action: (cx: Context) => void): Element =>
  div()
    .id(id)
    .p(BUTTON_PAD)
    .rounded(RADIUS)
    .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
    .when(!on, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .cursor_pointer()
    .on_click((_e, cx) => {
      cx.stop_propagation()
      action(cx)
    })
    .child(svg(icon(name)).size(16))

export const paneHeader = (t: Theme, p: PaneInfo, home: string): Element => {
  const pane = p.pane
  const pic = programIcon(p, t.dim)
  const feedKey = tabSessionKey(p.tab)

  return h_flex()
    .id(`pane-head-${pane}`)
    .size_full()
    .pl(HEADER_X)
    .pr(HEADER_X - BUTTON_PAD)
    .pt(CONTENT)
    .gap(4)
    .items_center()
    .bg(t.background)
    .text_size(TEXT())
    .on_click(() => {
      clearPanelFocus()
      run("pane.focus", { pane })
    })
    .when(pic !== null, (el) => el.child(pic))
    .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(paneName(p)))
    .child(div().flex_1().truncate().text_color(t.dim).child(shortFolder(p.cwd, home)))
    .when(p.status === "working", (el) => el.child(statusText(t, "working")!))
    .when(p.status === "blocked", (el) =>
      el.child(
        div()
          .flex_none()
          .px(8)
          .h(16)
          .flex()
          .items_center()
          .rounded(RADIUS)
          .bg(`${t.blocked}26`)
          .text_size(SMALL())
          .font_semibold()
          .text_color(t.blocked)
          .child("Needs you"),
      ),
    )
    .when(p.status === "done", (el) => el.child(div().size(8).flex_none().rounded(RADIUS_SMALL).bg(t.done)))
    .when(feedKey !== null, (el) =>
      el.child(headerToggle(t, `ph-f-${pane}`, "file-text", feedShown(feedKey ?? ""), () => toggleFeed(feedKey ?? ""))),
    )
    .when(p.focused && !isProjectTab(p.tab), (el) =>
      el
        .child(button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane })),
    )
    .when(p.focused, (el) => el.child(button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane })))
    .when(p.focused && !isProjectTab(p.tab), (el) =>
      el.child(button(t, `ph-x-${pane}`, "close", "pane.close", { pane })),
    )
}

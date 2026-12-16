import { type Color, type Context, type Element, image, svg } from "gpui-kit"

import { button } from "./controls.ts"
import type { Theme } from "./theme-colors.ts"
import { RADIUS } from "./tokens.ts"

export const HIT_BOX = 24
export const CHROME_ICON = 16
export const INLINE_ICON = 14
export const EMPTY_STATE_ICON = 20

export const icon = (name: string): string => (name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`)

export const harnessRowIcon = (path: string, tone: Color): Element =>
  path.endsWith(".svg")
    ? svg(path).size(INLINE_ICON).flex_none().text_color(tone)
    : image(path).size(INLINE_ICON).flex_none()

export const iconButton = (
  t: Theme,
  id: string,
  name: string,
  label: string,
  action: (cx: Context) => void,
  { on = false }: { readonly on?: boolean } = {},
): Element =>
  button(id, label)
    .size(HIT_BOX)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .when(on, (el) => el.bg(t.selected))
    .text_color(on ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      action(cx)
    })
    .child(svg(icon(name)).size(CHROME_ICON))

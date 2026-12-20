import { h_flex, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import { button, readable } from "./controls.ts"
import { icon, INLINE_ICON } from "./icon-button.ts"
import { BODY, META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_INSET_Y,
  CARD_ROW_HEIGHT,
  CONTROL_INSET_X,
  INLINE_GAP,
  quietSurface,
  RADIUS,
  raisedSurface,
  ROW_HEIGHT,
} from "./tokens.ts"

type Box = ReturnType<typeof div>

export const card = (t: Theme, id: string, name: string, open: (() => void) | null): Box => {
  const row =
    open === null
      ? v_flex().id(id).role("group")
      : button(id, name)
          .flex_col()
          .items_stretch()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click(open)

  return raisedSurface(t, row.flex_none().px(CARD_INSET_X).py(CARD_INSET_Y))
}

export const chevron = (shown: boolean): Box =>
  svg(icon(shown ? "chevron-down" : "chevron-right"))
    .size(INLINE_ICON)
    .flex_none()

export const sectionLabel = (text: string, color: Color): Box =>
  h_flex()
    .px(CARD_INSET_X)
    .h(ROW_HEIGHT)
    .gap(INLINE_GAP)
    .items_center()
    .text_size(META)
    .child(div().font_medium().text_color(color).child(text))

export const foldRow = (
  t: Theme,
  id: string,
  name: string,
  label: string,
  open: boolean,
  toggle: (cx: Context) => void,
): Box =>
  quietSurface(t, button(id, name).flex_none().h(CARD_ROW_HEIGHT).px(CARD_INSET_X))
    .gap(INLINE_GAP)
    .items_center()
    .text_size(BODY)
    .text_color(t.muted)
    .hover((s) => s.text_color(t.foreground))
    .cursor_pointer()
    .on_click((_e, cx) => toggle(cx))
    .child(readable("fold-label", label).flex_1().min_w(0).truncate())
    .child(chevron(open))

export const actionPill = (
  t: Theme,
  id: string,
  name: string,
  label: string | Element,
  primary: boolean,
  disabled: boolean,
  onClick: (cx: Context) => void,
): Element =>
  button(id, name)
    .disabled(disabled)
    .h(ROW_HEIGHT)
    .px(CONTROL_INSET_X)
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .flex_none()
    .border(1)
    .border_color(primary && !disabled ? t.solid : t.border)
    .bg(primary && !disabled ? t.solid : t.background)
    .text_size(META)
    .text_color(disabled ? t.dim : primary ? t.solid_foreground : t.foreground)
    .when(!disabled, (el) =>
      el
        .cursor_pointer()
        .when(!primary, (s) => s.hover((h) => h.bg(t.selected)))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          onClick(cx)
        }),
    )
    .child(label)

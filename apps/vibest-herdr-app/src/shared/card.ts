import { h_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import { BUTTON, icon, SMALL_ICON } from "./icon-button.ts"
import { SMALL, TEXT } from "./text-size.ts"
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

export type CardSurface = "raised" | "quiet"

export const card = (t: Theme, el: Box, surface: CardSurface): Box =>
  (surface === "raised" ? raisedSurface : quietSurface)(t, el.px(CARD_INSET_X).py(CARD_INSET_Y))

export const chevron = (shown: boolean): Box =>
  svg(icon(shown ? "chevron-down" : "chevron-right"))
    .size(SMALL_ICON)
    .flex_none()

export const chevronButton = (shown: boolean): Element =>
  h_flex().size(BUTTON).flex_none().items_center().justify_center().child(chevron(shown))

export const sectionLabel = (text: string, color: Color): Box =>
  h_flex()
    .px(CARD_INSET_X)
    .h(ROW_HEIGHT)
    .gap(INLINE_GAP)
    .items_center()
    .text_size(SMALL())
    .child(div().font_medium().text_color(color).child(text))

export const foldRow = (t: Theme, id: string, label: string, open: boolean, toggle: (cx: Context) => void): Box =>
  quietSurface(t, h_flex().id(id).flex_none().h(CARD_ROW_HEIGHT).px(CARD_INSET_X))
    .gap(INLINE_GAP)
    .items_center()
    .text_size(TEXT())
    .text_color(t.muted)
    .hover((s) => s.text_color(t.foreground))
    .cursor_pointer()
    .on_click((_e, cx) => toggle(cx))
    .child(div().flex_1().min_w(0).truncate().child(label))
    .child(chevron(open))

export const actionPill = (
  t: Theme,
  id: string,
  label: string,
  primary: boolean,
  disabled: boolean,
  onClick: (cx: Context) => void,
): Element =>
  h_flex()
    .id(id)
    .h(ROW_HEIGHT)
    .px(CONTROL_INSET_X)
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .flex_none()
    .border(1)
    .border_color(primary ? t.accent : t.border)
    .bg(primary ? t.accent : t.background)
    .text_size(SMALL())
    .text_color(disabled ? t.dim : primary ? t.accent_foreground : t.foreground)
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

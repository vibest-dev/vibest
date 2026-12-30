import { h_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { button } from "./controls.ts"
import { BODY, BODY_LINE } from "./text-size.ts"
import { dialogFooterBg, type Theme } from "./theme-colors.ts"
import {
  BUTTON_HEIGHT,
  CARD_RADIUS,
  DIALOG_FOOTER_GAP,
  DIALOG_FOOTER_PAD_X,
  DIALOG_FOOTER_PAD_Y,
  DIALOG_FOOTER_RADIUS,
  DISABLED_OPACITY,
  INLINE_GAP,
} from "./tokens.ts"

export interface DialogFooterParts {
  readonly leading?: readonly Element[]
  readonly trailing: readonly Element[]
}

export const dialogFooter = (t: Theme, { leading = [], trailing }: DialogFooterParts): Element =>
  h_flex()
    .flex_none()
    .w_full()
    .px(DIALOG_FOOTER_PAD_X)
    .py(DIALOG_FOOTER_PAD_Y)
    .gap(DIALOG_FOOTER_GAP)
    .items_center()
    .border_t(1)
    .border_color(t.border)
    .bg(dialogFooterBg(t))
    .rounded_b(DIALOG_FOOTER_RADIUS)
    .when(leading.length === 0, (el) => el.justify_end().children(trailing))
    .when(leading.length > 0, (el) => el.children(leading).child(div().flex_1().min_w(0)).children(trailing))

export const dialogButton = (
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
    .h(BUTTON_HEIGHT)
    .px(12)
    .gap(INLINE_GAP)
    .items_center()
    .justify_center()
    .rounded(CARD_RADIUS)
    .flex_none()
    .text_size(BODY)
    .line_height(BODY_LINE)
    .font_medium()
    .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
    .when(!primary, (el) => el.text_color(t.muted))
    .when(disabled, (el) => el.opacity(DISABLED_OPACITY))
    .when(!disabled, (el) =>
      el
        .cursor_pointer()
        .when(primary, (s) => s.hover((h) => h.opacity(0.9)))
        .when(!primary, (s) => s.hover((h) => h.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          onClick(cx)
        }),
    )
    .child(label)

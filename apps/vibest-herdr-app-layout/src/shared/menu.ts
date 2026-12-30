import { Popover, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { chevron } from "./card.ts"
import { button } from "./controls.ts"
import { BODY, META, META_LINE } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import {
  BUTTON_SM_HEIGHT,
  BUTTON_SM_PAD_X,
  CARD_RADIUS,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  MENU_PAD,
  MENU_ROW_H,
} from "./tokens.ts"

type Box = ReturnType<typeof div>

const HINT_MAX = 128
const POPOVER_MAX_H = 420

export const menuSurface = (t: Theme, el: Box): Box => el.role("menu").bg(t.popover).p(MENU_PAD).text_size(BODY)

export const menuBox = (t: Theme, el: Box): Box =>
  menuSurface(t, el).rounded(CARD_RADIUS).border(1).border_color(t.border).shadow_lg()

export const menuItem = (el: Element): Element =>
  el.h(MENU_ROW_H).px(CONTROL_INSET_X).gap(INLINE_GAP).rounded(MENU_ITEM_RADIUS).items_center()

export const menuRow = (
  t: Theme,
  id: string,
  name: string,
  active: boolean,
  enabled: boolean,
  subject?: string,
): Element =>
  menuItem(button(id, name, subject))
    .role("menu_item")
    .disabled(!enabled)
    .flex_none()
    .text_color(enabled ? t.foreground : t.dim)
    .when(active, (el) => el.bg(t.hover))
    .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))

export const menuLabel = (text: string): Element => div().flex_1().min_w(0).truncate().child(text)

export const menuHint = (t: Theme, text: string): Element =>
  div().flex_none().max_w(HINT_MAX).truncate().text_size(META).text_color(t.muted).child(text)

export const describedMenuRow = (t: Theme, row: Element, label: string, description: string): Element =>
  row
    .v_flex()
    .items_stretch()
    .h_auto()
    .py(INLINE_GAP_TIGHT)
    .gap(0)
    .child(div().child(label))
    .child(div().whitespace_normal().text_size(META).line_height(META_LINE).text_color(t.muted).child(description))

export const menuHeading = (t: Theme, text: string): Element =>
  div().px(CONTROL_INSET_X).py(INLINE_GAP_TIGHT).text_size(META).font_medium().text_color(t.muted).child(text)

export const menuSeparator = (t: Theme, id: string): Element =>
  div().id(id).h(1).mx(CONTROL_INSET_X).my(4).flex_none().bg(t.border)

export const selectButton = (t: Theme, id: string, name: string, open: boolean, content: Element[]): Element =>
  button(id, name)
    .h(BUTTON_SM_HEIGHT)
    .px(BUTTON_SM_PAD_X)
    .gap(INLINE_GAP_TIGHT)
    .flex_none()
    .items_center()
    .rounded(CARD_RADIUS)
    .text_size(BODY)
    .font_medium()
    .text_color(open ? t.foreground : t.muted)
    .when(open, (el) => el.bg(t.hover))
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .children(content)
    .child(chevron(open))

export const menuPopover = (
  t: Theme,
  id: string,
  open: boolean,
  onOpenChange: (open: boolean, cx: Context) => void,
  trigger: Element,
  width: number,
  items: Element[],
  anchor: "top_left" | "top_right" | "bottom_left" | "bottom_right" = "top_left",
): Element =>
  Popover.new(id)
    .anchor(anchor)
    .open(open)
    .on_open_change(onOpenChange)
    .trigger(trigger)
    .when(open, (el) =>
      el.content(
        menuBox(t, v_flex().id(`${id}-menu`).w(width).max_h(POPOVER_MAX_H).overflow_y_scroll()).children(items),
      ),
    )

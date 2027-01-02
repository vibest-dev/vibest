import { h_flex, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import { button } from "./controls.ts"
import { CHROME_ICON, icon, INLINE_ICON } from "./icon-button.ts"
import { BODY, BODY_LINE, META, TITLE } from "./text-size.ts"
import { alertColors, type AlertTone, isLight, type Theme, tintBg } from "./theme-colors.ts"
import {
  ALERT_PAD_X,
  ALERT_PAD_Y,
  ALERT_RADIUS,
  BUTTON_SM_HEIGHT,
  BUTTON_SM_PAD_X,
  CARD_INSET_X,
  CARD_PART_GAP,
  CARD_RADIUS,
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  PAGE_CARD_PAD,
  PAGE_CARD_RADIUS,
  RADIUS,
  raisedSurface,
  SEGMENTED_FORM_ITEM_H,
  SEGMENTED_FORM_PAD_X,
  SEGMENTED_ITEM_H,
  TAG_HEIGHT,
  TAG_INSET_X,
} from "./tokens.ts"

type Box = ReturnType<typeof div>

export const card = (
  t: Theme,
  id: string,
  name: string,
  open: (() => void) | null,
  hoveredText = t.foreground,
): Box => {
  const row =
    open === null
      ? v_flex().id(id).role("group")
      : button(id, name)
          .flex_col()
          .items_stretch()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(hoveredText))
          .on_click(open)

  return raisedSurface(t, row.flex_none().p(CARD_INSET_X))
}

export const iconPlace = (sign: Element): Box =>
  h_flex().w(CHROME_ICON).flex_none().items_center().justify_center().child(sign)

export const chevron = (shown: boolean): Box =>
  svg(icon(shown ? "chevron-down" : "chevron-right"))
    .size(INLINE_ICON)
    .flex_none()

export const countedLabel = (t: Theme, label: string, count: string): Box =>
  h_flex()
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .child(div().text_size(META).font_medium().text_color(t.muted).child(label))
    .child(div().text_size(META).text_color(t.muted).child(count))

export const cardGroup = (t: Theme, id: string, heading: Element, rows: readonly Element[]): Element =>
  v_flex()
    .id(id)
    .flex_none()
    .w_full()
    .p(CARD_PART_GAP)
    .rounded(CARD_RADIUS + CARD_PART_GAP)
    .bg(t.hover)
    .child(heading)
    .child(
      v_flex()
        .w_full()
        .p(CARD_PART_GAP)
        .rounded(CARD_RADIUS)
        .bg(isLight(t) ? t.surface : t.hover)
        .children([...rows]),
    )

export const sectionLabel = (text: string, color: Color): Box =>
  h_flex()
    .px(CARD_INSET_X)
    .h(HEADING_HEIGHT)
    .gap(INLINE_GAP)
    .items_center()
    .text_size(META)
    .child(div().font_medium().text_color(color).child(text))

const centeredWords = (id: string, words: string): Element =>
  button(id, words)
    .role("label")
    .tab_stop(false)
    .w_full()
    .justify_center()
    .child(div().w_full().whitespace_normal().text_center().child(words))

export const emptyState = (t: Theme, id: string, title: string, description = "", action: Element | null = null): Box =>
  v_flex()
    .id(id)
    .size_full()
    .flex_1()
    .items_center()
    .justify_center()
    .gap(INLINE_GAP)
    .px(16)
    .child(centeredWords(`${id}-title`, title).text_size(TITLE).font_semibold().text_color(t.foreground))
    .when(description !== "", (el) =>
      el.child(centeredWords(`${id}-help`, description).text_size(BODY).text_color(t.muted)),
    )
    .when(action !== null, (el) => el.child(div().pt(4).child(action!)))

export const tintedBadge = (
  t: Theme,
  tone: Color,
  label: string | Element,
  lead: Element | null = null,
  trail: Element | null = null,
): Box =>
  h_flex()
    .flex_none()
    .h(TAG_HEIGHT)
    .px(TAG_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(MENU_ITEM_RADIUS)
    .bg(tintBg(t, tone))
    .text_size(META)
    .font_medium()
    .text_color(tone)
    .when(lead !== null, (el) => el.child(lead!))
    .child(label)
    .when(trail !== null, (el) => el.child(trail!))

export const pageCard = (t: Theme, el: Box): Box =>
  el.rounded(PAGE_CARD_RADIUS).border(1).border_color(t.border).bg(t.surface).p(PAGE_CARD_PAD)

export const alertFrame = (t: Theme, el: Box, tone: AlertTone = "default"): Box => {
  const colors = alertColors(t, tone)

  return el.rounded(ALERT_RADIUS).border(1).border_color(colors.border).bg(colors.bg)
}

export const alertSurface = (t: Theme, el: Box, tone: AlertTone = "default"): Box =>
  alertFrame(t, el, tone).px(ALERT_PAD_X).py(ALERT_PAD_Y)

export const segmentedControl = (
  t: Theme,
  idPrefix: string,
  items: readonly string[],
  activeIndex: number,
  onPick: (index: number, cx: Context) => void,
  { form = false }: { readonly form?: boolean } = {},
): Box => {
  const lit = isLight(t)
  const itemHeight = form ? SEGMENTED_FORM_ITEM_H : SEGMENTED_ITEM_H
  const padX = form ? SEGMENTED_FORM_PAD_X : CONTROL_INSET_X

  return h_flex()
    .id(idPrefix)
    .flex_none()
    .h(itemHeight + 4)
    .p(2)
    .gap(2)
    .items_center()
    .rounded(CARD_RADIUS)
    .bg(t.hover)
    .children(
      items.map((label, index) => {
        const active = index === activeIndex

        return button(`${idPrefix}-${label}`, label)
          .selected(active)
          .h(itemHeight)
          .px(padX)
          .rounded(RADIUS)
          .items_center()
          .text_size(BODY)
          .font_medium()
          .cursor_pointer()
          .when(active, (el) =>
            el
              .text_color(t.foreground)
              .when(lit, (s) => s.bg(t.background).shadow_sm())
              .when(!lit, (s) => s.bg(t.selected)),
          )
          .when(!active, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
          .on_click((_e, cx) => onPick(index, cx))
          .child(label)
      }),
    )
}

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
    .h(BUTTON_SM_HEIGHT)
    .px(BUTTON_SM_PAD_X)
    .items_center()
    .justify_center()
    .rounded(CARD_RADIUS)
    .flex_none()
    .border(1)
    .border_color(primary && !disabled ? t.solid : t.border)
    .bg(primary && !disabled ? t.solid : t.background)
    .text_size(BODY)
    .line_height(BODY_LINE)
    .font_medium()
    .text_color(disabled ? t.dim : primary ? t.solid_foreground : t.foreground)
    .when(!disabled, (el) =>
      el
        .cursor_pointer()
        .when(!primary, (s) => s.hover((h) => h.bg(t.hover)))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          onClick(cx)
        }),
    )
    .child(label)

import {
  type Choice,
  chosen,
  copyData,
  type Drawn,
  fieldsOf,
  type Json,
  layout,
  setAt,
  type Surface,
} from "@vibest/a2ui/surface"
import type { VibestAttention } from "@vibest/state/project-focus"
import { h_flex, Input, InputState, Textarea, TextareaState, TextView, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { actionPill } from "../../shared/card.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS, RADIUS_SMALL } from "../../shared/tokens.ts"

export type UiField = { readonly input: InputState } | { readonly area: TextareaState }

export type ShownUi =
  | { readonly state: "loading" | "summary" }
  | {
      readonly state: "drawn"
      readonly surface: Surface
      readonly data: { [key: string]: Json }
      readonly fields: ReadonlyMap<string, UiField>
      readonly answered: boolean
    }

export interface Answering {
  readonly sending: boolean
  answer(message: string, cx: Context): void
}

const UI_GAP = 8
const UI_INSET = 12
const MARK = 16
const FIELD_HEIGHT = 32
const LONG_FIELD_HEIGHT = 112

type Box = ReturnType<typeof div>

export const mountUi = (surface: Surface): ShownUi => {
  const data = copyData(surface.data)

  const fields = new Map(
    fieldsOf(layout(surface, data)).map((drawn): [string, UiField] => {
      const options = { value: drawn.value, placeholder: drawn.placeholder }

      const follow = (state: InputState | TextareaState): void => {
        state.on("change", (_e, cx) => {
          if (drawn.path !== null) setAt(data, drawn.path, state.value())

          cx.notify()
        })
      }

      const field: UiField = drawn.long ? { area: TextareaState.new(options) } : { input: InputState.new(options) }

      follow("area" in field ? field.area : field.input)

      return [drawn.id, field]
    }),
  )

  return { state: "drawn", surface, data, fields, answered: false }
}

export const releaseUi = (shown: ShownUi): void => {
  if (shown.state === "drawn")
    for (const field of shown.fields.values()) ("area" in field ? field.area : field.input).release()
}

const mark = (t: Theme, round: boolean, on: boolean): Box =>
  h_flex()
    .size(MARK)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(round ? MARK / 2 : RADIUS_SMALL)
    .border(1)
    .border_color(on ? t.accent : t.input)
    .bg(on ? t.accent : t.background)
    .text_size(META)
    .text_color(t.accent_foreground)
    .child(on ? (round ? "•" : "✓") : "")

const pressable = (el: Box, onPress: (cx: Context) => void): Box =>
  el
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onPress(cx)
    })

export const drawnUi = (
  t: Theme,
  item: VibestAttention,
  shown: Extract<ShownUi, { state: "drawn" }>,
  tree: Drawn,
  ui: Answering,
): Element => {
  const at = (id: string): string => `att-${item.attentionId}-${id}`
  const small = (text: string): Box => div().text_size(META).text_color(t.muted).child(text)
  const grown = (el: Box, grow: boolean): Box => el.when(grow, (it) => it.flex_1().min_w(0))

  const put = (path: string | null, value: Json, cx: Context): void => {
    if (path !== null) setAt(shown.data, path, value)

    cx.notify()
  }

  const node = (d: Drawn): Element => {
    switch (d.kind) {
      case "column":
      case "row":
        return grown(d.kind === "column" ? v_flex() : h_flex().flex_wrap(), d.grow)
          .gap(UI_GAP)
          .when(d.align === "start", (it) => it.items_start())
          .when(d.align === "center", (it) => it.items_center())
          .when(d.align === "end", (it) => it.items_end())
          .when(d.justify === "center", (it) => it.justify_center())
          .when(d.justify === "end", (it) => it.justify_end())
          .when(d.justify === "spaceBetween", (it) => it.justify_between())
          .children(d.children.map(node))

      case "card":
        return grown(v_flex(), d.grow)
          .p(UI_INSET)
          .rounded(RADIUS)
          .border(1)
          .border_color(t.border)
          .bg(t.background)
          .child(node(d.child))

      case "divider":
        return div().h(1).flex_none().bg(t.border)

      case "text":
        return d.caption
          ? grown(small(d.text), d.grow)
          : grown(div(), d.grow)
              .text_size(BODY)
              .text_color(t.foreground)
              .child(
                TextView.markdown(at(d.id), d.text)
                  .raw_html(false)
                  .selectable(true)
                  .on_link_click((url, cx) => cx.open_url(url)),
              )

      case "button": {
        const reply = d.reply

        return h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .child(
            actionPill(
              t,
              at(d.id),
              d.label,
              d.label,
              d.primary,
              d.blocked !== null || reply === null || ui.sending || shown.answered,
              (cx) => ui.answer(reply!, cx),
            ),
          )
          .when(d.blocked !== null && d.blocked !== "", (it) => it.child(small(d.blocked)))
      }

      case "field": {
        const field = shown.fields.get(d.id)

        const frame = div()
          .px(CONTROL_INSET_X)
          .rounded(RADIUS)
          .border(1)
          .border_color(t.input)
          .bg(t.background)
          .text_size(BODY)
          .text_color(t.foreground)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())

        return grown(v_flex(), d.grow)
          .gap(INLINE_GAP_TIGHT)
          .when(d.label !== "", (it) => it.child(small(d.label)))
          .child(
            "area" in field
              ? frame.py(INLINE_GAP).h(LONG_FIELD_HEIGHT).child(Textarea.new(field.area).size_full())
              : frame.h(FIELD_HEIGHT).flex().items_center().child(Input.new(field.input).h_full()),
          )
          .when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)))
      }

      case "check":
        return v_flex()
          .gap(INLINE_GAP_TIGHT)
          .child(
            pressable(h_flex().id(at(d.id)).gap(UI_GAP).items_center(), (cx) => put(d.path, !d.on, cx))
              .child(mark(t, false, d.on))
              .child(div().text_size(BODY).child(d.label)),
          )
          .when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)))

      case "choice": {
        const option = (each: Choice, i: number): Element =>
          d.chips
            ? actionPill(t, at(`${d.id}-${i}`), each.label, each.label, each.on, false, (cx) =>
                put(d.path, chosen(d, each.value), cx),
              )
            : pressable(
                h_flex()
                  .id(at(`${d.id}-${i}`))
                  .gap(UI_GAP)
                  .items_center(),
                (cx) => put(d.path, chosen(d, each.value), cx),
              )
                .child(mark(t, !d.many, each.on))
                .child(div().flex_1().min_w(0).text_size(BODY).child(each.label))

        return grown(v_flex(), d.grow)
          .gap(UI_GAP)
          .when(d.label !== "", (it) => it.child(small(d.label)))
          .child((d.chips ? h_flex().flex_wrap() : v_flex()).gap(UI_GAP).children(d.options.map(option)))
          .when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)))
      }
    }
  }

  return node(tree)
}

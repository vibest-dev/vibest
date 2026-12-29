import {
  type AnswerDock,
  type Choice,
  chosen,
  copyData,
  type Drawn,
  type FieldNode,
  fieldsOf,
  formParts,
  type Json,
  layout,
  setAt,
  splitAnswer,
  type Surface,
} from "@vibest/a2ui/surface"
import { cutLeadingWords } from "@vibest/a2ui/words"
import type { VibestAttention } from "@vibest/state/project-focus"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { askKey } from "./attention-selection.ts"
import { actionPill } from "./card.ts"
import type { Inputs } from "./inputs.ts"
import { markdown, plain, type ShownBodies } from "./selectable-text.ts"
import { BODY, BODY_LINE, META, META_LINE } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS, RADIUS_SMALL } from "./tokens.ts"

export type ShownUi =
  | { readonly state: "loading" | "summary" }
  | { readonly state: "failed"; readonly why: string }
  | {
      readonly state: "drawn"
      readonly surface: Surface
      readonly data: { [key: string]: Json }
      readonly words: Map<string, string>
      missed: string | null
    }

export interface Answering {
  readonly sending: boolean
  readonly closed: boolean
  readonly away?: boolean
  readonly bodies: ShownBodies
  readonly inputs: Inputs
  answer(message: string, cx: Context): void
}

const UI_GAP = 8
const UI_INSET = 12
const MARK = 16
const FIELD_HEIGHT = 32
const LONG_FIELD_HEIGHT = 112

type Box = ReturnType<typeof div>

const fieldsAtFirst = (surface: Surface): readonly FieldNode[] => fieldsOf(layout(surface, surface.data))

export const mountUi = (surface: Surface): ShownUi => ({
  state: "drawn",
  surface,
  data: copyData(surface.data),
  words: new Map(fieldsAtFirst(surface).map(({ id, value }) => [id, value])),
  missed: null,
})

export const filledIn = (shown: ShownUi | undefined): boolean =>
  shown?.state === "drawn" &&
  (JSON.stringify(shown.data) !== JSON.stringify(shown.surface.data) ||
    fieldsAtFirst(shown.surface).some(({ id, value }) => shown.words.get(id) !== value))

export const mark = (t: Theme, round: boolean, on: boolean): Box =>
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

const pressable = (el: Box, disabled: boolean, onPress: (cx: Context) => void): Box =>
  el
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(!disabled, (it) =>
      it.cursor_pointer().on_click((_e, cx) => {
        cx.stop_propagation()
        onPress(cx)
      }),
    )

const renderTreeNode = (
  t: Theme,
  item: VibestAttention,
  shown: Extract<ShownUi, { state: "drawn" }>,
  ui: Answering,
): ((d: Drawn) => Element) => {
  const disabled = ui.sending || ui.closed
  const at = (id: string): string => `att-${item.attentionId}-${id}`

  const quiet = (id: string, text: string): Box =>
    div()
      .text_size(BODY)
      .text_color(t.muted)
      .child(plain(at(id), text))

  const label = (id: string, text: string): Box =>
    div()
      .text_size(BODY)
      .font_medium()
      .text_color(t.foreground)
      .child(plain(at(id), text))

  const fieldError = (id: string, text: string): Box =>
    div()
      .w_full()
      .whitespace_normal()
      .text_size(META)
      .line_height(META_LINE)
      .text_color(t.ansi1)
      .child(plain(at(id), text))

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
          ? grown(quiet(d.id, d.text), d.grow)
          : grown(div(), d.grow)
              .text_size(BODY)
              .text_color(t.foreground)
              .child(markdown(t, ui.bodies, item.attentionId, at(d.id), d.text))

      case "button": {
        if (ui.away) return div()

        const reply = d.reply
        const missed = !ui.closed && d.blocked !== null && shown.missed === d.id

        return h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .child(
            actionPill(t, at(d.id), d.label, d.label, d.primary, reply === null || disabled, (cx) => {
              if (d.blocked === null) ui.answer(reply!, cx)
              else {
                shown.missed = d.id
                cx.notify()
              }
            }),
          )
          .when(missed, (it) =>
            it.child(
              quiet(d.id + "-missed", d.blocked || "Complete the form first.")
                .text_color(t.blocked)
                .flex_initial()
                .min_w(0),
            ),
          )
      }

      case "field": {
        const words = shown.words.get(d.id) ?? ""

        const input = ui.closed
          ? null
          : ui.inputs.element(askKey(item), {
              id: at(d.id),
              long: d.long,
              words,
              placeholder: d.placeholder,
              write: (next) => {
                shown.words.set(d.id, next)

                if (d.path !== null) setAt(shown.data, d.path, next)
              },
            })

        const frame = div()
          .px(CONTROL_INSET_X)
          .rounded(RADIUS)
          .border(1)
          .border_color(t.input)
          .bg(t.background)
          .text_size(BODY)
          .text_color(t.foreground)
          .when(!ui.closed, (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()))

        return grown(v_flex(), d.grow)
          .gap(INLINE_GAP_TIGHT)
          .when(d.label !== "", (it) => it.child(label(d.id + "-label", d.label)))
          .child(
            ui.closed
              ? frame
                  .py(INLINE_GAP)
                  .min_h(FIELD_HEIGHT)
                  .max_h(LONG_FIELD_HEIGHT)
                  .id(at(d.id))
                  .overflow_y_scroll()
                  .child(plain(at(d.id + "-draft"), words))
              : d.long
                ? frame
                    .py(INLINE_GAP)
                    .h(LONG_FIELD_HEIGHT)
                    .when(input !== null, (el) => el.child(input!.size_full().disabled(disabled)))
                : frame
                    .h(FIELD_HEIGHT)
                    .flex()
                    .items_center()
                    .when(input !== null, (el) => el.child(input!.h_full().disabled(disabled))),
          )
          .when(d.error !== null && d.error !== "", (it) => it.child(fieldError(d.id + "-error", d.error!)))
      }

      case "check":
        return v_flex()
          .gap(INLINE_GAP_TIGHT)
          .child(
            pressable(h_flex().id(at(d.id)).gap(UI_GAP).items_start(), disabled, (cx) => put(d.path, !d.on, cx))
              .child(mark(t, false, d.on).mt(2))
              .child(div().flex_1().min_w(0).whitespace_normal().text_size(BODY).line_height(BODY_LINE).child(d.label)),
          )
          .when(d.error !== null && d.error !== "", (it) => it.child(fieldError(d.id + "-error", d.error!)))

      case "choice": {
        const option = (each: Choice, i: number): Element =>
          d.chips
            ? actionPill(t, at(`${d.id}-${i}`), each.label, each.label, each.on, disabled, (cx) =>
                put(d.path, chosen(d, each.value), cx),
              )
            : pressable(
                h_flex()
                  .id(at(`${d.id}-${i}`))
                  .gap(UI_GAP)
                  .items_start(),
                disabled,
                (cx) => put(d.path, chosen(d, each.value), cx),
              )
                .child(mark(t, !d.many, each.on).mt(2))
                .child(
                  div().flex_1().min_w(0).whitespace_normal().text_size(BODY).line_height(BODY_LINE).child(each.label),
                )

        return grown(v_flex(), d.grow)
          .gap(UI_GAP)
          .when(d.label !== "", (it) => it.child(label(d.id + "-label", d.label)))
          .child((d.chips ? h_flex().flex_wrap() : v_flex()).gap(UI_GAP).children(d.options.map(option)))
          .when(d.error !== null && d.error !== "", (it) => it.child(fieldError(d.id + "-error", d.error!)))
      }
    }
  }

  return node
}

const dockElement = (node: (d: Drawn) => Element, dock: AnswerDock | null, away: boolean): Element | null => {
  if (dock === null) return null

  const field = dock.field !== null ? node({ ...dock.field, grow: false }) : null

  if (away) return field

  const row = h_flex().flex_wrap().w_full().items_center().justify_end().gap(UI_GAP).children(dock.buttons.map(node))

  return field === null ? row : v_flex().w_full().gap(UI_GAP).child(field).child(row)
}

export interface DrawnFormParts {
  readonly words: Element | null
  readonly wordsCut: boolean
  readonly controls: readonly Element[]
  readonly dock: Element | null
  readonly hasControls: boolean
}

export const drawnFormParts = (
  t: Theme,
  item: VibestAttention,
  shown: Extract<ShownUi, { state: "drawn" }>,
  tree: Drawn,
  ui: Answering,
  widthPx: number,
  expanded: boolean,
): DrawnFormParts => {
  const node = renderTreeNode(t, item, shown, ui)
  const parts = formParts(tree)
  const cut = cutLeadingWords(parts.words, widthPx)
  const shownWords = expanded || !cut.isCut ? parts.words : cut.kept

  const words = shownWords.length === 0 ? null : v_flex().w_full().gap(UI_GAP).children(shownWords.map(node))

  const controls = parts.controls.map(node)
  const dock = dockElement(node, parts.dock, Boolean(ui.away))

  return { words, wordsCut: cut.isCut, controls, dock, hasControls: controls.length > 0 }
}

export const drawnUi = (
  t: Theme,
  item: VibestAttention,
  shown: Extract<ShownUi, { state: "drawn" }>,
  tree: Drawn,
  ui: Answering,
) => {
  const node = renderTreeNode(t, item, shown, ui)
  const { body, dock } = splitAnswer(tree)

  const awayFields =
    dock !== null && ui.away && dock.kind === "column" ? dock.children.filter((child) => child.kind === "field") : null

  const drawnDock =
    dock === null
      ? null
      : dock.kind === "column" && awayFields !== null
        ? awayFields.length === 0
          ? null
          : node({ ...dock, children: awayFields })
        : node(dock)

  return { body: node(body), dock: drawnDock }
}

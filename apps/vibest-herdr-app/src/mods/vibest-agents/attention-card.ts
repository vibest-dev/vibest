import { h_flex, Input, InputState, Textarea, TextareaState, TextView, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { actionPill, card, sectionLabel } from "../../shared/card.ts"
import type { ProjectGroup } from "../../shared/project-groups.ts"
import { peekSession } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_PART_GAP,
  CARD_STACK_GAP,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  RADIUS_SMALL,
  TAG_HEIGHT,
  TAG_INSET_X,
} from "../../shared/tokens.ts"
import type { VibestAttention, VibestIssue } from "../../shared/vibest-source.ts"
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
} from "./attention-ui.ts"
import type { InspectorUi, ShownUi, UiField } from "./inspector-types.ts"
import { sessionChipInfo } from "./panel-data.ts"
import { chipButton } from "./panel-parts.ts"

const REPLY_INPUT_HEIGHT = 26
const UI_GAP = 8
const UI_INSET = 12
const MARK = 16
const FIELD_HEIGHT = 32
const LONG_FIELD_HEIGHT = 112

type Box = ReturnType<typeof div>

export const mountUi = (memberKey: string, surface: Surface): ShownUi => {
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

  return { state: "drawn", memberKey, surface, data, fields, answered: false }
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
    .text_size(SMALL())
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

const drawnUi = (
  t: Theme,
  item: VibestAttention,
  shown: Extract<ShownUi, { state: "drawn" }>,
  tree: Drawn,
  ui: InspectorUi,
): Element => {
  const at = (id: string): string => `att-${item.attentionId}-${id}`
  const small = (text: string): Box => div().text_size(SMALL()).text_color(t.muted).child(text)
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
              .text_size(TEXT())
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
              d.primary,
              d.blocked !== null || reply === null || ui.replySending || shown.answered,
              (cx) => ui.answer(item.attentionId, reply, cx),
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
          .text_size(TEXT())
          .text_color(t.foreground)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())

        return grown(v_flex(), d.grow)
          .gap(INLINE_GAP_TIGHT)
          .when(d.label !== "", (it) => it.child(small(d.label)))
          .child(
            "area" in field
              ? frame.py(INLINE_GAP).h(LONG_FIELD_HEIGHT).child(Textarea.new(field.area).size_full())
              : frame.h(FIELD_HEIGHT).flex().items_center().child(Input.new(field.input).flex_1().min_w(0).h_full()),
          )
          .when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)))
      }

      case "check":
        return v_flex()
          .gap(INLINE_GAP_TIGHT)
          .child(
            pressable(h_flex().id(at(d.id)).gap(UI_GAP).items_center(), (cx) => put(d.path, !d.on, cx))
              .child(mark(t, false, d.on))
              .child(div().text_size(TEXT()).child(d.label)),
          )
          .when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)))

      case "choice": {
        const option = (each: Choice, i: number): Element =>
          d.chips
            ? actionPill(t, at(`${d.id}-${i}`), each.label, each.on, false, (cx) =>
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
                .child(div().flex_1().min_w(0).text_size(TEXT()).child(each.label))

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

const attentionCard = (
  t: Theme,
  item: VibestAttention,
  issuesById: ReadonlyMap<string, VibestIssue>,
  group: ProjectGroup | undefined,
  ui: InspectorUi,
): Element => {
  const linkedIssue = item.issueId ? (issuesById.get(item.issueId) ?? null) : null

  const linkedSession = item.sessionId
    ? sessionChipInfo({ environmentId: item.environmentId, sessionId: item.sessionId }, group?.sessions ?? [])
    : null

  const replying = ui.replyingId === item.attentionId
  const shown = ui.uiOf(item)
  const drawn = shown?.state === "drawn" ? shown : null
  const tree = drawn === null ? null : layout(drawn.surface, drawn.data)

  return card(t, v_flex().id(`attention-${item.attentionId}`).flex_none(), "raised")
    .gap(CARD_PART_GAP)
    .child(div().text_size(TEXT()).text_color(t.foreground).child(item.summary))
    .when(tree !== null, (el) => el.child(drawnUi(t, item, drawn, tree, ui)))
    .when(linkedIssue !== null || linkedSession !== null, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP_TIGHT)
          .flex_wrap()
          .items_center()
          .when(linkedIssue !== null, (row) =>
            row.child(
              h_flex()
                .h(TAG_HEIGHT)
                .px(TAG_INSET_X)
                .items_center()
                .rounded(RADIUS)
                .bg(t.hover)
                .border(1)
                .border_color(t.border)
                .text_size(SMALL())
                .text_color(t.muted)
                .child(`I-${linkedIssue!.number}`),
            ),
          )
          .when(linkedSession !== null, (row) =>
            row.child(
              chipButton(
                t,
                `att-ses-${item.attentionId}`,
                linkedSession!.label,
                "terminal",
                linkedSession!.session?.address ? () => peekSession(linkedSession!.session!) : null,
              ),
            ),
          ),
      ),
    )
    .child(
      h_flex()
        .gap(INLINE_GAP)
        .items_center()
        .child(
          actionPill(t, `att-reply-${item.attentionId}`, replying ? "Cancel" : "Reply", false, ui.replySending, (cx) =>
            ui.toggleReply(item.attentionId, cx),
          ),
        )
        .child(
          actionPill(t, `att-dismiss-${item.attentionId}`, "Dismiss", false, ui.replySending, (cx) =>
            ui.dismissAttention(item.attentionId, cx),
          ),
        ),
    )
    .when(replying, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .h(REPLY_INPUT_HEIGHT)
              .px(CONTROL_INSET_X)
              .flex()
              .items_center()
              .rounded(RADIUS)
              .bg(t.background)
              .border(1)
              .border_color(t.border)
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(Input.new(ui.replyInput).flex_1().min_w(0).h_full().text_size(SMALL()).text_color(t.foreground)),
          )
          .child(
            actionPill(
              t,
              `att-send-${item.attentionId}`,
              ui.replySending ? "Sending…" : "Send",
              true,
              ui.replySending,
              (cx) => ui.submitReply(item.attentionId, cx),
            ),
          ),
      ),
    )
}

export const attentionSection = (
  t: Theme,
  attention: readonly VibestAttention[],
  issuesById: ReadonlyMap<string, VibestIssue>,
  group: ProjectGroup | undefined,
  ui: InspectorUi,
): Element =>
  v_flex()
    .gap(CARD_STACK_GAP)
    .flex_none()
    .child(
      sectionLabel("Needs attention", t.blocked).child(
        div()
          .px(TAG_INSET_X)
          .rounded(RADIUS_SMALL)
          .bg(`${t.blocked}26`)
          .text_color(t.blocked)
          .child(String(attention.length)),
      ),
    )
    .children(attention.map((item) => attentionCard(t, item, issuesById, group, ui)))

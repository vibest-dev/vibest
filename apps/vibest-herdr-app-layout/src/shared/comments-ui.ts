import { type Comment, commentLocationLabel, isUnsent, type Place, reviewSummaryLabel } from "@vibest/state/comments"
import { h_flex, Textarea, type TextareaState, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { actionPill, chevron, iconPlace } from "./card.ts"
import { button, oneLine, readable } from "./controls.ts"
import type { DiffLines } from "./diff-view.ts"
import { harnessVisual } from "./harness-visual.ts"
import { icon, INLINE_ICON, inlineIconButton } from "./icon-button.ts"
import { describedMenuRow, menuLabel, menuPopover, menuRow } from "./menu.ts"
import type { CommentLineMarks, CommentsUi, PlacedComment } from "./review-controller.ts"
import { BODY, META, monoFont } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import {
  BUTTON_SM_HEIGHT,
  BUTTON_SM_PAD_X,
  CARD_RADIUS,
  CLEAR,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
} from "./tokens.ts"
import { thingTile, TILE_SM } from "./tool-tile.ts"

export type { CommentsUi, PlacedComment }

const LIST_MAX_H = 240
const AGENT_MAX_W = 240
const AGENT_MENU_W = 240
const CHANGED_QUOTE_MAX_H = 100

export const textBox = (t: Theme, state: TextareaState, name: string): Element =>
  div()
    .flex_1()
    .min_w(0)
    .px(12)
    .py(INLINE_GAP_TIGHT)
    .rounded(CARD_RADIUS)
    .border_1()
    .border_color(t.input)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(
      Textarea.new(state)
        .accessibility_label(name)
        .w_full()
        .border_0()
        .bg(CLEAR)
        .text_size(BODY)
        .text_color(t.foreground),
    )

const changedQuote = (t: Theme, comment: Comment, place: Place | null): Element | null => {
  if (place !== null) return null

  const inner =
    comment.anchor.kind === "line" || comment.anchor.kind === "text-lines"
      ? v_flex()
          .w_full()
          .children(
            comment.anchor.marked.split("\n").map((line) =>
              div()
                .w_full()
                .truncate()
                .font_family(monoFont())
                .text_size(META)
                .text_color(t.muted)
                .child(line === "" ? " " : line),
            ),
          )
      : div()
          .w_full()
          .pl(INLINE_GAP)
          .border_l(2)
          .border_color(t.border)
          .whitespace_normal()
          .text_size(META)
          .text_color(t.muted)
          .child(comment.anchor.quote)

  return v_flex().id(`changed-quote-${comment.id}`).w_full().max_h(CHANGED_QUOTE_MAX_H).overflow_y_scroll().child(inner)
}

const commentEditor = (t: Theme, ui: CommentsUi, item: PlacedComment): Element => {
  const about = commentLocationLabel(item.comment, item.place, true)
  const quote = changedQuote(t, item.comment, item.place)

  return v_flex()
    .id("comment-editor")
    .w_full()
    .p(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .bg(t.raised)
    .on_key_down((e, cx) => {
      if (e.key === "escape") {
        cx.stop_propagation()
        ui.cancel(cx)

        return
      }

      if ((e.keystroke === "cmd-c" || e.keystroke === "ctrl-c") && ui.words.value() === "") {
        cx.stop_propagation()
        ui.copy(cx)
      }
    })
    .child(readable("comment-about", about).text_size(META).text_color(t.muted))
    .when(quote !== null, (el) => el.child(quote!))
    .child(
      h_flex()
        .w_full()
        .child(textBox(t, ui.words, "Comment")),
    )
    .child(
      h_flex()
        .w_full()
        .justify_end()
        .gap(INLINE_GAP)
        .child(actionPill(t, "comment-copy", "Copy", ui.copied ? "✓ Copied" : "Copy", false, false, ui.copy))
        .child(actionPill(t, "comment-cancel", "Cancel", "Cancel", false, false, ui.cancel))
        .child(actionPill(t, "comment-keep", "Comment", "Comment", true, false, ui.keep)),
    )
}

const inlineCommentCard = (t: Theme, { comment, place }: PlacedComment): Element => {
  const location = commentLocationLabel(comment, place, false)
  const sent = !isUnsent(comment)
  const quote = changedQuote(t, comment, place)

  const head = h_flex()
    .w_full()
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .child(oneLine(location).flex_1().text_size(META).text_color(t.muted))
    .when(sent, (el) => el.child(readable(`shown-sent-${comment.id}`, "Sent").text_size(META).text_color(t.muted)))

  const body = button(`shown-note-${comment.id}`, comment.text)
    .role("label")
    .tab_stop(false)
    .w_full()
    .min_w(0)
    .text_size(BODY)
    .text_color(t.foreground)
    .child(div().flex_1().min_w(0).whitespace_normal().child(comment.text))

  return v_flex()
    .w_full()
    .p(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .bg(t.raised)
    .child(head)
    .when(quote !== null, (el) => el.child(quote!))
    .child(body)
}

const listedCommentCard = (t: Theme, { comment, place }: PlacedComment, ui: CommentsUi): Element => {
  const location = commentLocationLabel(comment, place, true)
  const sent = !isUnsent(comment)
  const quote = changedQuote(t, comment, place)

  const head = h_flex()
    .w_full()
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .child(oneLine(location).id(`listed-lines-${comment.id}`).flex_1().min_w(0).text_size(META).text_color(t.muted))
    .when(sent, (el) => el.child(readable(`listed-sent-${comment.id}`, "Sent").text_size(META).text_color(t.muted)))
    .child(
      inlineIconButton(t, `listed-edit-${comment.id}`, "square-pen", "Edit", (cx) => ui.edit(comment.id, cx)).tooltip(
        "Edit",
      ),
    )
    .child(
      inlineIconButton(t, `listed-remove-${comment.id}`, "x", "Remove", (cx) => ui.remove(comment.id, cx)).tooltip(
        "Remove",
      ),
    )

  const body = div().w_full().whitespace_normal().text_size(BODY).text_color(t.foreground).child(comment.text)

  return button(`listed-comment-${comment.id}`, `${location}: ${comment.text}`)
    .v_flex()
    .items_stretch()
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => ui.open(comment, cx))
    .w_full()
    .p(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .bg(t.raised)
    .child(head)
    .when(quote !== null, (el) => el.child(quote!))
    .child(body)
}

const agentPicker = (t: Theme, ui: CommentsUi): Element => {
  const parts = ui.agent ? [ui.agent.name, ui.agent.machine].filter(Boolean) : ["Choose an agent"]
  const shown = parts.join(" · ")
  const accessible = `Send to: ${parts.join(", ")}`
  const hasOptions = ui.agentOptions.length > 0

  const trigger = button("comments-agent", accessible)
    .h(BUTTON_SM_HEIGHT)
    .px(BUTTON_SM_PAD_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(CARD_RADIUS)
    .max_w(AGENT_MAX_W)
    .min_w(0)
    .text_size(BODY)
    .text_color(t.muted)
    .when(hasOptions, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => ui.setAgentsOpen(!ui.agentsOpen, cx)),
    )
    .child(div().flex_initial().min_w(0).truncate().child(shown))
    .when(hasOptions, (el) => el.child(svg(icon("chevron-down")).size(INLINE_ICON).flex_none().text_color(t.dim)))

  if (!hasOptions) return trigger

  const items = ui.agentOptions.map((option) => {
    const row = menuRow(t, `agent-${option.key}`, option.name, option.chosen, true)
      .on_click((_e, cx) => {
        ui.setAgentsOpen(false, cx)
        ui.chooseAgent(option.key, cx)
      })
      .child(iconPlace(thingTile(harnessVisual(option.harness, []).icon, TILE_SM)))

    const content =
      option.hint === null
        ? row.child(menuLabel(option.name))
        : row.child(describedMenuRow(t, div().flex_1().min_w(0), option.name, option.hint))

    return content.when(option.chosen, (el) =>
      el.child(iconPlace(svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.foreground))),
    )
  })

  return menuPopover(
    t,
    "comments-agent-popover",
    ui.agentsOpen,
    (open, cx) => ui.setAgentsOpen(open, cx),
    h_flex()
      .min_w(0)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(trigger),
    AGENT_MENU_W,
    items,
    "bottom_right",
  )
}

const list = (t: Theme, ui: CommentsUi): Element =>
  v_flex()
    .id("comments-list")
    .w_full()
    .max_h(LIST_MAX_H)
    .gap(INLINE_GAP_TIGHT)
    .overflow_y_scroll()
    .children(ui.comments.map((item) => listedCommentCard(t, item, ui)))

const bar = (t: Theme, ui: CommentsUi): Element => {
  const comments = ui.comments.map(({ comment }) => comment)
  const label = reviewSummaryLabel(comments)
  const unsent = comments.filter(isUnsent).length
  const disabled = unsent === 0 || ui.writing !== null || ui.sending || ui.agent === null

  return h_flex()
    .w_full()
    .gap(INLINE_GAP)
    .items_center()
    .child(
      button("comments-count", label)
        .flex_none()
        .h(BUTTON_SM_HEIGHT)
        .px(BUTTON_SM_PAD_X)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .rounded(CARD_RADIUS)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => ui.unfold(cx))
        .child(chevron(ui.unfolded).text_color(t.muted))
        .child(div().text_size(BODY).font_medium().child(label)),
    )
    .child(div().flex_1().min_w(0))
    .child(agentPicker(t, ui))
    .child(actionPill(t, "comments-send", "Send", "Send", true, disabled, ui.send))
}

export const diffLinesUi = (
  t: Theme,
  marks: CommentLineMarks,
  press: (index: number, cx: Context) => void,
): DiffLines => ({
  marked: marks.marked,
  notesFor: (index) => (marks.notes.get(index) ?? []).map((item) => inlineCommentCard(t, item)),
  press,
})

export interface SelectionPrompt {
  readonly label: string
  readonly open: (cx: Context) => void
}

export const selectionPromptView = (t: Theme, prompt: SelectionPrompt): Element =>
  h_flex()
    .id("comment-selection")
    .w_full()
    .p(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .bg(t.raised)
    .child(oneLine(prompt.label).id("comment-selection-about").flex_1().min_w(0).text_size(META).text_color(t.muted))
    .child(
      actionPill(t, "comment-start", "Comment", "Comment", true, false, prompt.open)
        .on_mouse_down("left", (_e, cx) => {
          cx.stop_propagation()
          prompt.open(cx)
        })
        .on_key_down((e, cx) => {
          if (e.key !== "enter") return

          cx.stop_propagation()
          prompt.open(cx)
        }),
    )

export const hasComments = (ui: CommentsUi): boolean =>
  (ui.showEditorInBar && ui.writing !== null) || ui.comments.length > 0

export const commentsView = (t: Theme, ui: CommentsUi): Element =>
  v_flex()
    .id("comments-bar")
    .w_full()
    .gap(INLINE_GAP_TIGHT)
    .when(ui.showEditorInBar && ui.writing !== null, (el) => el.child(commentEditor(t, ui, ui.writing!)))
    .when(ui.comments.length > 0 && ui.unfolded, (el) => el.child(list(t, ui)))
    .when(ui.comments.length > 0, (el) => el.child(bar(t, ui)))

import { type Comment, commentCount } from "@vibest/state/comments"
import { h_flex, Textarea, type TextareaState, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { actionPill, chevron } from "../../shared/card.ts"
import { button, oneLine, readable, readableLine } from "../../shared/controls.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CLEAR,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  ROW_HEIGHT,
  CARD_RADIUS,
} from "../../shared/tokens.ts"

const LIST_MAX_H = 160
const NO_AGENT = "No agent works in this folder"

export interface CommentsUi {
  readonly comments: readonly { readonly comment: Comment; readonly label: string }[]
  readonly writing: string | null
  readonly copied: boolean
  readonly words: TextareaState
  readonly unfolded: boolean
  readonly agent: string | null
  readonly sending: boolean
  readonly unfold: (cx: Context) => void
  readonly edit: (comment: Comment, cx: Context) => void
  readonly copy: (cx: Context) => void
  readonly keep: (cx: Context) => void
  readonly cancel: (cx: Context) => void
  readonly send: (cx: Context) => void
}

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

const editor = (t: Theme, ui: CommentsUi, about: string): Element =>
  v_flex()
    .gap(INLINE_GAP_TIGHT)
    .child(readable("comment-about", about).px(CONTROL_INSET_X).text_size(META).text_color(t.muted))
    .child(h_flex().child(textBox(t, ui.words, "Comment")))
    .child(
      h_flex()
        .justify_end()
        .gap(INLINE_GAP)
        .child(actionPill(t, "comment-copy", "Copy", ui.copied ? "✓ Copied" : "Copy", false, false, ui.copy))
        .child(actionPill(t, "comment-cancel", "Cancel", "Cancel", false, false, ui.cancel))
        .child(actionPill(t, "comment-keep", "Comment", "Comment", true, false, ui.keep)),
    )

const list = (t: Theme, ui: CommentsUi): Element =>
  v_flex()
    .id("comments-list")
    .max_h(LIST_MAX_H)
    .overflow_y_scroll()
    .children(
      ui.comments.map(({ comment, label }, index) =>
        button(`comment-${index}`, `${label}: ${comment.text}`)
          .h(ROW_HEIGHT)
          .flex_none()
          .px(CONTROL_INSET_X)
          .gap(INLINE_GAP)
          .items_center()
          .rounded(RADIUS)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => ui.edit(comment, cx))
          .child(oneLine(label).text_size(META).text_color(t.muted))
          .child(oneLine(comment.text).flex_1().text_size(BODY)),
      ),
    )

const bar = (t: Theme, ui: CommentsUi): Element =>
  h_flex()
    .gap(INLINE_GAP)
    .items_center()
    .child(
      button("comments-count", commentCount(ui.comments.length))
        .flex_none()
        .h(ROW_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .rounded(RADIUS)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => ui.unfold(cx))
        .child(chevron(ui.unfolded).text_color(t.muted))
        .child(div().text_size(BODY).font_medium().child(commentCount(ui.comments.length))),
    )
    .child(div().flex_1())
    .child(
      readableLine("comments-agent", ui.agent ?? NO_AGENT)
        .text_size(BODY)
        .text_color(t.muted),
    )
    .child(
      actionPill(t, "comments-send", "Send", "Send", ui.writing === null, ui.sending || ui.agent === null, ui.send),
    )

export const hasComments = (ui: CommentsUi): boolean => ui.writing !== null || ui.comments.length > 0

export const commentsView = (t: Theme, ui: CommentsUi): Element =>
  v_flex()
    .gap(INLINE_GAP_TIGHT)
    .when(ui.writing !== null, (el) => el.child(editor(t, ui, ui.writing!)))
    .when(ui.comments.length > 0 && ui.unfolded, (el) => el.child(list(t, ui)))
    .when(ui.comments.length > 0, (el) => el.child(bar(t, ui)))

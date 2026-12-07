import { h_flex, Input, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { card, sectionLabel } from "../../shared/card.ts"
import type { ProjectGroup } from "../../shared/project-groups.ts"
import { showSession } from "../../shared/session-ui.ts"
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
  ROW_HEIGHT,
  TAG_HEIGHT,
  TAG_INSET_X,
} from "../../shared/tokens.ts"
import type { VibestAttention, VibestIssue } from "../../shared/vibest-source.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { sessionChipInfo } from "./panel-data.ts"
import { chipButton } from "./panel-parts.ts"

const REPLY_INPUT_HEIGHT = 26

const actionPill = (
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

const attentionCard = (
  t: Theme,
  item: VibestAttention,
  issuesById: ReadonlyMap<string, VibestIssue>,
  group: ProjectGroup | undefined,
  ui: InspectorUi,
): Element => {
  const linkedIssue = item.issueId ? (issuesById.get(item.issueId) ?? null) : null
  const linkedSession = item.sessionId ? sessionChipInfo(item.sessionId, group?.sessions ?? []) : null
  const replying = ui.replyingId === item.id

  return card(t, v_flex().id(`attention-${item.id}`).flex_none(), "raised")
    .gap(CARD_PART_GAP)
    .child(div().text_size(TEXT()).text_color(t.foreground).child(item.summary))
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
                `att-ses-${item.id}`,
                linkedSession!.label,
                "terminal",
                linkedSession!.session?.terminal ? () => showSession(linkedSession!.session!, group) : null,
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
          actionPill(t, `att-reply-${item.id}`, replying ? "Cancel" : "Reply", false, ui.replySending, (cx) =>
            ui.toggleReply(item.id, cx),
          ),
        )
        .child(
          actionPill(t, `att-dismiss-${item.id}`, "Dismiss", false, ui.replySending, (cx) =>
            ui.dismissAttention(item.id, cx),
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
              .child(Input.new(ui.replyInput).h_full().text_size(SMALL()).text_color(t.foreground)),
          )
          .child(
            actionPill(t, `att-send-${item.id}`, ui.replySending ? "Sending…" : "Send", true, ui.replySending, (cx) =>
              ui.submitReply(item.id, cx),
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

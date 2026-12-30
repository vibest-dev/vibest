import type { Waiting } from "@vibest/state/asked"
import { oneLine } from "@vibest/state/attention"
import type { FileIssue } from "@vibest/state/panel-file"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import { relativeTime, sessionKey } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, svg } from "gpui-kit"

import { dismissOrResolveButton } from "./ask-detail.ts"
import { button, oneLine as oneLineText } from "./controls.ts"
import { harnessVisual } from "./harness-visual.ts"
import { CHROME_ICON, icon, INLINE_HIT_BOX } from "./icon-button.ts"
import type { HeadingPressTracker } from "./inline-attention-state.ts"
import { plain } from "./selectable-text.ts"
import type { AskContext } from "./shared-asks.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  RADIUS,
  raisedSurface,
} from "./tokens.ts"
import { toolTile } from "./tool-tile.ts"

const WAIT_ROW_H = 32
const LEAD_TILE = 18
const AGE_MIN = 28
const SENDER_MAX_W = 140

const itemId = (item: Waiting): string =>
  "agent" in item ? `${sessionKey(item.agent.session)}-${item.requestId ?? "wait"}` : item.attentionId

const rowLead = (t: Theme, asker: AskContext | null): Element =>
  h_flex()
    .w(LEAD_TILE)
    .h(BODY_LINE_PX)
    .flex_none()
    .items_center()
    .justify_center()
    .child(
      asker !== null
        ? toolTile(harnessVisual(asker.harness, []).icon, LEAD_TILE)
        : svg(icon("attention")).size(CHROME_ICON).flex_none().text_color(t.blocked),
    )

export interface FoldedRowProps {
  readonly item: Waiting
  readonly asker: AskContext | null
  readonly isPage: boolean
  readonly disconnected: boolean
  readonly closed: boolean
  readonly busy: boolean
  readonly hovered: boolean
  readonly now: number
  onHover(hovered: boolean, cx: Context): void
  onToggle(cx: Context): void
  onResolve(item: VibestAttention, cx: Context): void
}

export const foldedAskRow = (t: Theme, props: FoldedRowProps): Element => {
  const { item, asker, isPage, disconnected, closed, busy, hovered, now } = props
  const id = itemId(item)
  const headSummary = oneLine(item.summary)
  const tone = disconnected || closed ? t.muted : t.foreground
  const status = disconnected ? "disconnected" : closed ? "closed elsewhere" : null
  const age = relativeTime(item.updatedAt, now)
  const resolve = closed || "agent" in item ? null : item

  return button(`ask-${id}`, headSummary || "Attention")
    .w_full()
    .h(WAIT_ROW_H)
    .px(CARD_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_hover((over, cx) => props.onHover(over, cx))
    .on_click((_e, cx) => props.onToggle(cx))
    .child(rowLead(t, asker))
    .child(oneLineText(headSummary).flex_1().min_w(0).text_size(BODY).text_color(tone))
    .when(isPage && asker !== null && asker.title !== "", (el) =>
      el.child(
        div()
          .flex_initial()
          .min_w(0)
          .max_w(SENDER_MAX_W)
          .truncate()
          .text_size(META)
          .text_color(t.muted)
          .child(asker!.title),
      ),
    )
    .when(status !== null, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child(status!)))
    .when(resolve !== null && hovered && !busy && !disconnected, (el) =>
      el.child(dismissOrResolveButton(t, resolve!, (cx) => props.onResolve(resolve!, cx))),
    )
    .child(
      h_flex().min_w(AGE_MIN).flex_none().justify_end().child(div().text_size(META).text_color(t.muted).child(age)),
    )
}

export interface UnfoldedCardProps {
  readonly key: string
  readonly item: Waiting
  readonly asker: AskContext | null
  readonly subagent: string | null
  readonly machine: string
  readonly issue: VibestIssue | null
  readonly issueActive: boolean
  readonly issueDisabled: boolean
  readonly disconnected: boolean
  readonly closed: boolean
  readonly busy: boolean
  readonly now: number
  readonly cardFocus: FocusHandle
  readonly headingPress: HeadingPressTracker
  readonly body: Element
  readonly openSession: ((cx: Context) => void) | null
  onToggle(cx: Context): void
  onOpenIssue(ref: FileIssue, cx: Context): void
  onResolve(item: VibestAttention, cx: Context): void
}

export const unfoldedAskCard = (t: Theme, props: UnfoldedCardProps): Element => {
  const {
    key,
    item,
    asker,
    subagent,
    machine,
    issue,
    issueActive,
    issueDisabled,
    disconnected,
    closed,
    busy,
    now,
    cardFocus,
    headingPress,
  } = props

  const id = itemId(item)
  const fullSummary = item.summary
  const headSummary = oneLine(fullSummary)
  const tone = disconnected || closed ? t.muted : t.foreground
  const status = disconnected ? "disconnected" : closed ? "closed elsewhere" : null
  const age = relativeTime(item.updatedAt, now)
  const resolve = closed || "agent" in item ? null : item

  const who = ((): Element | null => {
    if (asker !== null && props.openSession !== null) {
      const label = asker.title || "Open session"

      return button(`attention-open-${id}`, label)
        .min_w(0)
        .max_w_full()
        .text_size(META)
        .font_medium()
        .text_color(t.foreground)
        .cursor_pointer()
        .tooltip("Open session")
        .on_click((_e, cx) => {
          cx.stop_propagation()
          props.openSession!(cx)
        })
        .child(oneLineText(label))
    }

    if (asker !== null && asker.title !== "") {
      return div().min_w(0).max_w_full().truncate().text_size(META).text_color(t.muted).child(asker.title)
    }

    if (props.openSession !== null) {
      return button(`attention-open-${id}`, "Open session")
        .text_size(META)
        .text_color(t.muted)
        .hover((el) => el.text_color(t.foreground))
        .cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation()
          props.openSession!(cx)
        })
        .child("Open session")
    }

    return null
  })()

  const issueLink =
    !("agent" in item) && issue !== null
      ? issueDisabled
        ? div().text_size(META).text_color(t.muted).child(`I-${issue.number}`)
        : button(`attention-issue-${item.attentionId}`, `I-${issue.number}`)
            .selected(issueActive)
            .px(4)
            .rounded(MENU_ITEM_RADIUS)
            .text_size(META)
            .text_color(issueActive ? t.foreground : t.muted)
            .when(issueActive, (el) => el.bg(t.selected))
            .when(!issueActive, (el) => el.hover((s) => s.text_color(t.foreground)))
            .cursor_pointer()
            .tooltip(`I-${issue.number} ${issue.title}`)
            .on_click((_e, cx) => {
              cx.stop_propagation()
              props.onOpenIssue({ issueId: issue.issueId, number: issue.number, environmentId: item.environmentId }, cx)
            })
            .child(`I-${issue.number}`)
      : null

  const resolveButton =
    resolve !== null && !busy && !disconnected
      ? dismissOrResolveButton(t, resolve, (cx) => props.onResolve(resolve, cx))
      : null

  const facts = h_flex()
    .w_full()
    .items_start()
    .gap(INLINE_GAP)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .min_h(resolveButton !== null ? INLINE_HIT_BOX : 0)
        .flex_wrap()
        .items_center()
        .gap(INLINE_GAP)
        .when(who !== null, (el) => el.child(who!))
        .when(subagent !== null && subagent !== "", (el) =>
          el.child(div().text_size(META).text_color(t.muted).child(subagent!)),
        )
        .child(div().text_size(META).text_color(t.muted).child(`on ${machine}`))
        .when(issueLink !== null, (el) => el.child(issueLink!)),
    )
    .when(resolveButton !== null, (el) => el.child(resolveButton!))

  const head = button(`ask-${id}`, headSummary || "Attention")
    .w_full()
    .min_h(HEADING_HEIGHT)
    .px(CARD_PART_GAP)
    .py(CARD_PART_GAP)
    .gap(INLINE_GAP)
    .items_start()
    .rounded(MENU_ITEM_RADIUS)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (e) => {
      headingPress.start(key, e.position.x, e.position.y, e.click_count)
    })
    .on_mouse_move((e) => {
      if (e.pressed_button === "left") headingPress.move(key, e.position.x, e.position.y)
    })
    .on_mouse_up("left", (e) => {
      headingPress.release(key, e.position.x, e.position.y, e.click_count)
    })
    .on_click((e, cx) => {
      if (headingPress.takeFold(key, e.click_count)) props.onToggle(cx)
    })
    .child(rowLead(t, asker))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .whitespace_normal()
        .text_size(BODY)
        .line_height(BODY_LINE)
        .font_medium()
        .text_color(tone)
        .child(
          plain(`attention-summary-${id}`, fullSummary).on_selection_change((selection) => {
            if (selection !== null && selection.text.trim() !== "") headingPress.selected(key)
          }),
        ),
    )
    .child(
      h_flex()
        .flex_none()
        .h(BODY_LINE_PX)
        .items_center()
        .gap(INLINE_GAP_TIGHT)
        .when(status !== null, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child(status!)))
        .child(
          h_flex().min_w(AGE_MIN).flex_none().justify_end().child(div().text_size(META).text_color(t.muted).child(age)),
        ),
    )

  return div()
    .flex_none()
    .w_full()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(
      raisedSurface(t, v_flex().id(`overview-ask-${id}`).flex_none().w_full())
        .track_focus(cardFocus)
        .my(2)
        .child(v_flex().w_full().p(CARD_PART_GAP).child(head))
        .child(div().w_full().h(1).bg(t.border))
        .child(
          v_flex()
            .id(`attention-open-body-${id}`)
            .w_full()
            .p(CARD_INSET_X)
            .gap(INLINE_GAP)
            .child(facts)
            .child(props.body),
        ),
    )
}

import { h_flex, v_flex } from "gpui-base"
import { type Color, div, type Element } from "gpui-kit"

import { card, sectionLabel } from "../../shared/card.ts"
import { showPanelTab } from "../../shared/panel-tabs.ts"
import { groupAgents, type MachineMember } from "../../shared/project-groups.ts"
import { peekSession, type Selected } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  CARD_STACK_GAP,
  INLINE_GAP,
  PANEL_INSET,
  ROW_HEIGHT,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { attentionSection } from "./attention-card.ts"
import type { InspectorUi } from "./inspector-types.ts"
import {
  agentCards,
  type FocusItem,
  focusOf,
  type InspectorTab,
  overviewUnknown,
  type ProjectBundle,
} from "./panel-data.ts"
import { paneText } from "./panel-parts.ts"

const ATTENTION_FAILURES: Readonly<Partial<Record<NonNullable<ProjectBundle["failure"]>, string>>> = {
  reply: "Couldn't send the reply",
  dismiss: "Couldn't dismiss the item",
}

const focusCard = (t: Theme, item: FocusItem, fallback: InspectorTab): Element =>
  card(t, v_flex().id(`focus-${item.id}`).flex_none(), "raised")
    .gap(CARD_PART_GAP)
    .cursor_pointer()
    .hover((el) => el.bg(t.hover))
    .on_click(() => {
      if (item.session === null || !peekSession(item.session)) showPanelTab(fallback)
    })
    .child(div().text_size(TEXT()).text_color(t.foreground).child(item.title))
    .when(item.detail !== "", (el) =>
      el.child(div().truncate().text_size(SMALL()).text_color(t.dim).child(item.detail)),
    )

const focusSection = (
  t: Theme,
  title: string,
  color: Color,
  items: readonly FocusItem[],
  fallback: InspectorTab,
): Element =>
  v_flex()
    .flex_none()
    .gap(CARD_STACK_GAP)
    .child(sectionLabel(title, color))
    .children(items.map((item) => focusCard(t, item, fallback)))

const workingRow = (t: Theme, item: FocusItem): Element =>
  div()
    .px(CARD_INSET_X)
    .child(
      h_flex()
        .id(`focus-working-${item.id}`)
        .h(ROW_HEIGHT)
        .gap(INLINE_GAP)
        .items_center()
        .text_size(TEXT())
        .text_color(t.muted)
        .hover((el) => el.text_color(t.foreground))
        .cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation()

          if (item.session !== null) peekSession(item.session)
        })
        .child(div().flex_1().min_w(0).truncate().child(item.title))
        .when(item.detail !== "", (el) =>
          el.child(div().flex_none().text_size(SMALL()).text_color(t.dim).child(item.detail)),
        ),
    )

export const overviewBody = (
  t: Theme,
  shown: Selected | null,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
): Element => {
  const unknown = overviewUnknown(member, bundle)

  if (unknown !== "") return paneText(t, unknown)

  const group = shown?.group
  const issues = bundle?.issues ?? []
  const attention = bundle?.attention ?? []
  const openAttention = attention.filter((item) => item.resolvedAt === null)
  const attentionIds = new Set(openAttention.map((item) => item.attentionId))
  const issuesById = new Map(issues.map((issue) => [issue.issueId, issue]))
  const cards = agentCards(shown ? groupAgents(shown.group, shown.top) : [], issues, openAttention)
  const focus = focusOf(cards, issues, openAttention)
  const waitingSessions = focus.needsYou.filter((item) => !attentionIds.has(item.id))
  const note = bundle?.failure ? (ATTENTION_FAILURES[bundle.failure] ?? "") : ""

  return v_flex()
    .id("overview")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(SECTION_GAP)
    .overflow_y_scrollbar()
    .child(
      div()
        .text_size(TEXT())
        .font_medium()
        .text_color(focus.needsYou.length > 0 ? t.foreground : t.muted)
        .child(focus.headline),
    )
    .when(note !== "", (el) => el.child(div().text_size(SMALL()).text_color(t.dim).child(note)))
    .when(openAttention.length > 0, (el) => el.child(attentionSection(t, openAttention, issuesById, group, ui)))
    .when(waitingSessions.length > 0, (el) =>
      el.child(focusSection(t, "Waiting for you", t.blocked, waitingSessions, "agents")),
    )
    .when(focus.toReview.length > 0, (el) =>
      el.child(focusSection(t, "Ready to review", t.done, focus.toReview, "issues")),
    )
    .when(focus.working.length > 0, (el) =>
      el.child(
        v_flex()
          .flex_none()
          .child(sectionLabel("Working", t.dim))
          .children(focus.working.map((item) => workingRow(t, item))),
      ),
    )
}

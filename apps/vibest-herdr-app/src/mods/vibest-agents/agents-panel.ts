import type { AgentStatus } from "@vibest/schema/session"
import { h_flex, v_flex } from "gpui-base"
import { div, type Element, image, svg } from "gpui-kit"

import { card, foldRow } from "../../shared/card.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { ICON } from "../../shared/icon-button.ts"
import { showPanelTab } from "../../shared/panel-tabs.ts"
import { groupAgents, type ProjectGroup } from "../../shared/project-groups.ts"
import { peekSession, relativeTime, type Selected, statusLabel } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  CARD_STACK_GAP,
  hoverFill,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS_SMALL,
  TAG_HEIGHT,
  TAG_INSET_X,
} from "../../shared/tokens.ts"
import { shownStatus, STATUS_TONE, type VibestState } from "../../shared/vibest-model.ts"
import type { VibestIssue } from "../../shared/vibest-source.ts"
import type { InspectorUi } from "./inspector-types.ts"
import {
  type AgentCard,
  agentCards,
  environmentNote,
  type ProjectBundle,
  projectOfflineEnvironments,
} from "./panel-data.ts"
import { statusIcon } from "./panel-parts.ts"

const FINISHED = "agents-finished"

const firstBranch = (branch: string): string => {
  const [first = "", ...rest] = branch.split(",").map((b) => b.trim())

  return rest.length > 0 ? `${first} +${rest.length}` : first
}

const statusText = (t: Theme, status: AgentStatus): Element =>
  div().flex_none().text_size(SMALL()).text_color(t[STATUS_TONE[status]]).child(statusLabel(status))

const agentIcon = (t: Theme, harness: string): Element => {
  const visual = harnessVisual(harness, [])

  return visual.tint
    ? svg(visual.icon).size(ICON).flex_none().text_color(t.muted)
    : image(visual.icon).size(ICON).flex_none()
}

const cardAttribute = (t: Theme, text: string): Element =>
  div().flex_initial().min_w(0).truncate().text_size(SMALL()).text_color(t.dim).child(text)

const issueTag = (t: Theme, issue: VibestIssue): Element =>
  h_flex()
    .id(`agent-issue-${issue.issueId}`)
    .flex_none()
    .h(TAG_HEIGHT)
    .px(TAG_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS_SMALL)
    .bg(t.hover)
    .text_size(SMALL())
    .cursor_pointer()
    .hover((el) => el.bg(hoverFill(t)))
    .on_click((_e, cx) => {
      cx.stop_propagation()
      showPanelTab("issues")
    })
    .child(statusIcon(t, issue.status))
    .child(div().text_color(t.muted).child(`I-${issue.number}`))

const agentCard = (
  t: Theme,
  item: AgentCard,
  quiet: boolean,
  now: number,
  group: ProjectGroup | undefined,
): Element => {
  const s = item.session
  const placed = item.issues.length > 0 || s.branch !== "" || item.startedBy !== null || !s.local

  return card(t, v_flex().id(`agent-${s.session.environmentId}-${s.session.sessionId}`).flex_none(), "raised")
    .gap(CARD_PART_GAP)
    .when(s.address !== null, (el) =>
      el
        .hover((s) => s.bg(t.hover))
        .cursor_pointer()
        .on_click(() => peekSession(s)),
    )
    .child(
      h_flex()
        .gap(INLINE_GAP)
        .items_center()
        .child(agentIcon(t, s.session.harness))
        .child(
          div()
            .flex_initial()
            .min_w(0)
            .truncate()
            .text_size(TEXT())
            .font_medium()
            .text_color(quiet ? t.muted : t.foreground)
            .child(s.session.title),
        )
        .when(item.role !== null, (el) => el.child(cardAttribute(t, item.role ?? "")))
        .child(div().flex_1())
        .child(statusText(t, item.asks.length > 0 ? "blocked" : shownStatus(s)))
        .child(div().flex_none().text_size(SMALL()).text_color(t.dim).child(relativeTime(s.session.activeAt, now))),
    )
    .children(item.asks.map((ask) => div().text_size(TEXT()).text_color(t.foreground).child(ask.summary)))
    .when(placed, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .children(item.issues.map((issue) => issueTag(t, issue)))
          .when(s.branch !== "", (row) => row.child(cardAttribute(t, firstBranch(s.branch))))
          .when(item.startedBy !== null, (row) => row.child(cardAttribute(t, `from ${item.startedBy}`)))
          .when(!s.local, (row) =>
            row.child(
              div()
                .flex_none()
                .px(TAG_INSET_X)
                .rounded(RADIUS_SMALL)
                .bg(t.hover)
                .text_size(SMALL())
                .text_color(t.muted)
                .child(
                  group?.members.find((m) => m.environmentId === s.session.environmentId)?.label ??
                    s.session.environmentId,
                ),
            ),
          ),
      ),
    )
}

export const agentsBody = (
  t: Theme,
  shown: Selected | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  const group = shown?.group
  const rows = shown ? groupAgents(shown.group, shown.top) : []
  const cards = agentCards(rows, bundle?.issues ?? [], bundle?.attention ?? [])
  const offline = projectOfflineEnvironments(group, state.environments)
  const folding = cards.active.length > 0 && cards.finished.length > 1
  const finishedShown = !folding || ui.flipped.has(FINISHED)

  return v_flex()
    .id("agents-list")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .overflow_y_scrollbar()
    .when(rows.length === 0, (el) =>
      el.child(
        div()
          .text_size(TEXT())
          .text_color(t.muted)
          .child(group ? "No agents under this conversation." : "No vibest projects yet."),
      ),
    )
    .children(cards.active.map((item) => agentCard(t, item, false, now, group)))
    .when(folding, (el) =>
      el.child(
        foldRow(t, FINISHED, `${cards.finished.length} finished`, finishedShown, (cx) => ui.toggleGroup(FINISHED, cx)),
      ),
    )
    .when(finishedShown, (el) => el.children(cards.finished.map((item) => agentCard(t, item, true, now, group))))
    .children(
      offline.map((m) =>
        div()
          .id(`offline-${m.environmentId}`)
          .px(CARD_INSET_X)
          .text_size(SMALL())
          .text_color(t.dim)
          .truncate()
          .child(environmentNote(m)),
      ),
    )
}

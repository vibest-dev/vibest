import type { AgentStatus } from "@vibest/schema/session"
import { h_flex, v_flex } from "gpui-base"
import { div, type Element, image, svg } from "gpui-kit"

import { card, foldRow } from "../../shared/card.ts"
import { sessionName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { CHROME_ICON } from "../../shared/icon-button.ts"
import { showPanelTab } from "../../shared/panel-tabs.ts"
import { groupAgents, type ProjectGroup } from "../../shared/project-groups.ts"
import { peekSession, relativeTime, type Selected, statusLabel } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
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
import { sessionKey, shownStatus, STATUS_TONE, type VibestState } from "../../shared/vibest-model.ts"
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
  readable("status", statusLabel(status)).flex_none().text_size(META).text_color(t[STATUS_TONE[status]])

const agentIcon = (t: Theme, harness: string): Element => {
  const visual = harnessVisual(harness, [])

  return visual.tint
    ? svg(visual.icon).size(CHROME_ICON).flex_none().text_color(t.muted)
    : image(visual.icon).size(CHROME_ICON).flex_none()
}

const cardAttribute = (t: Theme, text: string): Element =>
  div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.dim).child(text)

const issueTag = (t: Theme, issue: VibestIssue, agent: string): Element =>
  button(`agent-issue-${issue.issueId}`, `Open I-${issue.number} for`, agent)
    .flex_none()
    .h(TAG_HEIGHT)
    .px(TAG_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS_SMALL)
    .bg(t.hover)
    .text_size(META)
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

  const id = `agent-${sessionKey(s.session)}`
  const place = group?.members.find((m) => m.environmentId === s.session.environmentId)?.label
  const name = sessionName(s.session, place)

  return card(t, id, `Open agent ${name}`, s.address ? () => peekSession(s) : null)
    .gap(CARD_PART_GAP)
    .child(
      h_flex()
        .gap(INLINE_GAP)
        .items_center()
        .child(agentIcon(t, s.session.harness))
        .child(
          (s.address ? div().child(s.session.title) : readable("agent-title", s.session.title, name))
            .flex_initial()
            .min_w(0)
            .truncate()
            .text_size(BODY)
            .font_medium()
            .text_color(quiet ? t.muted : t.foreground),
        )
        .when(item.role !== null, (el) => el.child(cardAttribute(t, item.role ?? "")))
        .child(div().flex_1())
        .child(statusText(t, item.asks.length > 0 ? "blocked" : shownStatus(s)))
        .child(div().flex_none().text_size(META).text_color(t.dim).child(relativeTime(s.session.activeAt, now))),
    )
    .children(item.asks.map((ask) => readable(ask.attentionId, ask.summary).text_size(BODY).text_color(t.foreground)))
    .when(placed, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .children(item.issues.map((issue) => issueTag(t, issue, name)))
          .when(s.branch !== "", (row) => row.child(cardAttribute(t, firstBranch(s.branch))))
          .when(item.startedBy !== null, (row) => row.child(cardAttribute(t, `from ${item.startedBy}`)))
          .when(!s.local, (row) =>
            row.child(
              div()
                .flex_none()
                .px(TAG_INSET_X)
                .rounded(RADIUS_SMALL)
                .bg(t.hover)
                .text_size(META)
                .text_color(t.muted)
                .child(place ?? s.session.environmentId),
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
    .role("list")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .overflow_y_scrollbar()
    .when(rows.length === 0, (el) =>
      el.child(
        readable("agents-empty", group ? "No agents under this conversation." : "No vibest projects yet.")
          .text_size(BODY)
          .text_color(t.muted),
      ),
    )
    .children(cards.active.map((item) => agentCard(t, item, false, now, group)))
    .when(folding, (el) =>
      el.child(
        foldRow(t, FINISHED, "Finished", `${cards.finished.length} finished`, finishedShown, (cx) =>
          ui.toggleGroup(FINISHED, cx),
        ),
      ),
    )
    .when(finishedShown, (el) => el.children(cards.finished.map((item) => agentCard(t, item, true, now, group))))
    .children(
      offline.map((m) =>
        div()
          .id(`offline-${m.environmentId}`)
          .px(CARD_INSET_X)
          .text_size(META)
          .text_color(t.dim)
          .truncate()
          .child(environmentNote(m)),
      ),
    )
}

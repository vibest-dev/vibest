import type { AgentStatus } from "@vibest/schema/session"
import { type PanelAgent, projectOfflineEnvironments } from "@vibest/state/panel-data"
import { type VibestIssue, failureLine, firstBranch } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  isBusy,
  relativeTime,
  sessionKey,
  shownStatus,
  statusLabel,
  STATUS_TONE,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { offlineLine } from "../../shared/away-line.ts"
import { card } from "../../shared/card.ts"
import { openAgentRowMenu } from "../../shared/context-menu.ts"
import { sessionName } from "../../shared/control-name.ts"
import { button, readable, readableLine, oneLine } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { showPanelIssue } from "../../shared/panel-tabs.ts"
import { peekSession, type Selected } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { isLight, type Theme } from "../../shared/theme-colors.ts"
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
import { toolTile } from "../../shared/tool-tile.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { statusIcon } from "./panel-parts.ts"

const statusText = (t: Theme, status: AgentStatus): Element =>
  readable("status", statusLabel(status)).flex_none().text_size(META).text_color(t[STATUS_TONE[status]])

const AGENT_TILE = 20
const TAG_ICON = 12

const agentIcon = (harness: string): Element => toolTile(harnessVisual(harness, []).icon, AGENT_TILE)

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
      showPanelIssue(issue.issueId)
    })
    .child(statusIcon(t, issue.status, TAG_ICON))
    .child(`I-${issue.number}`)

const agentCard = (
  t: Theme,
  item: PanelAgent,
  now: number,
  group: ProjectGroup | undefined,
  ui: InspectorUi,
): Element => {
  const s = item.session
  const placed = item.issues.length > 0 || s.branch !== "" || item.folded || !s.local
  const why = failureLine(s)

  const id = `agent-${sessionKey(s.session)}`
  const place = group?.members.find((m) => m.environmentId === s.session.environmentId)?.label
  const name = sessionName(s.session, place)

  return card(t, id, `Open agent ${name}`, s.address ? () => peekSession(s) : null, isLight(t) ? t.foreground : t.muted)
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation()
      openAgentRowMenu(s)
    })
    .ml(item.depth * 16)
    .text_color(t.muted)
    .when(s.away === true, (el) => el.opacity(0.6))
    .gap(CARD_PART_GAP)
    .child(
      h_flex()
        .gap(INLINE_GAP)
        .items_center()
        .when(item.under > 0, (el) =>
          el.child(
            iconButton(
              t,
              id + "-fold",
              item.folded ? "chevron-right" : "chevron-down",
              item.folded ? "Show the agents under it" : "Hide the agents under it",
              (cx) => ui.toggleGroup(sessionKey(s.session), cx),
            ),
          ),
        )
        .child(agentIcon(s.session.harness))
        .child(
          (s.address ? oneLine(s.session.title) : readableLine("agent-title", s.session.title, name))
            .flex_initial()
            .min_w(0)
            .text_size(BODY)
            .font_medium()
            .text_color(isBusy(shownStatus(s)) ? t.foreground : t.muted),
        )
        .when(item.pinned, (el) => el.child(cardAttribute(t, "Pinned").flex_none()))
        .when(item.role !== null, (el) => el.child(cardAttribute(t, item.role ?? "").flex_none()))
        .child(div().flex_1())
        .when(!s.away, (el) => el.child(statusText(t, shownStatus(s))))
        .child(div().flex_none().text_size(META).text_color(t.dim).child(relativeTime(s.session.activeAt, now))),
    )
    .when(why !== null, (el) => el.child(cardAttribute(t, why!)))
    .when(placed, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .when(item.folded, (row) =>
            row.child(cardAttribute(t, item.under === 1 ? "1 agent" : item.under + " agents")),
          )
          .when(item.folded && item.waiting > 0, (row) =>
            row.child(
              div()
                .text_size(META)
                .text_color(t.blocked)
                .child(item.waiting === 1 ? "1 needs you" : item.waiting + " need you"),
            ),
          )
          .children(item.issues.map((issue) => issueTag(t, issue, name)))
          .when(s.branch !== "", (row) => row.child(cardAttribute(t, firstBranch(s.branch))))
          .when(!s.local, (row) =>
            row.child(
              div()
                .flex_none()
                .px(TAG_INSET_X)
                .rounded(RADIUS_SMALL)
                .bg(t.hover)
                .text_size(META)
                .child(place ?? s.session.environmentId),
            ),
          ),
      ),
    )
}

export const agentsBody = (
  t: Theme,
  shown: Selected | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  const group = shown?.group
  const cards = ui.agents
  const offline = projectOfflineEnvironments(group, state.environments)

  return v_flex()
    .id("agents-list")
    .role("list")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .overflow_y_scrollbar()
    .when(cards.length === 0, (el) =>
      el.child(
        readable(
          "agents-empty",
          group ? "Ask your agent to start others. They appear here." : "No vibest projects yet.",
        )
          .text_size(BODY)
          .text_color(t.muted),
      ),
    )
    .children(cards.map((item) => agentCard(t, item, now, group, ui)))
    .children(
      offline.map((m) =>
        div()
          .id(`offline-${m.environmentId}`)
          .px(CARD_INSET_X)
          .text_size(META)
          .text_color(t.dim)
          .truncate()
          .child(offlineLine(state.environments, m)),
      ),
    )
}

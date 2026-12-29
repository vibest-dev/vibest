import type { AgentStatus } from "@vibest/schema/session"
import { lastSpoke } from "@vibest/state/earlier"
import { agentLine, type PanelAgent, projectOfflineEnvironments } from "@vibest/state/panel-data"
import { type VibestIssue, failureLine, firstBranch } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  isBusy,
  relativeTime,
  sessionKey,
  shownStatus,
  statusLabel,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { div, type Element, svg } from "gpui-kit"

import { offlineLine } from "../../shared/away-line.ts"
import { actionPill, card, chevron, countedLabel, emptyState, iconPlace } from "../../shared/card.ts"
import { openAgentRowMenu } from "../../shared/context-menu.ts"
import { sessionName } from "../../shared/control-name.ts"
import { button, oneLine, readable, readableLine } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { icon, inlineIconButton } from "../../shared/icon-button.ts"
import { CARD_BORDER } from "../../shared/metrics.ts"
import { showPanelIssue } from "../../shared/panel-tabs.ts"
import { peekSession, type Selected } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { agentStatusColor, isLight, type Theme, tintBg } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  CARD_STACK_GAP,
  HEADING_HEIGHT,
  hoverFill,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  PANEL_INSET,
  RADIUS,
  TAG_HEIGHT,
  TAG_INSET_X,
} from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import type { InspectorUi, ListedSession } from "./inspector-types.ts"
import { noProject, statusIcon } from "./panel-parts.ts"

const statusText = (t: Theme, status: AgentStatus): Element =>
  readable("status", statusLabel(status)).flex_none().text_size(META).text_color(agentStatusColor(t, status))

const AGENT_TILE = 18
const TAG_ICON = 12
const DEPTH_INSET = 16
const LETTER_WIDTH = META * 0.6
const ISSUE_PREFIX_WIDTH = LETTER_WIDTH

const written = (words: string): number => words.length * LETTER_WIDTH
const tagWidth = (words: string): number => written(words) + TAG_INSET_X * 2

const agentIcon = (harness: string): Element => toolTile(harnessVisual(harness, []).icon, AGENT_TILE)

const cardAttribute = (t: Theme, text: string): Element =>
  div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.muted).child(text)

const issueTag = (t: Theme, issue: VibestIssue, agent: string): Element =>
  button(`agent-issue-${issue.issueId}`, `Open I-${issue.number} for`, agent)
    .flex_none()
    .h(TAG_HEIGHT)
    .px(TAG_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(MENU_ITEM_RADIUS)
    .bg(tintBg(t, t.muted))
    .text_size(META)
    .font_medium()
    .text_color(t.muted)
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
  const branch = firstBranch(s.branch)
  const under = item.under === 1 ? "1 agent" : item.under + " agents"
  const waiting = item.waiting === 1 ? "1 needs you" : item.waiting + " need you"

  const id = `agent-${sessionKey(s.session)}`
  const place = group?.members.find((m) => m.environmentId === s.session.environmentId)?.label
  const name = sessionName(s.session, place)
  const machine = place ?? s.session.environmentId

  const beside = [
    item.folded ? written(under) : 0,
    item.folded && item.waiting > 0 ? written(waiting) : 0,
    s.local ? 0 : tagWidth(machine),
  ].reduce((sum, width) => sum + (width > 0 ? width + INLINE_GAP : 0), 0)

  const inside = ui.width - 2 * (PANEL_INSET + CARD_BORDER + CARD_INSET_X) - item.depth * DEPTH_INSET

  const line = agentLine(
    ui.width === 0 ? Infinity : inside - beside,
    INLINE_GAP,
    item.issues.map((issue) => tagWidth(String(issue.number)) + ISSUE_PREFIX_WIDTH + TAG_ICON + INLINE_GAP_TIGHT),
    written(`+${item.issues.length}`),
    written(branch),
  )

  const more = item.issues.length - line.issues

  return card(t, id, `Open agent ${name}`, s.address ? () => peekSession(s) : null, isLight(t) ? t.foreground : t.muted)
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation()
      openAgentRowMenu(s, group, ui.changesTargetOf(s))
    })
    .ml(item.depth * DEPTH_INSET)
    .text_color(t.muted)
    .when(s.away === true, (el) => el.opacity(0.6))
    .gap(CARD_PART_GAP)
    .child(
      h_flex()
        .gap(INLINE_GAP)
        .items_center()
        .child(agentIcon(s.session.harness))
        .child(
          (s.address ? oneLine(s.session.title).id(`${id}-title`) : readableLine(`${id}-title`, s.session.title, name))
            .flex_initial()
            .min_w(0)
            .text_size(BODY)
            .text_color(isBusy(shownStatus(s)) ? t.foreground : t.muted)
            .tooltip(s.session.title),
        )
        .when(item.under > 0, (el) =>
          el.child(
            inlineIconButton(
              t,
              id + "-fold",
              item.folded ? "chevron-right" : "chevron-down",
              item.folded ? "Show the agents under it" : "Hide the agents under it",
              (cx) => ui.toggleGroup(sessionKey(s.session), cx),
            ).size(18),
          ),
        )
        .when(item.pinned, (el) =>
          el.child(svg(icon("pin")).size(TAG_ICON).flex_none().text_color(t.muted).tooltip("Pinned")),
        )
        .when(item.role !== null, (el) => el.child(cardAttribute(t, item.role ?? "").flex_none()))
        .child(div().flex_1())
        .when(!s.away, (el) => el.child(statusText(t, shownStatus(s))))
        .child(div().flex_none().text_size(META).text_color(t.muted).child(relativeTime(s.session.activeAt, now))),
    )
    .when(why !== null, (el) =>
      el.child(
        div().id(`${id}-failure`).min_w(0).truncate().text_size(META).text_color(t.muted).tooltip(why!).child(why!),
      ),
    )
    .when(placed, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .when(item.folded, (row) => row.child(cardAttribute(t, under).flex_none()))
          .when(item.folded && item.waiting > 0, (row) =>
            row.child(div().flex_none().text_size(META).text_color(t.blocked).child(waiting)),
          )
          .children(item.issues.slice(0, line.issues).map((issue) => issueTag(t, issue, name)))
          .when(more > 0, (row) => row.child(cardAttribute(t, `+${more}`).flex_none()))
          .when(line.branch, (row) => row.child(cardAttribute(t, branch).id(`${id}-branch`).tooltip(branch)))
          .when(!s.local, (row) =>
            row.child(
              h_flex()
                .flex_initial()
                .min_w(0)
                .h(TAG_HEIGHT)
                .items_center()
                .when(line.branch, (el) => el.flex_none())
                .px(TAG_INSET_X)
                .rounded(MENU_ITEM_RADIUS)
                .bg(tintBg(t, t.muted))
                .text_size(META)
                .font_medium()
                .text_color(t.muted)
                .child(div().min_w(0).truncate().child(machine)),
            ),
          ),
      ),
    )
}

const earlierCard = (
  t: Theme,
  session: ListedSession,
  now: number,
  state: VibestState,
  group: ProjectGroup | undefined,
  ui: InspectorUi,
): Element => {
  const id = `agent-${sessionKey(session)}`
  const place = group?.members.find((m) => m.environmentId === session.environmentId)?.label
  const title = session.title || session.sessionId
  const name = sessionName(session, place)
  const local = session.environmentId === state.localEnvironmentId
  const machine = place ?? session.environmentId

  return card(t, id, `Open agent ${name}`, () => ui.openEarlier(session), isLight(t) ? t.foreground : t.muted)
    .text_color(t.muted)
    .gap(CARD_PART_GAP)
    .child(
      h_flex()
        .gap(INLINE_GAP)
        .items_center()
        .child(agentIcon(session.harness))
        .child(
          oneLine(title).id(`${id}-title`).flex_initial().min_w(0).text_size(BODY).text_color(t.muted).tooltip(title),
        )
        .child(div().flex_1())
        .child(readable("status", "Ended").flex_none().text_size(META).text_color(t.unknown))
        .child(
          div()
            .flex_none()
            .text_size(META)
            .text_color(t.muted)
            .child(relativeTime(lastSpoke(session), now)),
        ),
    )
    .when(!local, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP)
          .items_center()
          .child(
            h_flex()
              .flex_initial()
              .min_w(0)
              .h(TAG_HEIGHT)
              .items_center()
              .px(TAG_INSET_X)
              .rounded(MENU_ITEM_RADIUS)
              .bg(tintBg(t, t.muted))
              .text_size(META)
              .font_medium()
              .text_color(t.muted)
              .child(div().min_w(0).truncate().child(machine)),
          ),
      ),
    )
}

const earlierSection = (
  t: Theme,
  state: VibestState,
  now: number,
  group: ProjectGroup | undefined,
  ui: InspectorUi,
): Element => {
  const open = ui.earlierShown > 0
  const shown = open ? ui.earlier.slice(0, ui.earlierShown) : []
  const more = open && ui.earlier.length > ui.earlierShown

  const heading = button("agents-earlier", `Earlier ${ui.earlier.length}`)
    .w_full()
    .h(HEADING_HEIGHT)
    .px(CARD_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => ui.toggleEarlier(cx))
    .child(iconPlace(chevron(open).text_color(t.muted)))
    .child(countedLabel(t, "Earlier", String(ui.earlier.length)))

  if (!open) return heading

  return v_flex()
    .w_full()
    .gap(CARD_STACK_GAP)
    .child(heading)
    .children(shown.map((session) => earlierCard(t, session, now, state, group, ui)))
    .when(more, (el) =>
      el.child(
        h_flex().child(
          actionPill(t, "agents-more", "Show more", "Show more", false, false, (cx) => ui.moreEarlier(cx)),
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

  if (!group) return noProject(t)

  const cards = ui.agents
  const offline = projectOfflineEnvironments(group, state.environments)

  if (cards.length === 0 && ui.earlier.length === 0 && offline.length === 0) {
    const [title, about] = shown?.top
      ? ["No agents yet", "Agents that this conversation starts show up here."]
      : ["No conversation open", "Open a conversation to see its agents."]

    return emptyState(t, "agents-empty", title, about)
  }

  return v_flex()
    .id("agents-list")
    .role("list")
    .flex_1()
    .min_h(0)
    .px(PANEL_INSET)
    .pb(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .overflow_y_scrollbar()
    .when(cards.length === 0 && ui.earlier.length === 0, (el) => {
      const [title, about] = shown?.top
        ? ["No agents yet", "Agents that this conversation starts show up here."]
        : ["No conversation open", "Open a conversation to see its agents."]

      return el.child(emptyState(t, "agents-empty", title, about))
    })
    .children(cards.map((item) => agentCard(t, item, now, group, ui)))
    .when(ui.earlier.length > 0, (el) => el.child(earlierSection(t, state, now, group, ui)))
    .children(
      offline.map((m) =>
        div()
          .id(`offline-${m.environmentId}`)
          .px(CARD_INSET_X)
          .text_size(BODY)
          .text_color(t.muted)
          .truncate()
          .child(offlineLine(state.environments, m)),
      ),
    )
}

import type { ChangeTotals } from "@vibest/state/branch"
import { PULL_LABELS } from "@vibest/state/github-pull"
import { type IssuePull, issuePulls, pullStateOf } from "@vibest/state/issues"
import { fileName } from "@vibest/state/panel-file"
import type { VibestIssue } from "@vibest/state/project-focus"
import type { PullRow } from "@vibest/state/pulls"
import {
  agentPull,
  type ReadyAgent,
  type ReadyChild,
  type ReadyToReview,
  type ReviewDocument,
} from "@vibest/state/review"
import { relativeTime, sessionKey, type VibestSession } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { chevron, sectionLabel } from "../../shared/card.ts"
import { lineCounts } from "../../shared/changed-file.ts"
import { button } from "../../shared/controls.ts"
import { fileGlyph } from "../../shared/file-badge.ts"
import type { ReviewWorkSummary } from "../../shared/git-read.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { CHROME_ICON, icon, INLINE_HIT_BOX, INLINE_ICON, inlineIconButton } from "../../shared/icon-button.ts"
import { PULL_ICONS } from "../../shared/panel-icons.ts"
import { showPanelPull } from "../../shared/panel-tabs.ts"
import { peekSession } from "../../shared/session-ui.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META } from "../../shared/text-size.ts"
import { pullToneColor, type Theme } from "../../shared/theme-colors.ts"
import {
  CARD_PART_GAP,
  CARD_STACK_GAP,
  hoverFill,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  HEADING_HEIGHT,
  MENU_ITEM_RADIUS,
} from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import { statusIcon } from "./panel-parts.ts"

const LEAD_TILE = 18

export interface ReadyUi {
  readonly ready: ReadyToReview
  readonly knownPulls: readonly PullRow[]
  readonly pullMachine: string | null | undefined
  readonly now: number
  readonly hovered: string | null
  readonly unfolded: ReadonlySet<string>
  workOf(session: VibestSession): ReviewWorkSummary | null
  hasChanges(session: VibestSession): boolean
  openChanges(session: VibestSession): void
  hover(key: string | null, cx: Context): void
  toggleHelpers(key: string, cx: Context): void
  dismiss(sessions: readonly VibestSession[], cx: Context): void
  openIssue(issue: VibestIssue): void
  openArtifact(rel: string): void
}

const many = (count: number, singular: string): string => (count === 1 ? `1 ${singular}` : `${count} ${singular}s`)

const part = (t: Theme, id: string, label: string) =>
  button(id, label)
    .h(INLINE_HIT_BOX)
    .px(6)
    .rounded(MENU_ITEM_RADIUS)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .text_size(META)
    .text_color(t.muted)
    .cursor_pointer()
    .hover((el) => el.bg(hoverFill(t)).text_color(t.foreground))

const pullMark = (t: Theme, pull: IssuePull): Element => {
  const state = pullStateOf(pull)
  const name = state ? PULL_ICONS[state] : "pull-request"
  const color = state ? pullToneColor(t, state) : t.muted

  return svg(icon(name)).size(INLINE_ICON).flex_none().text_color(color)
}

const changesPart = (t: Theme, id: string, session: VibestSession, totals: ChangeTotals, ui: ReadyUi): Element => {
  const label = many(totals.files, "file")

  return lineCounts(
    t,
    part(t, id, label)
      .on_click((_e, cx) => {
        cx.stop_propagation()
        ui.openChanges(session)
      })
      .child(label),
    totals.add,
    totals.del,
  )
}

const pullPart = (t: Theme, id: string, pull: IssuePull, pullMachine: string | null | undefined): Element => {
  const state = pullStateOf(pull)
  const label = state ? `#${pull.number} ${PULL_LABELS[state]}` : `#${pull.number}`
  const title = pull.known?.title ?? pull.url

  return part(t, id, label)
    .tooltip(title)
    .on_click((_e, cx) => {
      cx.stop_propagation()

      if (pullMachine !== undefined) showPanelPull(pull.url, pullMachine)
      else cx.open_url(pull.url)
    })
    .child(pullMark(t, pull))
    .child(label)
}

const docPart = (t: Theme, id: string, doc: ReviewDocument, ui: ReadyUi): Element => {
  const name = fileName(doc.path)

  return part(t, id, name)
    .tooltip(doc.path)
    .on_click((_e, cx) => {
      cx.stop_propagation()
      ui.openArtifact(doc.path)
    })
    .child(fileGlyph(t, doc.path))
    .child(name)
}

const issuePart = (t: Theme, id: string, issue: VibestIssue, withIcon: boolean, ui: ReadyUi): Element => {
  const name = `I-${issue.number}`

  return part(t, id, name)
    .tooltip(issue.title)
    .on_click((_e, cx) => {
      cx.stop_propagation()
      ui.openIssue(issue)
    })
    .when(withIcon, (el) => el.child(statusIcon(t, issue.status, INLINE_ICON)))
    .child(name)
}

const childRow = (t: Theme, child: ReadyChild, ui: ReadyUi): Element => {
  const s = child.session
  const key = sessionKey(s.session)
  const totals = ui.hasChanges(s) ? ui.workOf(s)?.totals : undefined
  const files = totals && totals.files > 0 ? totals : null
  const label = s.session.title || "Agent"

  const base =
    s.address !== null
      ? button(`ready-kid-${key}`, label)
          .cursor_pointer()
          .on_click((_e, cx) => {
            cx.stop_propagation()
            peekSession(s)
          })
      : h_flex().id(`ready-kid-${key}`)

  return base
    .w_full()
    .h(HEADING_HEIGHT)
    .px(6)
    .rounded(MENU_ITEM_RADIUS)
    .gap(INLINE_GAP)
    .items_center()
    .hover((el) => el.bg(hoverFill(t)))
    .child(toolTile(harnessVisual(s.session.harness, []).icon, CHROME_ICON))
    .child(
      div()
        .when(child.reply === null, (el) => el.flex_1())
        .min_w(0)
        .truncate()
        .text_size(BODY)
        .text_color(t.foreground)
        .child(label),
    )
    .when(child.reply !== null, (el) =>
      el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child(child.reply!)),
    )
    .when(files !== null, (el) =>
      el.child(
        lineCounts(
          t,
          h_flex()
            .flex_none()
            .items_center()
            .gap(INLINE_GAP_TIGHT)
            .child(div().text_size(META).text_color(t.muted).child(many(files!.files, "file"))),
          files!.add,
          files!.del,
        ),
      ),
    )
}

const agentRow = (t: Theme, agent: ReadyAgent, ui: ReadyUi): Element => {
  const s = agent.session
  const key = sessionKey(s.session)
  const group: readonly VibestSession[] = [s, ...agent.children.map((child) => child.session)]
  const title = s.session.title || "Agent"
  const age = relativeTime(s.session.activeAt, ui.now)

  const lead = h_flex()
    .w(LEAD_TILE)
    .h(BODY_LINE_PX)
    .flex_none()
    .items_center()
    .justify_center()
    .child(toolTile(harnessVisual(s.session.harness, []).icon, LEAD_TILE))

  const head = h_flex()
    .w_full()
    .h(BODY_LINE_PX)
    .items_center()
    .gap(6)
    .child(div().min_w(0).truncate().text_size(BODY).font_medium().text_color(t.foreground).child(title))
    .child(div().flex_none().text_size(META).text_color(t.muted).child(age))

  const wordsBox =
    s.address !== null
      ? button(`ready-open-${key}`, title)
          .flex_col()
          .items_stretch()
          .cursor_pointer()
          .on_click((_e, cx) => {
            ui.dismiss(group, cx)
            peekSession(s)
          })
      : v_flex().id(`ready-open-${key}`)

  const words = wordsBox
    .w_full()
    .pl(6)
    .pr(INLINE_HIT_BOX + INLINE_GAP)
    .rounded(MENU_ITEM_RADIUS)
    .child(head)
    .when(agent.reply !== null, (el) =>
      el.child(
        div()
          .w_full()
          .whitespace_normal()
          .text_size(BODY)
          .line_height(BODY_LINE)
          .text_color(t.foreground)
          .child(agent.reply!),
      ),
    )

  const work = ui.workOf(s)
  const parts: Element[] = []

  if (ui.hasChanges(s) && work && work.totals.files > 0) {
    parts.push(changesPart(t, `ready-changes-${key}`, s, work.totals, ui))
  }

  const pull = agentPull(s.branch, work?.branch, work?.base, agent.issues, ui.knownPulls)

  if (pull !== null) parts.push(pullPart(t, `ready-pull-${key}`, pull, ui.pullMachine))

  for (const doc of agent.documents) {
    parts.push(docPart(t, `ready-doc-${key}-${doc.path}`, doc, ui))
  }

  for (const issue of agent.issues) {
    parts.push(issuePart(t, `ready-issue-${key}-${issue.issueId}`, issue, true, ui))
  }

  const isOpen = ui.unfolded.has(key)

  if (agent.children.length > 0) {
    const label = many(agent.children.length, "agent")
    parts.push(
      part(t, `ready-agents-${key}`, label)
        .on_click((_e, cx) => {
          cx.stop_propagation()
          ui.toggleHelpers(key, cx)
        })
        .child(chevron(isOpen).text_color(t.muted))
        .child(label),
    )
  }

  const body = v_flex()
    .flex_1()
    .min_w(0)
    .child(words)
    .when(parts.length > 0, (el) =>
      el.child(h_flex().w_full().flex_wrap().gap(INLINE_GAP_TIGHT).pt(INLINE_GAP_TIGHT).children(parts)),
    )
    .when(isOpen && agent.children.length > 0, (el) =>
      el.child(
        v_flex()
          .id(`ready-kids-${key}`)
          .w_full()
          .pt(2)
          .children(agent.children.map((child) => childRow(t, child, ui))),
      ),
    )

  return h_flex()
    .id(`ready-agent-${key}`)
    .relative()
    .w_full()
    .items_start()
    .gap(2)
    .p(INLINE_GAP)
    .rounded(RADIUS)
    .hover((el) => el.bg(t.hover))
    .on_hover((over, cx) => ui.hover(over ? key : ui.hovered === key ? null : ui.hovered, cx))
    .child(lead)
    .child(body)
    .when(ui.hovered === key, (el) =>
      el.child(
        div()
          .absolute()
          .top(CARD_PART_GAP)
          .right(6)
          .child(
            inlineIconButton(t, `ready-seen-${key}`, "check", "Mark as seen", (cx) => ui.dismiss(group, cx)).tooltip(
              "Mark as seen",
            ),
          ),
      ),
    )
}

const issueRow = (t: Theme, issue: VibestIssue, ui: ReadyUi): Element => {
  const title = issue.title || `I-${issue.number}`

  const lead = h_flex()
    .w(LEAD_TILE)
    .h(BODY_LINE_PX)
    .flex_none()
    .items_center()
    .justify_center()
    .child(statusIcon(t, issue.status, CHROME_ICON))

  const parts: Element[] = [
    issuePart(t, `ready-issue-number-${issue.issueId}`, issue, false, ui),
    ...issuePulls(issue, ui.knownPulls).map((pull) =>
      pullPart(t, `ready-issue-pull-${issue.issueId}-${pull.number}`, pull, ui.pullMachine),
    ),
  ]

  const body = v_flex()
    .flex_1()
    .min_w(0)
    .child(
      button(`ready-issue-open-${issue.issueId}`, title)
        .flex_col()
        .items_stretch()
        .w_full()
        .pl(6)
        .rounded(MENU_ITEM_RADIUS)
        .cursor_pointer()
        .on_click(() => ui.openIssue(issue))
        .child(
          div()
            .w_full()
            .whitespace_normal()
            .text_size(BODY)
            .line_height(BODY_LINE)
            .text_color(t.foreground)
            .child(title),
        ),
    )
    .child(h_flex().w_full().flex_wrap().gap(INLINE_GAP_TIGHT).pt(INLINE_GAP_TIGHT).children(parts))

  return h_flex()
    .id(`ready-issue-row-${issue.issueId}`)
    .w_full()
    .items_start()
    .gap(2)
    .p(INLINE_GAP)
    .rounded(RADIUS)
    .hover((el) => el.bg(t.hover))
    .child(lead)
    .child(body)
}

export const readySection = (t: Theme, ui: ReadyUi): Element | null => {
  const { agents, issues } = ui.ready

  if (agents.length === 0 && issues.length === 0) return null

  return v_flex()
    .id("overview-to-review")
    .flex_none()
    .w_full()
    .gap(CARD_STACK_GAP)
    .child(sectionLabel("Ready to review", t.done))
    .children(agents.map((agent) => agentRow(t, agent, ui)))
    .children(issues.map((issue) => issueRow(t, issue, ui)))
}

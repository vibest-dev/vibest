import { PULL_LABELS, pullColor } from "@vibest/state/github-pull"
import { type EndedAgent, type IssueFile, type IssueParts, type IssuePull, pullStateOf } from "@vibest/state/issues"
import { fullDate } from "@vibest/state/library"
import { ISSUES_NOT_LOADED } from "@vibest/state/panel-data"
import { fileName, type FileIssue } from "@vibest/state/panel-file"
import type { VibestIssue } from "@vibest/state/project-focus"
import {
  failureOf,
  relativeTime,
  sessionKey,
  shownStatus,
  STATUS_TONE,
  statusLabel,
  type VibestSession,
} from "@vibest/state/vibest-model"
import { h_flex, Input, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import { backButton, listToggleButton, type PageEdge } from "../../shared/beside.ts"
import { actionPill, chevron } from "../../shared/card.ts"
import { button, readable } from "../../shared/controls.ts"
import { fileGlyph } from "../../shared/file-badge.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { PULL_ICONS } from "../../shared/panel-icons.ts"
import { showPanelPull } from "../../shared/panel-tabs.ts"
import { peekSession } from "../../shared/session-ui.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META, TITLE } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_Y,
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
  ROW_HEIGHT,
  SECTION_GAP,
  TOOLBAR_HEIGHT,
} from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import { issueStatusBadge, startAgent } from "./issue-menu.ts"
import type { IssueState } from "./issue-state.ts"
import { paneText } from "./panel-parts.ts"

const LEAD_TILE = 18
const READ_MAX = 760
const AGE_MIN = 32

export interface IssuePageUi {
  readonly ref: FileIssue
  readonly issue: VibestIssue | null
  readonly loading: boolean
  readonly loadFailed: boolean
  readonly state: IssueState
  readonly parts: IssueParts
  readonly edge: PageEdge | null
  readonly endedOpen: boolean
  readonly pullMachine: string | null | undefined
  readonly now: number
  toggleEnded(cx: Context): void
  openArtifact(rel: string): void
}

const place = (sign: Element): Element =>
  h_flex().w(LEAD_TILE).h(BODY_LINE_PX).flex_none().items_center().justify_center().child(sign)

const section = (t: Theme, one: string, more: string | null, rows: readonly Element[]): Element | null => {
  if (rows.length === 0) return null
  const plural = more !== null && rows.length > 1
  const label = plural ? more : one

  return v_flex()
    .w_full()
    .child(
      h_flex()
        .h(ROW_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .child(div().text_size(META).font_medium().text_color(t.muted).child(label))
        .when(plural, (el) => el.child(div().text_size(META).text_color(t.muted).child(String(rows.length)))),
    )
    .children(rows)
}

const lineRow = (
  t: Theme,
  id: string,
  sign: Element,
  words: string,
  below: string | null,
  tone: Color,
  trailing: Element | null,
  onClick: ((cx: Context) => void) | null,
): Element => {
  const base =
    onClick !== null
      ? button(id, words)
          .cursor_pointer()
          .hover((el) => el.bg(t.hover))
          .on_click((_e, cx) => onClick(cx))
      : h_flex().id(id)

  return base
    .w_full()
    .px(CONTROL_INSET_X)
    .py(INLINE_GAP_TIGHT)
    .gap(INLINE_GAP)
    .items_start()
    .rounded(RADIUS)
    .child(place(sign))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .child(div().w_full().whitespace_normal().text_size(BODY).line_height(BODY_LINE).text_color(tone).child(words))
        .when(below !== null && below !== "", (el) =>
          el.child(div().w_full().whitespace_normal().text_size(META).text_color(t.muted).child(below!)),
        ),
    )
    .when(trailing !== null, (el) => el.child(trailing!))
}

const trailingState = (t: Theme, word: Element | null, at: number | null, now: number): Element =>
  h_flex()
    .flex_none()
    .h(BODY_LINE_PX)
    .items_center()
    .gap(INLINE_GAP_TIGHT)
    .when(word !== null, (el) => el.child(word!))
    .when(at !== null, (el) =>
      el.child(div().min_w(AGE_MIN).text_right().text_size(META).text_color(t.muted).child(relativeTime(at, now))),
    )

const liveAgentRow = (t: Theme, s: VibestSession, now: number): Element => {
  const status = shownStatus(s)
  const label = statusLabel(status)
  const why = failureOf(s.session)

  const word = div()
    .flex_none()
    .text_size(META)
    .text_color(status === "idle" ? t.muted : t[STATUS_TONE[status]])
    .child(label)

  return lineRow(
    t,
    `issue-agent-${sessionKey(s.session)}`,
    toolTile(harnessVisual(s.session.harness, []).icon, LEAD_TILE),
    s.session.title || s.session.sessionId,
    why,
    t.foreground,
    trailingState(t, word, s.session.activeAt, now),
    s.address !== null ? () => peekSession(s) : null,
  )
}

const endedAgentRow = (t: Theme, agent: EndedAgent, now: number): Element => {
  const word =
    agent.activeAt !== null
      ? div()
          .flex_none()
          .text_size(META)
          .text_color(t.muted)
          .child(agent.isArchived ? "Archived" : "Stopped")
      : null

  const sign = agent.harness
    ? toolTile(harnessVisual(agent.harness, []).icon, LEAD_TILE)
    : div().size(6).rounded_full().bg(t.dim)

  return lineRow(
    t,
    `issue-ended-${agent.environmentId}:${agent.sessionId}`,
    sign,
    agent.title || agent.sessionId,
    null,
    t.muted,
    trailingState(t, word, agent.activeAt, now),
    null,
  )
}

const fileRow = (t: Theme, file: IssueFile, openArtifact: (rel: string) => void): Element => {
  const name = fileName(file.path)
  const below = file.title === name ? (file.path === name ? null : file.path) : file.path

  return lineRow(t, `issue-file-${file.path}`, fileGlyph(t, file.path), file.title, below, t.foreground, null, () =>
    openArtifact(file.path),
  )
}

const pullRow = (t: Theme, pull: IssuePull, pullMachine: string | null | undefined): Element => {
  const state = pullStateOf(pull)
  const iconName = state ? PULL_ICONS[state] : "pull-request"
  const color = state ? pullColor(t, state) : t.muted
  const title = pull.known ? `#${pull.number} ${pull.known.title}` : `#${pull.number}`
  const below = pull.known ? null : pull.url
  const word = state ? div().flex_none().text_size(META).text_color(color).child(PULL_LABELS[state]) : null

  return lineRow(
    t,
    `issue-pull-${pull.url}`,
    svg(icon(iconName)).size(INLINE_ICON).flex_none().text_color(color),
    title,
    below,
    t.foreground,
    word,
    (cx) => {
      if (pullMachine !== undefined) showPanelPull(pull.url, pullMachine)
      else cx.open_url(pull.url)
    },
  )
}

const externalRow = (t: Theme, url: string): Element =>
  lineRow(
    t,
    `issue-link-${url}`,
    svg(icon("external-link")).size(INLINE_ICON).flex_none().text_color(t.muted),
    url,
    null,
    t.foreground,
    null,
    (cx) => cx.open_url(url),
  )

const barShell = (edge: PageEdge | null, t: Theme) =>
  h_flex()
    .flex_none()
    .w_full()
    .min_h(TOOLBAR_HEIGHT)
    .pl(edge?.kind === "back" ? 0 : CONTROL_INSET_X)
    .flex_wrap()
    .gap(INLINE_GAP)
    .items_center()
    .when(edge?.kind === "back", (el) =>
      el.child(backButton(t, "issue-back", (cx) => edge!.kind === "back" && edge!.onBack(cx))),
    )

const toggleControl = (edge: PageEdge | null, t: Theme): Element | null =>
  edge?.kind === "toggle" ? listToggleButton(t, "issues-toggle-list", edge.shown, (cx) => edge.onToggle(cx)) : null

export const issuePageView = (t: Theme, ui: IssuePageUi): Element => {
  const { issue, edge, state, parts, now } = ui
  const toggle = toggleControl(edge, t)

  const scope = edge === null ? "kept" : "list"

  if (issue === null) {
    const top = barShell(edge, t)
      .px(PANEL_INSET)
      .child(div().flex_1())
      .when(toggle !== null, (el) => el.child(toggle!))

    const note = ui.loadFailed ? ISSUES_NOT_LOADED : "Loading issue…"

    return v_flex()
      .id(`${scope}-page-${ui.ref.issueId}`)
      .size_full()
      .min_h(0)
      .bg(t.background)
      .child(top)
      .child(paneText(t, note))
  }

  const editing = state.editing?.issueId === issue.issueId && state.editingOnPage

  const header = barShell(edge, t)
    .child(issueStatusBadge(t, state, issue))
    .child(div().flex_1().min_w(0).text_size(META).text_color(t.muted).child(`I-${issue.number}`))
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .gap(INLINE_GAP)
        .child(
          actionPill(t, "issue-page-start", "Start an agent", "Start an agent", false, state.away, () =>
            startAgent(state, issue),
          ),
        )
        .child(
          h_flex()
            .flex_none()
            .items_center()
            .gap(INLINE_GAP_TIGHT)
            .child(
              iconButton(t, "issue-page-rename", "square-pen", "Rename", (cx) =>
                state.startRename(issue, cx, true),
              ).tooltip("Rename"),
            )
            .when(toggle !== null, (el) => el.child(toggle!)),
        ),
    )

  const titleEl = editing
    ? div()
        .w_full()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(
          Input.new(state.rename)
            .accessibility_label(`Rename I-${issue.number}`)
            .h(HEADING_HEIGHT + 4)
            .text_size(TITLE)
            .text_color(t.foreground),
        )
    : div().w_full().whitespace_normal().text_size(TITLE).font_semibold().text_color(t.foreground).child(issue.title)

  const when = `Changed ${relativeTime(issue.updatedAt, now)} · Made on ${fullDate(issue.createdAt)}`

  const head = v_flex()
    .w_full()
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .child(titleEl)
    .child(div().w_full().whitespace_normal().text_size(META).text_color(t.muted).child(when))

  const agentRows: Element[] = parts.agents.map((s) => liveAgentRow(t, s, now))

  if (parts.ended.length > 0) {
    const count = parts.ended.length
    const endedLabel = count === 1 ? "1 ended agent" : `${count} ended agents`

    agentRows.push(
      button(`issue-ended-toggle-${issue.issueId}`, endedLabel)
        .w_full()
        .h(ROW_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .items_center()
        .rounded(RADIUS)
        .text_size(META)
        .text_color(t.muted)
        .cursor_pointer()
        .hover((el) => el.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => ui.toggleEnded(cx))
        .child(place(chevron(ui.endedOpen).text_color(t.dim)))
        .child(endedLabel),
    )

    if (ui.endedOpen) {
      for (const ended of parts.ended) agentRows.push(endedAgentRow(t, ended, now))
    }
  }

  const sections = [
    section(t, "Agents", null, agentRows),
    section(
      t,
      "File",
      "Files",
      parts.files.map((file) => fileRow(t, file, ui.openArtifact)),
    ),
    section(
      t,
      "Pull request",
      "Pull requests",
      parts.pulls.map((pull) => pullRow(t, pull, ui.pullMachine)),
    ),
    section(
      t,
      "Link",
      "Links",
      parts.links.map((url) => externalRow(t, url)),
    ),
  ].filter((each): each is Element => each !== null)

  const body = v_flex()
    .w_full()
    .max_w(READ_MAX)
    .gap(SECTION_GAP * 2)
    .pt(CARD_INSET_Y)
    .pb(SECTION_GAP * 2)
    .child(head)
    .children(sections)
    .when(sections.length === 0, (el) =>
      el.child(
        readable("issue-page-empty", "No agent, file or pull request yet.")
          .px(CONTROL_INSET_X)
          .text_size(BODY)
          .text_color(t.muted),
      ),
    )

  return v_flex()
    .id(`${scope}-page-${issue.issueId}`)
    .size_full()
    .min_h(0)
    .px(PANEL_INSET)
    .pb(PANEL_INSET)
    .bg(t.background)
    .child(header)
    .child(v_flex().id(`issue-page-${issue.issueId}`).flex_1().min_h(0).overflow_y_scrollbar().child(body))
}

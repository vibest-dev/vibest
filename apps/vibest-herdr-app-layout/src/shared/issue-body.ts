import { PULL_LABELS } from "@vibest/state/github-pull"
import { type EndedAgent, type IssueFile, type IssueParts, type IssuePull, pullStateOf } from "@vibest/state/issues"
import { issueTone } from "@vibest/state/panel-data"
import type { VibestIssueStatus } from "@vibest/state/project-focus"
import {
  failureOf,
  relativeTime,
  sessionKey,
  shownStatus,
  statusLabel,
  type VibestSession,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import { chevron } from "./card.ts"
import { button } from "./controls.ts"
import { fileGlyph } from "./file-badge.ts"
import { harnessVisual } from "./harness-visual.ts"
import { CHROME_ICON, icon, INLINE_ICON } from "./icon-button.ts"
import type { ActionIcon } from "./icons.ts"
import { PULL_ICONS } from "./panel-icons.ts"
import { peekSession } from "./session-ui.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META } from "./text-size.ts"
import { agentStatusColor, pullToneColor, type Theme } from "./theme-colors.ts"
import { CONTROL_INSET_X, HEADING_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS } from "./tokens.ts"
import { toolTile } from "./tool-tile.ts"

const LEAD_TILE = 18
const AGE_MIN = 32

const ISSUE_STATUS_ICONS: Readonly<Record<VibestIssueStatus, ActionIcon>> = {
  backlog: "status-backlog",
  todo: "status-todo",
  in_progress: "status-in-progress",
  in_review: "status-in-review",
  blocked: "status-blocked",
  done: "circle-check",
  canceled: "circle-x",
}

export const issueStatusIcon = (t: Theme, status: VibestIssueStatus, size = CHROME_ICON): Element =>
  svg(icon(ISSUE_STATUS_ICONS[status]))
    .size(size)
    .flex_none()
    .text_color(t[issueTone(status)] ?? t.muted)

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
        .h(HEADING_HEIGHT)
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

const liveAgentRow = (t: Theme, prefix: string, s: VibestSession, now: number): Element => {
  const status = shownStatus(s)

  const word = div()
    .flex_none()
    .text_size(META)
    .text_color(status === "idle" ? t.muted : agentStatusColor(t, status))
    .child(statusLabel(status))

  return lineRow(
    t,
    `${prefix}-agent-${sessionKey(s.session)}`,
    toolTile(harnessVisual(s.session.harness, []).icon, LEAD_TILE),
    s.session.title || s.session.sessionId,
    failureOf(s.session),
    t.foreground,
    trailingState(t, word, s.session.activeAt, now),
    s.address !== null ? () => peekSession(s) : null,
  )
}

const endedAgentRow = (t: Theme, prefix: string, agent: EndedAgent, now: number): Element => {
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
    `${prefix}-ended-${agent.environmentId}:${agent.sessionId}`,
    sign,
    agent.title || agent.sessionId,
    null,
    t.muted,
    trailingState(t, word, agent.activeAt, now),
    null,
  )
}

const fileRow = (t: Theme, prefix: string, file: IssueFile, onOpenFile: (rel: string, cx: Context) => void): Element =>
  lineRow(
    t,
    `${prefix}-file-${file.path}`,
    fileGlyph(t, file.path),
    file.title,
    `artifacts/${file.path}`,
    t.foreground,
    null,
    (cx) => onOpenFile(file.path, cx),
  )

const pullRow = (
  t: Theme,
  prefix: string,
  pull: IssuePull,
  onOpenPull: (url: string, cx: Context) => void,
): Element => {
  const state = pullStateOf(pull)
  const iconName = state ? PULL_ICONS[state] : "pull-request"
  const color = state ? pullToneColor(t, state) : t.muted
  const title = pull.known ? `${pull.known.title} #${pull.number}` : `Pull request #${pull.number}`
  const word = state ? div().flex_none().text_size(META).text_color(color).child(PULL_LABELS[state]) : null

  return lineRow(
    t,
    `${prefix}-pull-${pull.url}`,
    svg(icon(iconName)).size(INLINE_ICON).flex_none().text_color(color),
    title,
    null,
    t.foreground,
    word,
    (cx) => onOpenPull(pull.url, cx),
  )
}

export interface IssueSectionsProps {
  readonly prefix: string
  readonly issueId: string
  readonly parts: IssueParts
  readonly endedOpen: boolean
  readonly now: number
  toggleEnded(cx: Context): void
  openFile(rel: string, cx: Context): void
  openPull(url: string, cx: Context): void
}

export const issueSections = (t: Theme, props: IssueSectionsProps): Element[] => {
  const { prefix, parts, now } = props
  const agentRows: Element[] = parts.agents.map((s) => liveAgentRow(t, prefix, s, now))

  if (parts.ended.length > 0) {
    const label = `Earlier ${parts.ended.length}`

    agentRows.push(
      button(`${prefix}-ended-toggle-${props.issueId}`, label)
        .w_full()
        .h(HEADING_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .items_center()
        .rounded(RADIUS)
        .text_size(BODY)
        .text_color(t.muted)
        .cursor_pointer()
        .hover((el) => el.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => props.toggleEnded(cx))
        .child(place(chevron(props.endedOpen).text_color(t.dim)))
        .child(label),
    )

    if (props.endedOpen) {
      for (const ended of parts.ended) agentRows.push(endedAgentRow(t, prefix, ended, now))
    }
  }

  return [
    section(t, "Agents", null, agentRows),
    section(
      t,
      "File",
      "Files",
      parts.files.map((file) => fileRow(t, prefix, file, props.openFile)),
    ),
    section(
      t,
      "Pull request",
      "Pull requests",
      parts.pulls.map((pull) => pullRow(t, prefix, pull, props.openPull)),
    ),
    section(
      t,
      "Link",
      "Links",
      parts.links.map((url) =>
        lineRow(
          t,
          `${prefix}-link-${url}`,
          svg(icon("link")).size(INLINE_ICON).flex_none().text_color(t.muted),
          url,
          null,
          t.foreground,
          null,
          (cx) => cx.open_url(url),
        ),
      ),
    ),
  ].filter((each): each is Element => each !== null)
}

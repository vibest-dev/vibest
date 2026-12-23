import { githubPull } from "@vibest/state/github-pull"
import { artifactRelPath } from "@vibest/state/panel-data"
import type { IssuesView } from "@vibest/state/panel-state"
import { isClosedIssue, ISSUE_ORDER } from "@vibest/state/project-focus"
import type { VibestIssue, VibestIssueStatus } from "@vibest/state/project-focus"
import {
  loudest,
  sessionKey,
  shownStatus,
  statusLabel,
  type SessionRef,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"

import { controlName, sessionName, withControlNames } from "../../shared/control-name.ts"

export type IssueTarget =
  | { readonly type: "file"; readonly rel: string }
  | { readonly type: "pr" | "url"; readonly url: string }
  | { readonly type: "session"; readonly session: VibestSession | null }

export interface IssueText {
  readonly value: string
  readonly matches: readonly { start: number; end: number; index: number }[]
}

export interface IssueChip {
  readonly controlName: string
  readonly label: IssueText
  readonly target: IssueTarget
  readonly note?: string
}

export interface IssueRow {
  readonly issue: VibestIssue
  readonly title: IssueText
  readonly subtitle: string
  readonly chips: readonly IssueChip[]
  readonly target?: IssueTarget
}

export interface IssueGroup {
  readonly status: VibestIssueStatus
  readonly key: string
  readonly folded: boolean
  readonly count: number
  readonly rows: readonly IssueRow[]
}

export type PastSession = Pick<VibestSession["session"], "title" | "state">

export interface IssueLinks {
  readonly live: ReadonlyMap<string, VibestSession>
  readonly past: ReadonlyMap<string, PastSession | null>
  readonly headings: ReadonlyMap<string, string>
}

export const artifactHeading = (text: string): string =>
  /^ {0,3}#{1,6}[ \t]+(.+)$/m
    .exec(text)?.[1]
    ?.replace(/[ \t]+#+[ \t]*$/, "")
    .trim() ?? ""

const issueRow = (issue: VibestIssue, links: IssueLinks, mark: (s: string) => IssueText): IssueRow => {
  const title = mark(issue.title)
  const chips: IssueChip[] = []

  for (const ref of issue.artifacts) {
    const rel = artifactRelPath(ref)

    if (rel !== null) {
      chips.push({
        controlName: controlName("Open artifact", rel),
        label: mark(links.headings.get(rel) || rel.split("/").pop() || rel),
        target: { type: "file", rel },
      })
    } else {
      const number = githubPull(ref)?.number
      const label = number ? "#" + number : ref
      chips.push({
        controlName: controlName(number ? "Open pull request" : "Open link", label),
        label: mark(label),
        target: { type: number ? "pr" : "url", url: ref },
      })
    }
  }

  const statuses: VibestSession["status"][] = []
  let subtitle = issue.status === "todo" ? "Not started" : ""

  for (const ref of issue.sessions) {
    const key = sessionKey(ref)
    const session = links.live.get(key) ?? null
    const past = links.past.get(key)
    const state = session ? statusLabel(shownStatus(session)) : past?.state === "archived" ? "Archived" : "Stopped"

    if (session) statuses.push(shownStatus(session))
    else if (past) subtitle = state
    const name = session?.session.title || past?.title

    const note =
      session || !past
        ? undefined
        : past.state === "archived"
          ? "This session is archived."
          : "This session is stopped. Send it a message with vibest send to resume it."

    const subject = sessionName({ ...ref, title: name || ref.sessionId })
    chips.push({
      controlName: controlName(note ? "Session details" : "Open session", subject),
      label: mark(name ? state + " · " + name : "Session"),
      target: { type: "session", session },
      note,
    })
  }

  if (statuses.length) subtitle = statusLabel(loudest(statuses))

  const target =
    chips.find((c) => c.target.type === "file") ??
    chips.find((c) => c.target.type === "pr") ??
    chips.find((c) => c.target.type === "session" && c.target.session?.address)

  const named = withControlNames(chips, (chip) => controlName(chip.controlName, `for I-${issue.number}`))

  return {
    issue,
    title,
    subtitle,
    chips: named.map((chip) => (chip.note ? { ...chip, controlName: `${chip.controlName}. ${chip.note}` } : chip)),
    target: target?.target,
  }
}

export interface IssueFilter {
  readonly query: string
  readonly statuses: ReadonlySet<VibestIssueStatus>
  readonly view: IssuesView
  readonly flipped: ReadonlySet<string>
}

const issueFold = (status: VibestIssueStatus, empty: boolean, filter: IssueFilter) => {
  const key = filter.view === "board" ? "column-" + status : status
  const folded = empty || (!filter.query.trim() && isClosedIssue(status))

  return { key, folded: folded !== filter.flipped.has(key) }
}

export class IssueDetails implements IssueLinks {
  live = new Map<string, VibestSession>()
  readonly past = new Map<string, PastSession | null>()
  readonly headings = new Map<string, string>()
  private readonly revisions = new Map<string, number>()
  private pastEvents: VibestState["pastSessionEvents"]

  private readonly requestedHeadings = new Set<string>()
  private shownAt = 0
  private active = false
  private focused = false

  show(shownAt: number, active: boolean, focused: boolean): void {
    if (this.shownAt !== shownAt || (active && !this.active) || (focused && !this.focused))
      this.requestedHeadings.clear()
    this.shownAt = shownAt
    this.active = active
    this.focused = focused
  }

  setSessions(state: VibestState): void {
    this.live = new Map(state.sessions.map((s) => [sessionKey(s.session), s]))

    if (state.pastSessionEvents === this.pastEvents) return

    for (const [key, event] of Object.entries(state.pastSessionEvents ?? {})) {
      if (this.pastEvents?.[key] !== event) this.past.delete(key)
    }

    this.pastEvents = state.pastSessionEvents
  }

  reads(issues: readonly VibestIssue[], filter: IssueFilter) {
    const sessions = new Map<string, SessionRef>()
    const files = new Set<string>()

    for (const issue of issues) {
      if (filter.statuses.size && !filter.statuses.has(issue.status)) continue

      if (!filter.query.trim() && issueFold(issue.status, false, filter).folded) continue
      const { issueId, updatedAt } = issue
      const seen = this.revisions.get(issueId)
      const changed = seen !== undefined && seen !== updatedAt
      this.revisions.set(issueId, updatedAt)

      for (const ref of issue.sessions) {
        const key = sessionKey(ref)

        if (this.live.has(key) || (!changed && this.past.has(key))) continue

        if (!this.past.has(key)) this.past.set(key, null)
        sessions.set(key, ref)
      }

      for (const ref of issue.artifacts) {
        const rel = artifactRelPath(ref)

        if (!rel || (!changed && this.requestedHeadings.has(rel))) continue
        this.requestedHeadings.add(rel)
        files.add(rel)
      }
    }

    return { sessions, files }
  }
}

export const issueResults = (issues: readonly VibestIssue[], links: IssueLinks, filter: IssueFilter) => {
  const needle = filter.query.trim().toLowerCase()
  const hits: VibestIssue[] = []
  const groups: IssueGroup[] = []

  for (const status of ISSUE_ORDER) {
    if (filter.statuses.size && !filter.statuses.has(status)) continue
    const inGroup = issues.filter((item) => item.status === status)
    const unsearched = issueFold(status, inGroup.length === 0, filter)

    if (!needle && inGroup.length > 0 && unsearched.folded) {
      groups.push({ status, rows: [], count: inGroup.length, ...unsearched })
      continue
    }

    const rows: IssueRow[] = []
    const startOfGroup = hits.length

    for (const issue of inGroup.sort((a, b) => a.number - b.number)) {
      const before = hits.length

      const row = issueRow(issue, links, (value) => {
        const matches = []

        if (needle) {
          const text = value.toLowerCase()

          for (let start = text.indexOf(needle); start >= 0; start = text.indexOf(needle, start + needle.length)) {
            matches.push({ start, end: start + needle.length, index: hits.length })
            hits.push(issue)
          }
        }

        return { value, matches }
      })

      if (!needle || hits.length > before) rows.push(row)
    }

    if (rows.length === 0 && filter.view === "list") continue
    const fold = issueFold(status, rows.length === 0, filter)

    if (fold.folded) hits.length = startOfGroup
    groups.push({ status, rows, count: rows.length, ...fold })
  }

  return { groups, hits }
}

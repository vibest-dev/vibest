import { githubPull } from "./github-pull.ts"
import { artifactRelPath } from "./panel-data.ts"
import type { IssuesView, PanelState } from "./panel-state.ts"
import { isClosedIssue, ISSUE_ORDER, type VibestIssue, type VibestIssueStatus } from "./project-focus.ts"
import {
  loudest,
  sessionKey,
  type SessionRef,
  shownStatus,
  statusLabel,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"

export type IssueTarget =
  | { readonly type: "file"; readonly rel: string }
  | { readonly type: "pr" | "url"; readonly url: string }
  | { readonly type: "session"; readonly session: VibestSession | null }

export interface IssueText {
  readonly value: string
  readonly matches: readonly { start: number; end: number; index: number }[]
}

export interface IssueChip {
  readonly name: string
  readonly label: IssueText
  readonly target: IssueTarget
  readonly note?: string | undefined
}

export interface IssueRow {
  readonly issue: VibestIssue
  readonly title: IssueText
  readonly subtitle: string
  readonly chips: readonly IssueChip[]
  readonly target?: IssueTarget | undefined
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
        name: `Open artifact ${rel}`,
        label: mark(links.headings.get(rel) || rel.split("/").pop() || rel),
        target: { type: "file", rel },
      })
    } else {
      const number = githubPull(ref)?.number
      const label = number ? "#" + number : ref
      chips.push({
        name: `${number ? "Open pull request" : "Open link"} ${label}`,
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
    const live = session?.away ? "Disconnected" : session && statusLabel(shownStatus(session))
    const state = live || (past?.state === "archived" ? "Archived" : "Stopped")

    if (session && !session.away) statuses.push(shownStatus(session))
    else if (past) subtitle = state
    const name = session?.session.title || past?.title

    const note =
      session || !past
        ? undefined
        : past.state === "archived"
          ? "This session is archived."
          : "This session is stopped. Send it a message with vibest send to resume it."

    const subject = name && name !== ref.sessionId ? name : "Untitled session"
    chips.push({
      name: `${note ? "Session details" : "Open session"} ${subject}`,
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

  return {
    issue,
    title,
    subtitle,
    chips,
    target: target?.target,
  }
}

export interface IssueFilter {
  readonly query: string
  readonly statuses: ReadonlySet<VibestIssueStatus>
  readonly view: IssuesView
  readonly flipped: ReadonlySet<string>
}

export const isNarrowed = ({ query, statuses }: Pick<IssueFilter, "query" | "statuses">): boolean =>
  query.trim() !== "" || statuses.size > 0

const issueFold = (status: VibestIssueStatus, empty: boolean, filter: IssueFilter) => {
  const key = filter.view === "board" ? "column-" + status : status
  const folded = empty || (!isNarrowed(filter) && isClosedIssue(status))

  return { key, folded: folded !== filter.flipped.has(key) }
}

export const revealIssue = (panel: PanelState, status: VibestIssueStatus): string[] => {
  const flipped = new Set(panel.flipped)

  const { key, folded } = issueFold(status, false, {
    view: panel.issuesView,
    query: "",
    statuses: new Set(),
    flipped,
  })

  if (folded && !flipped.delete(key)) flipped.add(key)

  return [...flipped]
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

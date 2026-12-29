import { Text } from "@vibest/schema/text"

import { githubPull, type PullState } from "./github-pull.ts"
import { artifactRelPath } from "./panel-data.ts"
import { fileName } from "./panel-file.ts"
import type { IssuesView, PanelState } from "./panel-state.ts"
import { isClosedIssue, ISSUE_ORDER, type VibestIssue, type VibestIssueStatus, waitsForYou } from "./project-focus.ts"
import type { PullRow } from "./pulls.ts"
import { sessionKey, type SessionRef, shownStatus, type VibestSession, type VibestState } from "./vibest-model.ts"

const NAMED_AGENTS = 3
export const ISSUE_PAGE_SIZE = 20

export interface IssueMatch {
  readonly start: number
  readonly end: number
}

export interface IssueText {
  readonly value: string
  readonly matches: readonly IssueMatch[]
}

export type FoundIn = "file" | "pull" | "agent"

export interface IssueFound {
  readonly place: FoundIn
  readonly text: IssueText
  readonly more: number
}

export interface IssueRow {
  readonly issue: VibestIssue
  readonly number: IssueText
  readonly title: IssueText
  readonly agents: readonly VibestSession[]
  readonly moreAgents: number
  readonly files: number
  readonly links: number
  readonly pull: IssuePull | null
  readonly morePulls: number
  readonly found: IssueFound | null
  readonly wantsAgent: boolean
}

export interface IssueGroup {
  readonly status: VibestIssueStatus
  readonly key: string
  readonly folded: boolean
  readonly count: number
  readonly rows: readonly IssueRow[]
}

export interface IssueResults {
  readonly groups: readonly IssueGroup[]
  readonly hits: readonly VibestIssue[]
}

export type PastSession = Pick<VibestSession["session"], "title" | "state"> & {
  readonly harness?: string
  readonly activeAt?: number
}

export interface IssueLinks {
  readonly live: ReadonlyMap<string, VibestSession>
  readonly past: ReadonlyMap<string, PastSession | null>
  readonly headings: ReadonlyMap<string, string>
  readonly pulls?: readonly PullRow[]
}

export interface IssuePull {
  readonly url: string
  readonly number: number
  readonly known: PullRow | null
}

export const pullStateOf = (pull: IssuePull): PullState | null => pull.known?.state ?? null

export const isOpenPull = (pull: IssuePull): boolean => {
  const state = pullStateOf(pull)

  return state === "open" || state === "draft"
}

export const hasPull = (issue: Pick<VibestIssue, "artifacts">): boolean =>
  issue.artifacts.some((reference) => githubPull(reference) !== null)

export const pullOf = (reference: string, pulls: readonly PullRow[]): IssuePull | null => {
  const parsed = githubPull(reference)

  if (parsed === null) return null

  const number = Number(parsed.number)
  const repo = parsed.repository.toLowerCase()
  const known = pulls.find((row) => row.number === number && row.repository.toLowerCase() === repo) ?? null

  return { url: reference, number, known }
}

export const issuePulls = (issue: Pick<VibestIssue, "artifacts">, pulls: readonly PullRow[]): IssuePull[] =>
  issue.artifacts.flatMap((reference) => {
    const pull = pullOf(reference, pulls)

    return pull === null ? [] : [pull]
  })

export interface IssueFile {
  readonly path: string
  readonly title: string
}

export interface EndedAgent {
  readonly environmentId: string
  readonly sessionId: string
  readonly title: string
  readonly harness: string
  readonly activeAt: number | null
  readonly isArchived: boolean
}

export interface IssueParts {
  readonly agents: readonly VibestSession[]
  readonly ended: readonly EndedAgent[]
  readonly files: readonly IssueFile[]
  readonly pulls: readonly IssuePull[]
  readonly links: readonly string[]
}

const agentRank = (status: VibestSession["status"]): number => {
  if (waitsForYou(status)) return 0

  if (status === "done") return 1

  return status === "working" ? 2 : 3
}

export const issueParts = (issue: VibestIssue, links: IssueLinks): IssueParts => {
  const pulls = links.pulls ?? []
  const files: IssueFile[] = []
  const linkedPulls: IssuePull[] = []
  const externalLinks: string[] = []

  for (const reference of issue.artifacts) {
    const rel = artifactRelPath(reference)

    if (rel !== null) {
      const heading = links.headings.get(rel)
      files.push({ path: rel, title: heading && heading !== "" ? heading : fileName(rel) })
    } else {
      const pull = pullOf(reference, pulls)

      if (pull !== null) linkedPulls.push(pull)
      else externalLinks.push(reference)
    }
  }

  const agents: VibestSession[] = []
  const ended: EndedAgent[] = []

  for (const ref of issue.sessions) {
    const key = sessionKey(ref)
    const live = links.live.get(key)

    if (live !== undefined) {
      agents.push(live)
      continue
    }

    const past = links.past.get(key)

    if (past !== undefined && past !== null) {
      ended.push({
        environmentId: ref.environmentId,
        sessionId: ref.sessionId,
        title: past.title,
        harness: past.harness ?? "",
        activeAt: past.activeAt ?? null,
        isArchived: past.state === "archived",
      })
    } else {
      ended.push({
        environmentId: ref.environmentId,
        sessionId: ref.sessionId,
        title: "",
        harness: "",
        activeAt: null,
        isArchived: false,
      })
    }
  }

  agents.sort(
    (a, b) =>
      agentRank(shownStatus(a)) - agentRank(shownStatus(b)) || (b.session.activeAt ?? 0) - (a.session.activeAt ?? 0),
  )
  ended.sort((a, b) => (b.activeAt ?? -1) - (a.activeAt ?? -1))

  return { agents, ended, files, pulls: linkedPulls, links: externalLinks }
}

export const artifactHeading = (text: string): string =>
  /^ {0,3}#{1,6}[ \t]+(.+)$/m
    .exec(text)?.[1]
    ?.replace(/[ \t]+#+[ \t]*$/, "")
    .trim() ?? ""

const plainText = (value: string): IssueText => ({ value, matches: [] })

const markedText = (value: string, needle: string): IssueText | null => {
  const lower = value.toLowerCase()
  const matches: IssueMatch[] = []

  for (let start = lower.indexOf(needle); start >= 0; start = lower.indexOf(needle, start + needle.length)) {
    matches.push({ start, end: start + needle.length })
  }

  return matches.length === 0 ? null : { value, matches }
}

interface SearchHit {
  readonly rank: number
  readonly number: IssueText
  readonly title: IssueText
  readonly found: IssueFound | null
}

const searchIssue = (issue: VibestIssue, parts: IssueParts, needle: string): SearchHit | null => {
  const digits = String(issue.number)
  const label = `I-${digits}`
  const title = plainText(issue.title)

  if (needle === "") return { rank: 0, number: plainText(label), title, found: null }

  const numNeedle = needle.startsWith("i-") ? needle.slice(2) : needle

  if (digits === numNeedle) {
    return {
      rank: 0,
      number: { value: label, matches: [{ start: label.length - numNeedle.length, end: label.length }] },
      title,
      found: null,
    }
  }

  if (numNeedle !== "" && digits.startsWith(numNeedle)) {
    const start = label.length - digits.length

    return {
      rank: 1,
      number: { value: label, matches: [{ start, end: start + numNeedle.length }] },
      title,
      found: null,
    }
  }

  const matchedTitle = markedText(issue.title, needle)

  if (matchedTitle !== null) {
    return { rank: 2, number: plainText(label), title: matchedTitle, found: null }
  }

  const candidates: readonly (readonly [FoundIn, string])[] = [
    ...parts.files.map((file): readonly [FoundIn, string] => ["file", `artifacts/${file.path}`]),
    ...parts.pulls.map((pull): readonly [FoundIn, string] => ["pull", `#${pull.number}`]),
    ...parts.agents.map((s): readonly [FoundIn, string] => ["agent", s.session.title]),
    ...parts.ended
      .filter((agent) => agent.title !== "")
      .map((agent): readonly [FoundIn, string] => ["agent", agent.title]),
  ]

  let first: { readonly place: FoundIn; readonly text: IssueText } | null = null
  let more = 0

  for (const [place, words] of candidates) {
    const matched = markedText(words, needle)

    if (matched === null) continue

    if (first === null) first = { place, text: matched }
    else more += 1
  }

  if (first === null) return null

  return { rank: 3, number: plainText(label), title, found: { place: first.place, text: first.text, more } }
}

const bestPull = (pulls: readonly IssuePull[]): IssuePull | null => {
  let chosen: IssuePull | null = null

  for (const pull of pulls) {
    if (chosen === null) {
      chosen = pull
      continue
    }

    const openA = isOpenPull(pull) ? 1 : 0
    const openB = isOpenPull(chosen) ? 1 : 0

    if (openA > openB || (openA === openB && pull.number > chosen.number)) chosen = pull
  }

  return chosen
}

interface OrderedRow {
  readonly calm: number
  readonly rank: number
  readonly updatedAt: number
  readonly row: IssueRow
}

const issueRow = (issue: VibestIssue, links: IssueLinks, needle: string): OrderedRow | null => {
  const parts = issueParts(issue, links)
  const hit = searchIssue(issue, parts, needle)

  if (hit === null) return null

  const calm = parts.agents.some((s) => waitsForYou(shownStatus(s))) ? 0 : 1

  const active = parts.agents.filter((s) => {
    const status = shownStatus(s)

    return waitsForYou(status) || status === "working"
  })

  const { shown: agents, more: moreAgents } = Text.cap(active, NAMED_AGENTS)

  return {
    calm,
    rank: hit.rank,
    updatedAt: issue.updatedAt,
    row: {
      issue,
      number: hit.number,
      title: hit.title,
      agents,
      moreAgents,
      files: parts.files.length,
      links: parts.links.length,
      pull: bestPull(parts.pulls),
      morePulls: Math.max(0, parts.pulls.length - 1),
      found: hit.found,
      wantsAgent: issue.sessions.length === 0 && !isClosedIssue(issue.status),
    },
  }
}

export interface IssueFilter {
  readonly query: string
  readonly statuses: ReadonlySet<VibestIssueStatus>
  readonly view: IssuesView
  readonly flipped: ReadonlySet<string>
  readonly more?: ReadonlyMap<VibestIssueStatus, number>
}

export const isNarrowed = ({ query, statuses }: Pick<IssueFilter, "query" | "statuses">): boolean =>
  query.trim() !== "" || statuses.size > 0

export const issueGroupKey = (view: IssuesView, status: VibestIssueStatus): string =>
  view === "board" ? `column-${status}` : status

const issueFold = (status: VibestIssueStatus, filter: IssueFilter) => {
  const key = issueGroupKey(filter.view, status)
  const folded = !isNarrowed(filter) && isClosedIssue(status)

  return { key, folded: folded !== filter.flipped.has(key) }
}

export const revealIssue = (panel: PanelState, status: VibestIssueStatus): string[] => {
  const flipped = new Set(panel.flipped)

  const { key, folded } = issueFold(status, {
    view: panel.issuesView,
    query: "",
    statuses: new Set(),
    flipped,
  })

  if (folded && !flipped.delete(key)) flipped.add(key)

  return [...flipped]
}

export const wholeColumns = (room: number, least: number, gap: number): number =>
  Math.max(1, Math.floor((room + gap) / (least + gap)))

export const issuesViewFor = (columns: number, here: IssuesView | null, saved: IssuesView): IssuesView => {
  if (columns <= 1) return "list"

  if (columns === 2) return here ?? "list"

  return saved
}

export const openGroupIndex = (groups: readonly IssueGroup[], status: VibestIssueStatus): number | null => {
  let at = 0

  for (const group of groups) {
    if (group.folded) continue

    if (group.status === status) return at

    at += 1
  }

  return null
}

export interface BoardColumns {
  readonly visible: readonly IssueGroup[]
  readonly away: readonly IssueGroup[]
}

export const boardColumns = (groups: readonly IssueGroup[], first: number, fit: number): BoardColumns => {
  const openCount = groups.filter((group) => !group.folded).length
  const clamped = Math.min(first, Math.max(0, openCount - fit))
  const visible: IssueGroup[] = []
  const away: IssueGroup[] = []
  let at = 0

  for (const group of groups) {
    if (!group.folded && at >= clamped && at < clamped + fit) visible.push(group)
    else away.push(group)

    if (!group.folded) at += 1
  }

  return { visible, away }
}

export const bringColumn = (first: number, at: number, columns: number): number => {
  const earliest = Math.max(0, at + 1 - Math.max(1, columns))

  return Math.min(at, Math.max(earliest, first))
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

      if (!filter.query.trim() && issueFold(issue.status, filter).folded) continue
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

export const issueResults = (issues: readonly VibestIssue[], links: IssueLinks, filter: IssueFilter): IssueResults => {
  const needle = filter.query.trim().toLowerCase()
  const hits: VibestIssue[] = []
  const groups: IssueGroup[] = []

  for (const status of ISSUE_ORDER) {
    if (filter.statuses.size > 0 && !filter.statuses.has(status)) continue
    const own = issues.filter((item) => item.status === status)

    if (own.length === 0) continue

    const { key, folded } = issueFold(status, filter)
    let count = own.length
    let rows: IssueRow[] = []

    if (!folded || needle !== "") {
      const found: OrderedRow[] = []

      for (const issue of own) {
        const row = issueRow(issue, links, needle)

        if (row !== null) found.push(row)
      }

      found.sort(
        (a, b) =>
          a.calm - b.calm || a.rank - b.rank || b.updatedAt - a.updatedAt || a.row.issue.number - b.row.issue.number,
      )
      count = found.length
      rows = found.map((entry) => entry.row)
    }

    if (count === 0) continue

    if (folded) {
      rows = []
    } else if (needle !== "") {
      for (const row of rows) hits.push(row.issue)
    } else if (isClosedIssue(status)) {
      const limit = ISSUE_PAGE_SIZE * (1 + (filter.more?.get(status) ?? 0))

      if (rows.length > limit) rows = [...Text.cap(rows, limit).shown]
    }

    groups.push({ status, key, folded, count, rows })
  }

  return { groups, hits }
}

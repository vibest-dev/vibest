import { loudest, sessionKey, shownStatus, statusLabel, type VibestSession } from "../../shared/vibest-model.ts"
import type { VibestIssue, VibestIssueStatus } from "../../shared/vibest-source.ts"
import { artifactRelPath, isClosedIssue, ISSUE_ORDER, type IssuesView } from "./panel-data.ts"

export type IssueTarget =
  | { readonly type: "file"; readonly rel: string }
  | { readonly type: "pr" | "url"; readonly url: string }
  | { readonly type: "session"; readonly session: VibestSession | null }

export interface IssueText {
  readonly value: string
  readonly matches: readonly { start: number; end: number; index: number }[]
}

export interface IssueChip {
  readonly label: IssueText
  readonly target: IssueTarget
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

const githubPull = /^https?:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)(?:[/?#]|$)/i

const issueRow = (issue: VibestIssue, links: IssueLinks, mark: (s: string) => IssueText): IssueRow => {
  const title = mark(issue.title)
  const chips: IssueChip[] = []

  for (const ref of issue.artifacts) {
    const rel = artifactRelPath(ref)

    if (rel !== null) {
      chips.push({ label: mark(links.headings.get(rel) || rel.split("/").pop() || rel), target: { type: "file", rel } })
    } else {
      const number = githubPull.exec(ref)?.[1]
      chips.push({ label: mark(number ? "#" + number : ref), target: { type: number ? "pr" : "url", url: ref } })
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
    chips.push({ label: mark(name ? state + " · " + name : "Session"), target: { type: "session", session } })
  }

  if (statuses.length) subtitle = statusLabel(loudest(statuses))

  const target =
    chips.find((c) => c.target.type === "file") ??
    chips.find((c) => c.target.type === "pr") ??
    chips.find((c) => c.target.type === "session" && c.target.session?.address)

  return { issue, title, subtitle, chips, target: target?.target }
}

export interface IssueFilter {
  readonly query: string
  readonly statuses: ReadonlySet<VibestIssueStatus>
  readonly view: IssuesView
  readonly flipped: ReadonlySet<string>
}

export const issueResults = (issues: readonly VibestIssue[], links: IssueLinks, filter: IssueFilter) => {
  const needle = filter.query.trim().toLowerCase()
  const hits: VibestIssue[] = []
  const groups: IssueGroup[] = []

  for (const status of ISSUE_ORDER) {
    if (filter.statuses.size && !filter.statuses.has(status)) continue
    const rows: IssueRow[] = []

    for (const issue of issues.filter((item) => item.status === status).sort((a, b) => a.number - b.number)) {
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
    const key = filter.view === "board" ? "column-" + status : status
    const folded = rows.length === 0 || isClosedIssue(status)
    groups.push({ status, rows, key, folded: needle ? rows.length === 0 : folded !== filter.flipped.has(key) })
  }

  return { groups, hits }
}

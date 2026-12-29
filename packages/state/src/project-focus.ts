import type { Attention } from "@vibest/schema/attention"
import type { Issue } from "@vibest/schema/issue"
import type { AgentStatus } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"

import type { AgentRow, ProjectGroup, ProjectMember } from "./project-groups.ts"
import { projectStatus } from "./project-status.ts"
import {
  type Activity,
  failureOf,
  isBusy,
  isDisconnected,
  sameSession,
  sessionKey,
  shownStatus,
  starterOf,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"

export type VibestIssueStatus = Issue.Status

export type VibestIssue = typeof Issue.Info.Encoded

export type VibestAttention = typeof Attention.Info.Encoded & { readonly environmentId: string }

export const mergeIssues = (own: readonly VibestIssue[], updates: readonly VibestIssue[]): readonly VibestIssue[] => {
  const newer = updates.filter((update) =>
    own.every((each) => each.issueId !== update.issueId || each.updatedAt < update.updatedAt),
  )

  return newer.length === 0
    ? own
    : [...own.filter((each) => !newer.some((update) => update.issueId === each.issueId)), ...newer]
}

export interface AgentCard {
  readonly session: VibestSession
  readonly role: string | null
  readonly startedBy: string | null
  readonly issues: readonly VibestIssue[]
}

export interface AgentCards {
  readonly active: readonly AgentCard[]
  readonly finished: readonly AgentCard[]
}

const URGENCY = {
  idle: 0,
  working: 1,
  blocked: 2,
  done: 0,
  error: 2,
  unknown: 0,
} as const satisfies Record<AgentStatus, number>

const urgency = (card: AgentCard): number => URGENCY[shownStatus(card.session)]

const byUrgencyThenRecent = (a: AgentCard, b: AgentCard): number =>
  urgency(b) - urgency(a) || (b.session.session.activeAt ?? 0) - (a.session.session.activeAt ?? 0)

export const projectRows = (group: ProjectGroup | undefined): AgentRow[] =>
  (group?.sessions ?? []).map((session) => ({ session, depth: 0 }))

export const agentCards = (rows: readonly AgentRow[], issues: readonly VibestIssue[]): AgentCards => {
  const names = new Map(rows.map((row) => [sessionKey(row.session.session), row.session.session.title]))
  const issuesOf = new Map<string, VibestIssue[]>()

  for (const issue of issues) {
    for (const key of new Set(issue.sessions.map(sessionKey))) {
      const linked = issuesOf.get(key)

      if (linked) linked.push(issue)
      else issuesOf.set(key, [issue])
    }
  }

  const cards = rows.map(({ session }): AgentCard => {
    const starter = starterOf(session)

    return {
      session,
      startedBy: starter ? (names.get(sessionKey(starter)) ?? null) : null,
      role:
        session.session.agent === "" || session.session.agent.toLowerCase() === session.session.title.toLowerCase()
          ? null
          : session.session.agent,
      issues: cardIssues(issuesOf.get(sessionKey(session.session)) ?? []),
    }
  })

  const active = cards.filter((card) => isBusy(shownStatus(card.session)))
  const finished = cards.filter((card) => !isBusy(shownStatus(card.session)))

  return { active: active.sort(byUrgencyThenRecent), finished: finished.sort(byUrgencyThenRecent) }
}

export interface FocusItem {
  readonly id: string
  readonly title: string
  readonly detail: string
  readonly session: VibestSession | null
  readonly kind: "session" | "issue" | "attention"
}

export interface Focus {
  readonly status: Activity
  readonly needsYou: readonly FocusItem[]
  readonly toReview: readonly FocusItem[]
  readonly working: readonly FocusItem[]
  readonly headline: string
}

const issueRef = (card: AgentCard): string => card.issues.map((issue) => `I-${issue.number}`).join(" ")

export const waitsForYou = (status: AgentStatus): boolean => status === "blocked" || status === "error"

export const isAsking = (agent: VibestSession): boolean =>
  agent.session.needs === "answer" || agent.status === "blocked"

export const waitingAgents = (
  state: VibestState,
  attention: readonly VibestAttention[],
  requests?: ReadonlySet<string>,
): VibestSession[] => {
  const listed = new Set<string>()

  for (const { environmentId, sessionId, resolvedAt } of attention) {
    if (sessionId !== null && resolvedAt === null) listed.add(sessionKey({ environmentId, sessionId }))
  }

  return state.sessions.filter((agent) => {
    const { session } = agent

    if (isDisconnected(state, session.environmentId)) return false

    if (agent.status === "blocked" || requests?.has(sessionKey(session))) return true

    if (listed.has(sessionKey(session))) return false

    if (session.needs === "answer") return true

    if (session.parentSessionId !== null || session.remoteParent) return false

    if (session.needs === undefined) return waitsForYou(shownStatus(agent))

    return session.needs === "look" && (shownStatus(agent) === "error" || failureOf(session) !== null)
  })
}

const headlineOf = (status: Activity, needsYou: number, toReview: number, working: number): string => {
  if (waitsForYou(status)) return `${needsYou} waiting for you`

  if (toReview > 0) return `Nothing is waiting for you. ${toReview} to review`

  return working > 0 ? `Nothing needs you. ${working} working` : "Nothing needs you"
}

const agentItem = (card: AgentCard, title: string): FocusItem => ({
  id: sessionKey(card.session.session),
  kind: "session",
  title,
  detail: issueRef(card),
  session: card.session,
})

export const failureLine = (agent: VibestSession): string | null => {
  const summary = failureOf(agent.session)

  return shownStatus(agent) === "error" && summary ? Text.firstLine(summary.trim()) : null
}

const stuckItem = (card: AgentCard): FocusItem => {
  const { title } = card.session.session
  const reason = failureLine(card.session)

  if (reason === null) return agentItem(card, `${title} is waiting for you`)

  const item = agentItem(card, `${title} stopped with an error`)

  return { ...item, detail: [reason, item.detail].filter((part) => part !== "").join(" · ") }
}

const focusOfStatus: Record<AgentStatus, "working" | "stuck" | null> = {
  idle: null,
  working: "working",
  blocked: "stuck",
  done: null,
  error: "stuck",
  unknown: null,
}

export const workingAmong = (focus: Focus, rows: readonly AgentRow[]): number => {
  const listed = new Set(rows.map((row) => sessionKey(row.session.session)))

  return focus.working.filter((item) => listed.has(item.id)).length
}

export const workingAgentCount = (rows: readonly AgentRow[], attention: readonly VibestAttention[]): number => {
  const open = attention.filter((ask) => ask.resolvedAt === null && ask.sessionId !== null)

  return rows.filter(
    ({ session }) =>
      focusOfStatus[shownStatus(session)] === "working" &&
      !open.some((ask) =>
        sameSession({ environmentId: ask.environmentId, sessionId: ask.sessionId! }, session.session),
      ),
  ).length
}

export const focusOf = (
  cards: AgentCards,
  issues: readonly VibestIssue[],
  attention: readonly VibestAttention[],
): Focus => {
  const all = [...cards.active, ...cards.finished]

  const open = attention.filter((ask) => ask.resolvedAt === null)

  const status = projectStatus(
    all.map((card) => card.session),
    open.length,
  )

  const asks = (card: AgentCard, ask: VibestAttention): boolean =>
    ask.sessionId !== null &&
    sameSession({ environmentId: ask.environmentId, sessionId: ask.sessionId }, card.session.session)

  const quiet = (card: AgentCard, kind: "working" | "stuck"): boolean =>
    focusOfStatus[shownStatus(card.session)] === kind && !open.some((ask) => asks(card, ask))

  const asked = open.map((ask): FocusItem => {
    const session = all.find((card) => asks(card, ask))?.session ?? null

    return { kind: "attention", id: ask.attentionId, title: ask.summary, detail: session?.session.title ?? "", session }
  })

  const stuck = all.flatMap((card) => (quiet(card, "stuck") ? [stuckItem(card)] : []))

  const inReview = issues.flatMap((issue): FocusItem[] =>
    issue.status === "in_review"
      ? [
          {
            id: issue.issueId,
            title: `I-${issue.number} ${issue.title}`,
            detail: "In review",
            kind: "issue",
            session: all.find((card) => card.issues.includes(issue))?.session ?? null,
          },
        ]
      : [],
  )

  const working = all.flatMap((card) => (quiet(card, "working") ? [agentItem(card, card.session.session.title)] : []))
  const needsYou = [...asked, ...stuck]
  const toReview = inReview

  return {
    status,
    needsYou,
    toReview,
    working,
    headline: headlineOf(status, needsYou.length, toReview.length, working.length),
  }
}

export interface OpenAsk {
  readonly ask: VibestAttention
  readonly group: ProjectGroup
}

export const openAttention = (
  groups: readonly ProjectGroup[],
  listOf: (member: ProjectMember) => readonly VibestAttention[] | undefined,
): OpenAsk[] =>
  groups.flatMap((group) =>
    group.members.flatMap((member) =>
      (listOf(member) ?? []).filter((ask) => ask.resolvedAt === null).map((ask) => ({ ask, group })),
    ),
  )

export const ISSUE_ORDER: readonly VibestIssueStatus[] = [
  "in_review",
  "blocked",
  "in_progress",
  "todo",
  "backlog",
  "done",
  "canceled",
]

const ISSUE_LABELS: Readonly<Record<VibestIssueStatus, string>> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In progress",
  in_review: "In review",
  blocked: "Blocked",
  done: "Done",
  canceled: "Canceled",
}

export const issueLabel = (status: VibestIssueStatus): string => ISSUE_LABELS[status]

export const isClosedIssue = (status: VibestIssueStatus): boolean => status === "done" || status === "canceled"

export const cardIssues = (issues: readonly VibestIssue[]): readonly VibestIssue[] =>
  [...issues].sort((a, b) => Number(isClosedIssue(a.status)) - Number(isClosedIssue(b.status)) || b.number - a.number)

export const openIssueCount = (issues: readonly VibestIssue[]): number =>
  issues.filter((issue) => !isClosedIssue(issue.status)).length

export const firstBranch = (branch: string): string => {
  const [first = "", ...rest] = branch.split(",").map((b) => b.trim())

  return rest.length > 0 ? `${first} +${rest.length}` : first
}

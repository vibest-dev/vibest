import type { Project } from "@vibest/schema/project"
import { ProjectFolder } from "@vibest/schema/project-folder"
import type { AgentStatus } from "@vibest/schema/session"

import type { PanelFile } from "../../shared/panel-file.ts"
import type { AgentRow, ProjectMember, ProjectGroup } from "../../shared/project-groups.ts"
import { projectStatus } from "../../shared/project-status.ts"
import {
  type Activity,
  isBusy,
  sameSession,
  sessionKey,
  type SessionRef,
  type IssueUpdate,
  loginCommand,
  type VibestEnvironment,
  type VibestSession,
  type VibestState,
  shownStatus,
} from "../../shared/vibest-model.ts"
import type { ProjectSnapshot, VibestAttention, VibestIssue, VibestIssueStatus } from "../../shared/vibest-source.ts"
import { leaseRenewedSince, type WatchLease } from "../../shared/watch-lease.ts"

export type { InspectorTab } from "../../shared/panel-tabs.ts"

export interface ProjectBundle {
  readonly memberKey: string
  readonly directory: string
  readonly environmentId: string
  readonly loading: boolean
  readonly issues: readonly VibestIssue[]
  readonly loadFailed: boolean
  readonly attention: readonly VibestAttention[]
  readonly info: Project.Folder | null
  readonly notes: string | null
  readonly loadedAt: number
}

export const loadedBundle = (bundle: ProjectBundle, snap: ProjectSnapshot, now: number): ProjectBundle => ({
  ...bundle,
  loading: false,
  issues: snap.issues,
  attention: snap.attention,
  info: snap.info,
  notes: snap.notes,
  loadFailed: false,
  loadedAt: now,
})

export const withIssueUpdates = (bundle: ProjectBundle, updates: readonly VibestIssue[]): ProjectBundle => {
  const newer = updates.filter((update) =>
    bundle.issues.every((own) => own.issueId !== update.issueId || own.updatedAt < update.updatedAt),
  )

  return newer.length === 0
    ? bundle
    : {
        ...bundle,
        issues: [...bundle.issues.filter((own) => !newer.some((update) => update.issueId === own.issueId)), ...newer],
      }
}

export const withFeedIssues = (
  bundle: ProjectBundle | null,
  projectId: string | undefined,
  updates: readonly IssueUpdate[],
): ProjectBundle | null =>
  bundle === null || projectId === undefined
    ? bundle
    : withIssueUpdates(
        bundle,
        updates.filter((issue) => issue.projectId === projectId && issue.environmentId === bundle.environmentId),
      )

export const artifactFile = (artifacts: string, rel: string, machine: string | null): PanelFile => ({
  path: `${artifacts}/${rel}`,
  on: machine,
})

export const failedBundle = (bundle: ProjectBundle): ProjectBundle => ({
  ...bundle,
  loading: false,
  loadFailed: true,
})

const isListed = (state: VibestState, member: ProjectMember): boolean =>
  state.projects.some(
    (p) => p.project.projectId === member.project.project.projectId && p.environmentId === member.environmentId,
  )

export const mayRead = (
  state: VibestState,
  lease: WatchLease | null,
  member: ProjectMember,
  since: number,
  now: number,
): boolean => state.note === "" && leaseRenewedSince(lease, since, now) && isListed(state, member)

export const NO_PROJECT = "No vibest project selected."

export const LOADING = "Loading…"

export const ISSUES_NOT_LOADED = "Couldn't load issues"

export const overviewUnknown = (member: ProjectMember | null, bundle: ProjectBundle | null): string => {
  if (member === null) return NO_PROJECT

  if (bundle?.loadFailed) return ISSUES_NOT_LOADED

  return bundle === null || bundle.loadedAt === 0 ? LOADING : ""
}

export const activeProjectMember = (
  group: ProjectGroup | null | undefined,
  selectedSession: VibestSession | null,
  fallbackEnvironmentId?: string | null,
): ProjectMember | null => {
  if (!group || group.members.length === 0) return null

  if (selectedSession) {
    const matched = group.members.find(
      (m) =>
        m.environmentId === selectedSession.session.environmentId &&
        m.project.project.projectId === selectedSession.session.projectId,
    )

    if (matched) return matched
  }

  if (fallbackEnvironmentId) {
    const matched = group.members.find((m) => m.environmentId === fallbackEnvironmentId)

    if (matched) return matched
  }

  return group.members[0] ?? null
}

const ISSUE_ORDER: readonly VibestIssueStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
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

export const issueTone = (status: VibestIssueStatus): `issue_${VibestIssueStatus}` => `issue_${status}`

export const issueLabel = (status: VibestIssueStatus): string => ISSUE_LABELS[status]

export const isClosedIssue = (status: VibestIssueStatus): boolean => status === "done" || status === "canceled"

export interface IssueGroup {
  readonly status: VibestIssueStatus
  readonly issues: readonly VibestIssue[]
}

export const groupIssues = (issues: readonly VibestIssue[]): IssueGroup[] =>
  ISSUE_ORDER.flatMap((status) => {
    const inStatus = issues.filter((issue) => issue.status === status).sort((a, b) => a.number - b.number)

    return inStatus.length > 0 ? [{ status, issues: inStatus }] : []
  })

export type { IssuesView } from "../../shared/view-state-slots.ts"

export interface IssueBoard {
  readonly columns: readonly IssueGroup[]
  readonly empty: readonly VibestIssueStatus[]
}

export const issueBoard = (issues: readonly VibestIssue[]): IssueBoard => {
  const columns = groupIssues(issues)
  const filled = new Set(columns.map((column) => column.status))

  return { columns, empty: ISSUE_ORDER.filter((status) => !filled.has(status)) }
}

export const openIssueCount = (issues: readonly VibestIssue[]): number =>
  issues.filter((issue) => !isClosedIssue(issue.status)).length

export const isHttpUrl = (ref: string): boolean => /^https?:\/\//i.test(ref.trim())

export const artifactRelPath = (ref: string): string | null => {
  const trimmed = ref.trim()

  if (trimmed === "" || isHttpUrl(trimmed)) return null

  const normalized = trimmed.replace(/^\.\//, "")
  const artifacts = `${ProjectFolder.artifacts}/`

  if (!normalized.startsWith(artifacts)) return null

  const rel = normalized.slice(artifacts.length)

  return rel === "" ? null : rel
}

export interface SessionChipInfo {
  readonly session: VibestSession | null
  readonly label: string
}

export const sessionChipInfo = (ref: SessionRef, sessions: readonly VibestSession[]): SessionChipInfo => {
  const match = sessions.find((s) => sameSession(s.session, ref)) ?? null

  return {
    session: match,
    label: match?.session.title || ref.sessionId,
  }
}

export interface AgentCard {
  readonly session: VibestSession
  readonly role: string | null
  readonly startedBy: string | null
  readonly issues: readonly VibestIssue[]
  readonly asks: readonly VibestAttention[]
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

const urgency = (card: AgentCard): number => (card.asks.length > 0 ? 2 : URGENCY[shownStatus(card.session)])

const byUrgencyThenRecent = (a: AgentCard, b: AgentCard): number =>
  urgency(b) - urgency(a) || (b.session.session.activeAt ?? 0) - (a.session.session.activeAt ?? 0)

export const projectRows = (group: ProjectGroup | undefined): AgentRow[] =>
  (group?.sessions ?? []).map((session) => ({ session, depth: 0 }))

export const agentCards = (
  rows: readonly AgentRow[],
  issues: readonly VibestIssue[],
  attention: readonly VibestAttention[],
): AgentCards => {
  const names = new Map(rows.map((row) => [sessionKey(row.session.session), row.session.session.title]))

  const cards = rows.map(({ session }): AgentCard => ({
    session,
    startedBy:
      session.parent === null
        ? null
        : (names.get(sessionKey({ environmentId: session.session.environmentId, sessionId: session.parent })) ?? null),
    role:
      session.session.agent === "" || session.session.agent.toLowerCase() === session.session.title.toLowerCase()
        ? null
        : session.session.agent,
    issues: issues.filter((issue) => issue.sessions.some((ref) => sameSession(ref, session.session))),
    asks: attention.filter(
      (item) => item.resolvedAt === null && item.sessionId !== null && sameSession(item, session.session),
    ),
  }))

  const active = cards.filter((card) => card.asks.length > 0 || isBusy(shownStatus(card.session)))
  const finished = cards.filter((card) => !active.includes(card))

  return { active: active.sort(byUrgencyThenRecent), finished: finished.sort(byUrgencyThenRecent) }
}

export interface FocusItem {
  readonly id: string
  readonly title: string
  readonly detail: string
  readonly session: VibestSession | null
  readonly kind: "session" | "issue" | "attention"
}

export const focusCardTarget = (item: FocusItem): VibestSession | "issues" | null =>
  item.session?.address ? item.session : item.kind === "issue" ? "issues" : null

export interface Focus {
  readonly status: Activity
  readonly needsYou: readonly FocusItem[]
  readonly toReview: readonly FocusItem[]
  readonly working: readonly FocusItem[]
  readonly headline: string
}

const issueRef = (card: AgentCard): string => card.issues.map((issue) => `I-${issue.number}`).join(" ")

export const waitsForYou = (status: Activity): boolean => status === "blocked" || status === "error"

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

const focusOfStatus: Record<AgentStatus, "working" | "stuck" | null> = {
  idle: null,
  working: "working",
  blocked: "stuck",
  done: null,
  error: "stuck",
  unknown: null,
}

export const focusOf = (
  cards: AgentCards,
  issues: readonly VibestIssue[],
  attention: readonly VibestAttention[],
): Focus => {
  const all = [...cards.active, ...cards.finished]

  const status = projectStatus(
    all.map((card) => card.session),
    attention.filter((ask) => ask.resolvedAt === null).length,
  )

  const quiet = (card: AgentCard, kind: "working" | "stuck"): boolean =>
    focusOfStatus[shownStatus(card.session)] === kind && card.asks.length === 0

  const asked = attention.flatMap((ask): FocusItem[] => {
    const session = all.find((card) => card.asks.includes(ask))?.session ?? null

    return ask.resolvedAt === null
      ? [{ kind: "attention", id: ask.attentionId, title: ask.summary, detail: session?.session.title ?? "", session }]
      : []
  })

  const stuck = all.flatMap((card) =>
    quiet(card, "stuck") ? [agentItem(card, `${card.session.session.title} is waiting for you`)] : [],
  )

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

export const environmentNote = (m: VibestEnvironment): string =>
  m.status === "needs_login"
    ? `${m.name} needs a login: run ${loginCommand(m.environmentId)}`
    : [m.name, m.status.replaceAll("_", " "), m.why ?? ""].filter((part) => part !== "").join(" · ")

export const projectOfflineEnvironments = (
  group: ProjectGroup | null | undefined,
  environments: readonly VibestEnvironment[],
): VibestEnvironment[] => {
  if (!group) return []

  return environments.filter(
    (m) => m.status !== "connected" && group.members.some((member) => member.environmentId === m.environmentId),
  )
}

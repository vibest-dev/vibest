import type { MachineMember, ProjectGroup } from "../../shared/project-groups.ts"
import type { VibestMachine, VibestSession, VibestState } from "../../shared/vibest-model.ts"
import type {
  ProjectSnapshot,
  VibestAttention,
  VibestIssue,
  VibestIssueStatus,
  VibestProjectInfo,
} from "../../shared/vibest-source.ts"

export type { InspectorTab } from "../../shared/panel-tabs.ts"

export interface ProjectBundle {
  readonly memberKey: string
  readonly directory: string
  readonly machine: string
  readonly loading: boolean
  readonly issues: readonly VibestIssue[]
  readonly issuesNote: string
  readonly attention: readonly VibestAttention[]
  readonly info: VibestProjectInfo | null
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
  issuesNote: "",
  loadedAt: now,
})

export const failedBundle = (bundle: ProjectBundle, message: string): ProjectBundle => ({
  ...bundle,
  loading: false,
  issuesNote: message,
})

export const isListed = (state: VibestState, member: MachineMember): boolean =>
  state.projects.some((p) => p.id === member.project.id && p.machine === member.machine)

export const activeProjectMember = (
  group: ProjectGroup | null | undefined,
  selectedSession: VibestSession | null,
  fallbackMachine?: string | null,
): MachineMember | null => {
  if (!group || group.members.length === 0) return null

  if (selectedSession) {
    const matched = group.members.find((m) => m.machine === selectedSession.machine)

    if (matched) return matched
  }

  if (fallbackMachine) {
    const matched = group.members.find((m) => m.machine === fallbackMachine)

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

export const issueTone = (status: VibestIssueStatus): string => `issue_${status}`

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

export const openIssueCount = (issues: readonly VibestIssue[]): number =>
  issues.filter((issue) => !isClosedIssue(issue.status)).length

export const isHttpUrl = (ref: string): boolean => /^https?:\/\//i.test(ref.trim())

export const artifactRelPath = (ref: string): string | null => {
  const trimmed = ref.trim()

  if (trimmed === "" || isHttpUrl(trimmed)) return null

  const normalized = trimmed.replace(/^\.\//, "")

  if (!normalized.startsWith("artifacts/")) return null

  const rel = normalized.slice("artifacts/".length)

  return rel === "" ? null : rel
}

export interface SessionChipInfo {
  readonly session: VibestSession | null
  readonly label: string
}

export const sessionChipInfo = (sessionId: string, sessions: readonly VibestSession[]): SessionChipInfo => {
  const match = sessions.find((s) => s.id === sessionId) ?? null

  return {
    session: match,
    label: match?.name || sessionId.slice(0, 10),
  }
}

export const projectOfflineMachines = (
  group: ProjectGroup | null | undefined,
  machines: readonly VibestMachine[],
): VibestMachine[] => {
  if (!group) return []

  return machines.filter((m) => m.state !== "connected" && group.members.some((member) => member.machine === m.name))
}

import type { MachineMember, ProjectGroup } from "../../shared/project-groups.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import type { VibestTask, VibestTaskStatus } from "../../shared/vibest-source.ts"

export type { InspectorTab } from "../../shared/panel-tabs.ts"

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

const ACTIVE_RANK: Readonly<Record<VibestTaskStatus, number>> = {
  blocked: 0,
  in_progress: 1,
  in_review: 2,
  todo: 3,
  backlog: 4,
  done: 5,
  canceled: 6,
}

const isCompletedStatus = (status: VibestTaskStatus): boolean => status === "done" || status === "canceled"

export interface PartitionedTasks {
  readonly active: readonly VibestTask[]
  readonly completed: readonly VibestTask[]
}

export const partitionTasks = (tasks: readonly VibestTask[]): PartitionedTasks => {
  const active: VibestTask[] = []
  const completed: VibestTask[] = []

  for (const task of tasks) {
    if (isCompletedStatus(task.status)) completed.push(task)
    else active.push(task)
  }

  active.sort((a, b) => ACTIVE_RANK[a.status] - ACTIVE_RANK[b.status] || a.number - b.number)
  completed.sort((a, b) => b.updatedAt - a.updatedAt || b.number - a.number)

  return { active, completed }
}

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

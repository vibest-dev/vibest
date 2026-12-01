import type { MachineMember, ProjectGroup } from "../../shared/project-groups.ts"
import type { VibestMachine, VibestSession } from "../../shared/vibest-model.ts"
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

const TASK_ORDER: readonly VibestTaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
  "canceled",
]

const TASK_LABELS: Readonly<Record<VibestTaskStatus, string>> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In progress",
  in_review: "In review",
  blocked: "Blocked",
  done: "Done",
  canceled: "Canceled",
}

export const taskTone = (status: VibestTaskStatus): string => `task_${status}`

export const taskLabel = (status: VibestTaskStatus): string => TASK_LABELS[status]

export const isClosedTask = (status: VibestTaskStatus): boolean => status === "done" || status === "canceled"

export interface TaskGroup {
  readonly status: VibestTaskStatus
  readonly tasks: readonly VibestTask[]
}

export const groupTasks = (tasks: readonly VibestTask[]): TaskGroup[] =>
  TASK_ORDER.flatMap((status) => {
    const inStatus = tasks.filter((task) => task.status === status).sort((a, b) => a.number - b.number)

    return inStatus.length > 0 ? [{ status, tasks: inStatus }] : []
  })

export const openTaskCount = (tasks: readonly VibestTask[]): number =>
  tasks.filter((task) => !isClosedTask(task.status)).length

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

import type { MachineMember, ProjectGroup } from "../../shared/project-groups.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import type { VibestTask, VibestTaskStatus } from "../../shared/vibest-source.ts"

export type { InspectorTab } from "../../shared/panel-tabs.ts"

export const NOTES_DOC_ID = "notes.md"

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

const MARKDOWN_EXT = /\.(md|markdown|mdx)$/i

export const isMarkdownFile = (path: string): boolean => MARKDOWN_EXT.test(path.trim())

export const isHttpUrl = (ref: string): boolean => /^https?:\/\//i.test(ref.trim())

export const artifactRelPath = (ref: string): string | null => {
  const trimmed = ref.trim()

  if (trimmed === "" || isHttpUrl(trimmed)) return null

  const normalized = trimmed.replace(/^\.\//, "")

  if (!normalized.startsWith("artifacts/")) return null

  const rel = normalized.slice("artifacts/".length)

  return rel === "" ? null : rel
}

export interface NotesDoc {
  readonly id: string
  readonly label: string
  readonly relPath: string | null
}

export const notesDocumentList = (artifacts: readonly string[], tasks: readonly VibestTask[]): NotesDoc[] => {
  const docs: NotesDoc[] = [{ id: NOTES_DOC_ID, label: NOTES_DOC_ID, relPath: null }]
  const seen = new Set<string>([NOTES_DOC_ID])

  for (const rel of artifacts) {
    const clean = rel.trim()

    if (!clean || seen.has(clean)) continue

    seen.add(clean)
    docs.push({ id: clean, label: clean, relPath: clean })
  }

  for (const task of tasks) {
    for (const ref of task.artifacts) {
      const rel = artifactRelPath(ref)

      if (!rel || seen.has(rel)) continue

      seen.add(rel)
      docs.push({ id: rel, label: rel, relPath: rel })
    }
  }

  return docs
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

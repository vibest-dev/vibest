import type { ProjectGroup } from "./project-groups.ts"
import { LOCAL } from "./vibest-model.ts"

export interface ArchivedProjectItem {
  readonly key: string
  readonly label: string
  readonly directory: string
  readonly machine: string
  readonly projectId: string
  readonly source: "daemon" | "local"
  readonly archivedAt: number | null
}

export interface PartitionedProjects {
  readonly visible: ProjectGroup[]
  readonly localArchived: ArchivedProjectItem[]
}

export interface DaemonArchivedRow {
  readonly id: string
  readonly directory: string
  readonly archivedAt: number
}

const trimSlash = (value: string): string => (value.length > 1 ? value.replace(/\/+$/, "") : value)

export const parseArchivedKeys = (raw: string): Set<string> => {
  const trimmed = raw.trim()

  if (!trimmed.startsWith("[")) return new Set()

  try {
    const parsed: readonly string[] = JSON.parse(trimmed)

    if (!Array.isArray(parsed)) return new Set()

    const keys = new Set<string>()

    for (const item of parsed) {
      if (Boolean(item) && String(item) === item) keys.add(item)
    }

    return keys
  } catch {
    return new Set()
  }
}

export const serializeArchivedKeys = (keys: ReadonlySet<string>): string => JSON.stringify([...keys].sort())

export const daemonArchivedItem = (row: DaemonArchivedRow, machine: string): ArchivedProjectItem => {
  const cleanDir = trimSlash(row.directory)
  const label = cleanDir.split("/").filter(Boolean).pop() ?? (cleanDir || row.id)

  return {
    key: `${machine}:${row.id}`,
    label,
    directory: row.directory,
    machine,
    projectId: row.id,
    source: "daemon",
    archivedAt: row.archivedAt,
  }
}

export const partitionProjectGroups = (
  groups: readonly ProjectGroup[],
  localArchivedKeys: ReadonlySet<string>,
): PartitionedProjects => {
  const visible: ProjectGroup[] = []
  const localArchived: ArchivedProjectItem[] = []

  for (const group of groups) {
    if (!localArchivedKeys.has(group.key)) {
      visible.push(group)
      continue
    }

    const primary = group.members[0]

    localArchived.push({
      key: group.key,
      label: group.label,
      directory: primary?.project.directory ?? "",
      machine: primary?.machine ?? LOCAL,
      projectId: primary?.project.id ?? "",
      source: "local",
      archivedAt: null,
    })
  }

  return { visible, localArchived }
}

export const mergeArchivedItems = (
  localArchived: readonly ArchivedProjectItem[],
  daemonArchived: readonly ArchivedProjectItem[],
): ArchivedProjectItem[] => {
  const seenIds = new Set<string>()
  const seenDirs = new Set<string>()
  const out: ArchivedProjectItem[] = []

  const add = (item: ArchivedProjectItem): void => {
    const idKey = item.projectId ? `${item.machine}:${item.projectId}` : ""
    const dirKey = item.directory ? `${item.machine}:${trimSlash(item.directory)}` : ""

    if ((idKey && seenIds.has(idKey)) || (dirKey && seenDirs.has(dirKey))) return

    if (idKey) seenIds.add(idKey)

    if (dirKey) seenDirs.add(dirKey)

    out.push(item)
  }

  for (const item of daemonArchived) add(item)

  for (const item of localArchived) add(item)

  out.sort(
    (a, b) =>
      a.label.localeCompare(b.label) || a.directory.localeCompare(b.directory) || a.machine.localeCompare(b.machine),
  )

  return out
}

export type ProjectArchivePlan =
  | { readonly kind: "direct"; readonly force: true }
  | { readonly kind: "confirm"; readonly liveCount: number }

export const liveSessionCount = (group: ProjectGroup): number =>
  group.sessions.filter((session) => session.terminal !== null).length

export const projectArchivePlan = (group: ProjectGroup): ProjectArchivePlan => {
  const liveCount = liveSessionCount(group)

  return liveCount === 0 ? { kind: "direct", force: true } : { kind: "confirm", liveCount }
}

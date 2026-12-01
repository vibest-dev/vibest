import type { ProjectGroup } from "./project-groups.ts"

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

export const visibleProjectGroups = (
  groups: readonly ProjectGroup[],
  localArchivedKeys: ReadonlySet<string>,
): ProjectGroup[] => groups.filter((group) => !localArchivedKeys.has(group.key))

export type ProjectArchivePlan =
  | { readonly kind: "direct"; readonly force: true }
  | { readonly kind: "confirm"; readonly liveCount: number }

export const liveSessionCount = (group: ProjectGroup): number =>
  group.sessions.filter((session) => session.terminal !== null).length

export const projectArchivePlan = (group: ProjectGroup): ProjectArchivePlan => {
  const liveCount = liveSessionCount(group)

  return liveCount === 0 ? { kind: "direct", force: true } : { kind: "confirm", liveCount }
}

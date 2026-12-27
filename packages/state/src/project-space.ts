import type { ProjectGroup, ProjectMember } from "./project-groups.ts"

export const TAB_PREFIX = "vibest-"

export const local = (id: string): string => id.slice(id.indexOf("/") + 1)

export const projectSpace = (projectId: string): string => `${TAB_PREFIX}${projectId}`

export const isProjectSpace = (id: string): boolean => local(id).startsWith(TAB_PREFIX)

export const isProjectTab = (tab: string | null | undefined): boolean => local(tab ?? "").startsWith(TAB_PREFIX)

export interface SpacePlace {
  readonly group: ProjectGroup
  readonly member: ProjectMember
}

export const placeOfSpace = (
  groups: readonly ProjectGroup[],
  space: { readonly id: string; readonly machine: string | null },
): SpacePlace | null => {
  for (const group of groups) {
    const member = group.members.find(
      (m) => m.machine === space.machine && projectSpace(m.project.project.projectId) === local(space.id),
    )

    if (member) return { group, member }
  }

  return null
}

export const newWorkMember = (
  group: ProjectGroup,
  shown: Parameters<typeof placeOfSpace>[1] | undefined,
  asked?: string | null,
): ProjectMember =>
  (shown && placeOfSpace([group], shown)?.member) ??
  group.members.find((m) => m.environmentId === asked) ??
  group.members[0]!
